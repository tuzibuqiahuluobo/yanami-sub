from __future__ import annotations

from collections.abc import Callable, Mapping
import json
import logging
import os
from pathlib import Path
import subprocess
import threading
import time
from time import monotonic
from typing import Any

from pydantic import ValidationError

from finesub_bootstrap.locks import TASK_ACTIVITY_ROOT_VARIABLE, holding_activity
from finesub_bootstrap.processes import terminate_process_tree
from finesub_bootstrap import task_output
from finesub_bootstrap.http_client import network_routes

from desktop.backend.batches.item_settings import completed_outputs, published_outputs, new_item_values, validate_item_materials
from desktop.backend.batches.protocol import BatchWorkerEvent, parse_batch_event
from desktop.backend.common.models import (
    BatchItemRequest,
    BatchItemSnapshot,
    BatchRequest,
    BatchSnapshot,
    TaskRequest,
)
from desktop.backend.common.network import apply_network_route
from desktop.backend.common.core_compat import llm_call_options, unified_llm_contract
from desktop.backend.jobs.launch import (
    ProcessFactory,
    ProcessTerminator,
    WorkerLaunchContext,
    device_environment,
    task_stem,
)
from desktop.backend.worker.protocol import format_log_message


LOGGER = logging.getLogger(__name__)


_MANIFEST_TO_DESKTOP = {
    "source": "input",
    "model": "model_name",
    "gap": "gap_sec",
    "separator_rate": "separator_sample_rate",
}
_DESKTOP_TO_MANIFEST = {value: key for key, value in _MANIFEST_TO_DESKTOP.items()}
_MANAGED_MANIFEST_FIELDS = {
    "knowledge_root",
    "output",
    "programme_reference",
    "task_artifact_dir",
    "task_id",
    "test_profile",
}
_DESKTOP_ROW_FIELDS = {
    "cleanup_intermediate",
    "gemini_transcribe_paid",
    "moss_pro_paid",
    "gpu_index",
    "gpu_name",
    "llm_model",
    "llm_source",
    "llm_agent",
    "llm_preset",
    "llm_preset_defaults",
    "name",
    "link_format", "ass_palette", "allow_fish_repair",
}
_BATCH_OPTION_FIELDS = {"workers", "asr_queue_size", "retry_failed"}


def _read_manifest_rows(path: Path) -> list[dict[str, Any]]:
    """Parse the core JSONL shape without importing its GPU pipeline."""

    rows: list[dict[str, Any]] = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as error:
            raise ValueError(
                f"manifest line {line_number} is not valid JSON: {error}"
            ) from error
        if not isinstance(row, dict):
            raise ValueError(f"manifest line {line_number} must be a JSON object")
        rows.append(row)
    return rows


class BatchAlreadyRunning(RuntimeError):
    pass


class BatchNotFound(KeyError):
    pass


class BatchManager:
    """Own one isolated core scheduler process and its durable GUI view."""

    HISTORY_LIMIT = 50
    PROGRESS_SAVE_INTERVAL = 2.0

    def __init__(
        self,
        *,
        python_executable: str | Path,
        worker_env: Mapping[str, str],
        working_directory: str | Path | None = None,
        available_gpus: Callable[[], Any] = lambda: None,
        process_factory: ProcessFactory = subprocess.Popen,
        terminate_process_tree: ProcessTerminator = terminate_process_tree,
        on_runtime_failure: Callable[[], str] | None = None,
        history_path: str | Path,
        output_root: str | Path,
    ) -> None:
        self._worker_context = WorkerLaunchContext(
            python_executable=str(python_executable),
            working_directory=(
                str(working_directory) if working_directory is not None else None
            ),
            environment=dict(worker_env),
        )
        self.process_factory = process_factory
        self.available_gpus = available_gpus
        self.terminate_process_tree = terminate_process_tree
        self.on_runtime_failure = on_runtime_failure
        self.history_path = Path(history_path).expanduser().resolve()
        self.output_root = Path(output_root).expanduser().resolve()
        self._lock = threading.RLock()
        self._runtime_activities = {}
        self._process: Any | None = None
        self._snapshot: BatchSnapshot | None = None
        self._run_id = 0
        self._history: list[BatchSnapshot] = []
        self._history_dirty = False
        self._next_progress_save = 0.0
        self._load_history()

    def set_worker_context(self, context: WorkerLaunchContext) -> None:
        with self._lock:
            self._worker_context = context

    def set_output_root(self, output_root: str | Path) -> None:
        """Retarget future batches after the core moves its data store."""

        with self._lock:
            self._ensure_idle()
            self.output_root = Path(output_root).expanduser().resolve()

    def start(self, request: BatchRequest) -> BatchSnapshot:
        with self._lock:
            self._ensure_idle()
            request.validate_shared_media()
            validate_item_materials(request.items)
            batch_id = task_output.new_task_id("batch")
            resolved = self._resolve_outputs(batch_id, request)
            process = self._spawn(batch_id, resolved)
            now = time.time()
            snapshot = BatchSnapshot(
                batch_id=batch_id,
                state="running",
                request=resolved,
                items=self._initial_items(resolved),
                created_at=now,
                updated_at=now,
                log_path=str(self._batch_dir(batch_id) / "batch-log.txt"),
                status_path=str(self._batch_dir(batch_id) / "batch-status.jsonl"),
            )
            self._process = process
            self._snapshot = snapshot
            self._run_id += 1
            self._history.append(snapshot)
            self._persist_history()
            self._start_reader(batch_id, process)
            return snapshot.model_copy(deep=True)

    def resume(self, batch_id: str) -> BatchSnapshot:
        with self._lock:
            self._ensure_idle()
            snapshot = self._find(batch_id)
            if snapshot.state == "completed" and all(
                item.state == "done" for item in snapshot.items
            ):
                raise ValueError("这个批次已经全部完成。")
            snapshot.request.validate_shared_media()
            validate_item_materials(snapshot.request.items)
            finished = completed_outputs(snapshot.request.items, published_outputs(self._batch_dir(batch_id)))
            process = self._spawn(batch_id, snapshot.request)
            snapshot.state = "running"
            snapshot.error = ""
            snapshot.updated_at = time.time()
            snapshot.items = self._initial_items(snapshot.request)
            for index, outputs in finished.items():
                snapshot.items[index].state = "done"
                snapshot.items[index].outputs = outputs
            self._process = process
            self._snapshot = snapshot
            self._run_id += 1
            self._history.remove(snapshot)
            self._history.append(snapshot)
            self._persist_history()
            self._start_reader(batch_id, process)
            return snapshot.model_copy(deep=True)

    def cancel(self, batch_id: str) -> BatchSnapshot:
        with self._lock:
            snapshot = self._find(batch_id)
            if (
                snapshot.state != "running"
                or self._process is None
                or self._process.poll() is not None
            ):
                return snapshot.model_copy(deep=True)
            snapshot.state = "cancelled"
            snapshot.updated_at = time.time()
            process = self._process
            self._persist_history()
        self.terminate_process_tree(process)
        return snapshot.model_copy(deep=True)

    def append(self, batch_id: str, sources: list[str]) -> BatchSnapshot:
        """Persist first; scheduler admission is a separate, observable event."""
        with self._lock:
            snapshot = self._find(batch_id)
            if snapshot is not self._snapshot or not self.is_running():
                raise ValueError("批次已结束，请新建或继续批次 / Batch is no longer running")
            if not sources or len(sources) > 500:
                raise ValueError("请选择 1–500 个输入 / Select 1–500 inputs")
            original = snapshot.request
            template = original.items[-1]
            added = [template.model_copy(update=new_item_values(source)) for source in sources]
            combined = BatchRequest.model_validate({**original.model_dump(),
                "items": [row.model_dump() for row in [*original.items, *added]]})
            combined = self._resolve_outputs(batch_id, combined)
            start = len(original.items)
            snapshot.request = combined
            snapshot.items.extend(self._initial_items(combined)[start:])
            snapshot.updated_at = time.time()
            try:
                self._persist_history(strict=True)
            except OSError:
                snapshot.request = original
                snapshot.items = snapshot.items[:start]
                raise
            # This is the user-owned channel, never the scheduler's queue view.
            path = self._batch_dir(batch_id) / "control.jsonl"
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8", newline="\n") as handle:
                for index in range(start, len(combined.items)):
                    handle.write(json.dumps({"source": combined.items[index].input,
                        "desktop_index": index, "request": combined.items[index].model_dump(mode="json")}, ensure_ascii=False) + "\n")
                handle.flush()
                os.fsync(handle.fileno())
            self._append_log(snapshot, BatchWorkerEvent.log(batch_id,
                f"已保存 {len(added)} 个追加项目，等待调度；若批次已结束，可继续批次 / Saved {len(added)} added items; awaiting admission."))
            return snapshot.model_copy(deep=True)

    def shutdown(self) -> None:
        with self._lock:
            snapshot = self._snapshot
            process = self._process
            if (
                snapshot is None
                or snapshot.state != "running"
                or process is None
                or process.poll() is not None
            ):
                return
            snapshot.state = "interrupted"
            snapshot.error = "应用退出时批次被中断，可以继续批次。"
            snapshot.updated_at = time.time()
            self._persist_history()
        try:
            self.terminate_process_tree(process)
        except OSError:
            pass

    def snapshot(self) -> BatchSnapshot | None:
        with self._lock:
            return self._snapshot.model_copy(deep=True) if self._snapshot else None

    def completion(self, after_run: int) -> dict[str, Any] | None:
        """Report a new completion without copying or serializing the request."""
        with self._lock:
            snapshot = self._snapshot
            if snapshot is None or snapshot.state == "running" or self._run_id <= after_run:
                return None
            done = sum(item.state == "done" and not item.correction_skipped for item in snapshot.items)
            failed = sum(item.state == "failed" for item in snapshot.items)
            return {
                "run_id": self._run_id, "batch_id": snapshot.batch_id, "state": snapshot.state,
                "log_path": snapshot.log_path, "done": done, "failed": failed,
                "skipped": len(snapshot.items) - done - failed,
            }

    def history(self) -> list[BatchSnapshot]:
        with self._lock:
            return [item.model_copy(deep=True) for item in reversed(self._history)]

    def pending_request(self, batch_id: str) -> BatchRequest:
        request = self.request_for(batch_id)
        done = completed_outputs(request.items, published_outputs(self._batch_dir(batch_id)))
        return request.model_copy(update={"items": [
            item for i, item in enumerate(request.items) if i not in done
        ]})

    def request_for(self, batch_id: str) -> BatchRequest:
        with self._lock:
            return self._find(batch_id).request.model_copy(deep=True)

    @staticmethod
    def _knowledge_output(snapshot: BatchSnapshot, row: BatchItemSnapshot) -> str:
        if snapshot.state == "running" or row.state != "done" or row.correction_skipped:
            return ""
        if not 0 <= row.index < len(snapshot.request.items):
            return ""
        item = snapshot.request.items[row.index]
        if item.input != row.input or not item.output:
            return ""
        return row.outputs.get("finalSrt") or row.outputs.get("translatedSrt", "")

    def knowledge_sources(self, offset: int = 0) -> dict[str, Any]:
        """List finished subtitles without copying full batch requests or logs."""
        if type(offset) is not int or not 0 <= offset <= self.HISTORY_LIMIT * 500:
            raise ValueError("无效的批次项目页码 / Invalid batch subtitle page")
        rows: list[dict[str, str]] = []
        with self._lock:
            for snapshot in reversed(self._history):
                for row in snapshot.items:
                    output = self._knowledge_output(snapshot, row)
                    if not output:
                        continue
                    if offset:
                        offset -= 1
                        continue
                    if len(rows) == 100:
                        return {"items": rows, "has_more": True}
                    rows.append({"task_id": f"batch/{snapshot.batch_id}/{row.index}",
                                 "label": f"{row.label} · {snapshot.batch_id} #{row.index + 1}",
                                 "subtitle": output})
        return {"items": rows, "has_more": False}

    def knowledge_request(self, batch_id: str, index: int) -> tuple[TaskRequest, str, str]:
        with self._lock:
            snapshot = self._find(batch_id)
            result = next((row for row in snapshot.items if row.index == index), None)
            output = self._knowledge_output(snapshot, result) if result is not None else ""
            if not output:
                raise ValueError("请选择已完成纠错翻译的批次项目 / Select a translated batch item")
            item = snapshot.request.items[index]
            managed = Path(item.output).expanduser().resolve()
            if not managed.is_relative_to(self._batch_dir(batch_id).resolve()):
                raise ValueError("批次材料不在当前任务目录中 / Batch evidence is outside the current task folder")
            request = TaskRequest.model_validate(item.model_dump(exclude={"group", "priority"}))
            return request, f"{batch_id}-{index + 1}", output

    def translation_request(self, batch_id: str, index: int) -> TaskRequest:
        with self._lock:
            self._ensure_idle()
            snapshot = self._find(batch_id)
            if snapshot.state == "running" or type(index) is not int or not 0 <= index < len(snapshot.request.items):
                raise ValueError("请先结束批次并选择有效项目 / Finish the batch and select a valid item")
            item = snapshot.request.items[index]
            result = next((row for row in snapshot.items if row.index == index), None)
            if (result is None or result.input != item.input or result.state != "done" or not result.outputs.get("rawSrt")
                    or result.outputs.get("translatedSrt") or result.outputs.get("finalSrt") or not item.output):
                raise ValueError("该项目没有可继续翻译的识别结果 / No recognition result to continue")
            output = Path(item.output).resolve()
            raw = output.with_name(f"{output.stem}-raw.srt")
            stable = output.with_name(f"{output.stem}-stable.json")
            if (not output.is_relative_to(self._batch_dir(batch_id).resolve())
                    or raw.is_symlink() or stable.is_symlink() or not raw.is_file() or not stable.is_file()):
                raise ValueError("识别断点已移动或清理，无法只补翻译 / Recognition files are missing")
            data = item.model_dump(exclude={"group", "priority"})
            return TaskRequest.model_validate({
                **data, "stage": "translated-srt" if item.stage == "translated-srt" else "final-srt",
                "output": str(output), "resume": True, "gemini_transcribe_paid": False, "moss_pro_paid": False,
            })

    def import_manifest(self, path: str | Path) -> tuple[BatchRequest, list[str]]:
        """Read a core-compatible JSONL manifest without accepting owned paths."""

        from finesub.batch_state import strip_view_keys

        source = Path(path).expanduser().resolve()
        if source.stat().st_size > 8 * 1024 * 1024:
            raise ValueError("批次清单不能超过 8 MB。")
        rows = _read_manifest_rows(source)
        items: list[BatchItemRequest] = []
        ignored: set[str] = set()
        batch_options: dict[str, Any] = {}
        for index, raw in enumerate(rows, 1):
            desktop = raw.get("_desktop") if isinstance(raw.get("_desktop"), dict) else {}
            row = strip_view_keys(raw)
            for field in _MANAGED_MANIFEST_FIELDS & row.keys():
                ignored.add(field)
                row.pop(field, None)
            normalized = {
                _MANIFEST_TO_DESKTOP.get(key, key): value
                for key, value in row.items()
            }
            for field in _DESKTOP_ROW_FIELDS:
                if field in desktop:
                    normalized[field] = desktop[field]
            try:
                normalized.update(moss_pro_paid=False, gemini_transcribe_paid=False, allow_fish_repair=False)
                if desktop and "ass" not in normalized:
                    normalized.update(ass=False, small_track_lanes=False, filler_tier="保留")
                items.append(BatchItemRequest.model_validate(normalized))
            except ValueError as error:
                raise ValueError(f"批次清单第 {index} 行无效：{error}") from error
            if index == 1 and isinstance(desktop.get("batch"), dict):
                batch_options = {
                    key: value
                    for key, value in desktop["batch"].items()
                    if key in _BATCH_OPTION_FIELDS
                }
        try:
            return (
                BatchRequest.model_validate({**batch_options, "items": items}),
                sorted(ignored),
            )
        except ValidationError as error:
            mixed = next((entry["msg"] for entry in error.errors(include_input=False)
                          if entry["type"] == "mixed_batch_media"), "")
            if mixed:
                raise ValueError(mixed) from error
            raise ValueError(f"批次清单无效：{error}") from error

    def export_manifest(self, path: str | Path, request: BatchRequest) -> dict[str, Any]:
        """Write a JSONL manifest accepted by both the CLI and Desktop."""

        destination = Path(path).expanduser().resolve()
        lines: list[str] = []
        batch_options = {
            "workers": request.workers.model_dump(mode="json"),
            "asr_queue_size": request.asr_queue_size,
            "retry_failed": request.retry_failed,
        }
        for index, item in enumerate(request.items):
            row = item.model_dump(mode="json", exclude_none=True)
            row.update(llm_call_options(item))
            if unified_llm_contract():
                row.pop("llm_correction_media", None)
                row.pop("llm_planning_media", None)
            row.pop("output", None)
            desktop = {field: row.pop(field) for field in _DESKTOP_ROW_FIELDS if field in row}
            desktop.pop("allow_fish_repair", None)
            desktop.pop("moss_pro_paid", None)
            desktop.pop("gemini_transcribe_paid", None)
            if index == 0:
                desktop["batch"] = batch_options
            normalized = {
                _DESKTOP_TO_MANIFEST.get(key, key): value
                for key, value in row.items()
            }
            normalized["_desktop"] = desktop
            lines.append(json.dumps(normalized, ensure_ascii=False, separators=(",", ":")))
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(
            f".{destination.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        temporary.write_text("\n".join(lines) + "\n", encoding="utf-8")
        os.replace(temporary, destination)
        return {"path": str(destination), "count": len(lines)}

    def is_running(self) -> bool:
        with self._lock:
            return bool(
                self._snapshot is not None
                and self._snapshot.state == "running"
                and self._process is not None
                and self._process.poll() is None
            )

    def open_batch_directory(
        self, batch_id: str, opener: Callable[[Path], None]
    ) -> Path:
        with self._lock:
            snapshot = self._find(batch_id)
            target = self._batch_dir(snapshot.batch_id)
            target.mkdir(parents=True, exist_ok=True)
        opener(target)
        return target

    def open_owned_output(
        self, batch_id: str, output_path: str, opener: Callable[[Path], None]
    ) -> Path:
        with self._lock:
            snapshot = self._find(batch_id)
            target = Path(output_path).expanduser().resolve()
            allowed = {
                Path(value).expanduser().resolve()
                for item in snapshot.items
                for value in item.outputs.values()
            }
            if target not in allowed or not target.is_file():
                raise ValueError("path is not a published output of this batch")
        opener(target)
        return target

    def open_log(self, batch_id: str, opener: Callable[[Path], None]) -> Path:
        with self._lock:
            snapshot = self._find(batch_id)
            target = Path(snapshot.log_path).expanduser().resolve()
            if target.parent != self._batch_dir(snapshot.batch_id).resolve():
                raise ValueError("batch log escaped its owned directory")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.touch(exist_ok=True)
        opener(target)
        return target

    def _resolve_outputs(self, batch_id: str, request: BatchRequest) -> BatchRequest:
        items: list[BatchItemRequest] = []
        for index, item in enumerate(request.items):
            if item.output:
                items.append(item)
                continue
            stem = task_stem(item)
            output = self._batch_dir(batch_id) / f"{index + 1:03d}-{stem}" / f"{stem}.srt"
            items.append(item.model_copy(update={"output": str(output)}))
        return request.model_copy(update={"items": items})

    @staticmethod
    def _initial_items(request: BatchRequest) -> list[BatchItemSnapshot]:
        return [
            BatchItemSnapshot(
                index=index,
                input=item.input,
                label=Path(item.input).name or item.input,
            )
            for index, item in enumerate(request.items)
        ]

    def _spawn(self, batch_id: str, request: BatchRequest) -> Any:
        activity = holding_activity(self.history_path.parent)
        activity.__enter__()
        try:
            process = self._spawn_process(batch_id, request)
        except BaseException:
            activity.__exit__(None, None, None)
            raise
        self._runtime_activities[id(process)] = activity
        return process

    def _spawn_process(self, batch_id: str, request: BatchRequest) -> Any:
        context = self._worker_context
        environment = os.environ.copy()
        environment.update(context.environment)
        environment["FINESUB_NO_TELEMETRY"] = "1"
        apply_network_route(environment, network_routes()[0])
        pinned, _notice = device_environment(request.items[0], self.available_gpus)
        environment.update(pinned)
        environment["YANAMI_SUB_BATCH_ROOT"] = str(self._batch_dir(batch_id))
        environment[TASK_ACTIVITY_ROOT_VARIABLE] = str(self.history_path.parent)
        creationflags = (
            getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            | getattr(subprocess, "CREATE_NO_WINDOW", 0)
            if os.name == "nt"
            else 0
        )
        process = self.process_factory(
            [
                context.python_executable,
                "-m",
                "desktop.backend.worker.batch_main",
                "--batch-id",
                batch_id,
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="surrogateescape",
            bufsize=1,
            env=environment,
            cwd=context.working_directory,
            creationflags=creationflags,
            start_new_session=os.name != "nt",
        )
        try:
            if process.stdin is None or process.stdout is None:
                raise RuntimeError("batch worker process pipes were not created")
            process.stdin.write(request.model_dump_json() + "\n")
            process.stdin.flush()
        except BaseException:
            self.terminate_process_tree(process)
            raise
        return process

    def _start_reader(self, batch_id: str, process: Any) -> None:
        threading.Thread(
            target=self._read_worker,
            args=(batch_id, process),
            daemon=True,
        ).start()

    def _read_worker(self, batch_id: str, process: Any) -> None:
        try:
            failed = self._consume_worker(batch_id, process)
            if failed and self.on_runtime_failure is not None:
                try:
                    note = self.on_runtime_failure()
                except Exception:
                    LOGGER.exception("post-failure batch runtime check failed")
                    note = ""
                with self._lock:
                    if note and self._process is process and self._snapshot is not None:
                        self._append_log(self._snapshot, BatchWorkerEvent.log(batch_id, note))
        except BaseException:
            self.terminate_process_tree(process)
            raise
        finally:
            with self._lock:
                activity = self._runtime_activities.pop(id(process), None)
                if self._process is process:
                    self._process = None
            if activity is not None:
                activity.__exit__(None, None, None)

    def _consume_worker(self, batch_id: str, process: Any) -> bool:
        assert process.stdout is not None
        for line in process.stdout:
            event = parse_batch_event(line, batch_id=batch_id)
            with self._lock:
                snapshot = self._snapshot
                if snapshot is None or snapshot.batch_id != batch_id or self._process is not process:
                    continue
                previous_items = snapshot.items
                self._apply_event(snapshot, event)
                outcome = event.type in {"completed", "failed"}
                if event.type == "snapshot" and previous_items != snapshot.items:
                    self._history_dirty = True
                    snapshot.updated_at = time.time()
                    outcome = [item for item in previous_items if item.state not in {"queued", "running"}] != [
                        item for item in snapshot.items if item.state not in {"queued", "running"}
                    ]
                if outcome:
                    snapshot.updated_at = time.time()
                    # Preserve item outcomes and their output paths without waiting for the batch to finish.
                    self._persist_history()
                elif self._history_dirty and monotonic() >= self._next_progress_save:
                    self._persist_history()
        return_code = process.wait()
        with self._lock:
            snapshot = self._snapshot
            if snapshot is not None and snapshot.batch_id == batch_id and self._process is process:
                if snapshot.state == "running":
                    snapshot.state = "failed"
                    snapshot.error = f"批处理进程意外退出（代码 {return_code}）。"
                    self._append_log(snapshot, BatchWorkerEvent(
                        type="failed", batch_id=batch_id,
                        payload={"message": snapshot.error},
                    ))
                    snapshot.updated_at = time.time()
                self._persist_history()
                return snapshot.state == "failed" or (
                    snapshot.state == "completed" and any(item.state == "failed" for item in snapshot.items))
        return False

    def _apply_event(self, snapshot: BatchSnapshot, event: BatchWorkerEvent) -> None:
        if event.type == "log":
            index = event.payload.get("index")
            activity = event.payload.get("activity")
            if isinstance(activity, dict) and isinstance(index, int) and 0 <= index < len(snapshot.items):
                row = snapshot.items[index]
                row.activity = [*row.activity[-59:], activity]
            self._append_log(snapshot, event)
            return
        if event.type == "started":
            return
        activity_by_index = {row.index: row.activity for row in snapshot.items}
        previously_done = {item.index for item in snapshot.items if item.state == "done"}
        if event.type == "snapshot":
            rows = event.payload.get("items", [])
            snapshot.items = [BatchItemSnapshot.model_validate(row) for row in rows]
        elif event.type == "completed":
            rows = event.payload.get("items", [])
            if isinstance(rows, list):
                snapshot.items = [BatchItemSnapshot.model_validate(row) for row in rows]
            snapshot.state = "completed"
        elif event.type == "failed":
            snapshot.state = "failed"
            snapshot.error = str(event.payload.get("message") or "批处理失败。")
            self._append_log(snapshot, event)
        for row in snapshot.items:
            row.activity = activity_by_index.get(row.index, [])
        if event.type in {"snapshot", "completed"} and len(snapshot.items) < len(snapshot.request.items):
            snapshot.items.extend(self._initial_items(snapshot.request)[len(snapshot.items):])
            if event.type == "completed":
                snapshot.state = "interrupted"
                snapshot.error = "追加项目已保存，但本轮已结束；点击继续批次 / Added items are saved; resume this batch to process them."
                self._append_log(snapshot, BatchWorkerEvent.log(snapshot.batch_id, snapshot.error))
        for item in snapshot.items:
            if item.state == "done" and item.index not in previously_done and item.outputs:
                self._append_log(snapshot, BatchWorkerEvent(
                    type="log", batch_id=event.batch_id, timestamp=event.timestamp,
                    payload={"message": f"Saved item {item.index + 1}: " + "; ".join(item.outputs.values()) + f"\nShared batch log: {snapshot.log_path}"},
                ))

    @staticmethod
    def _append_log(snapshot: BatchSnapshot, event: BatchWorkerEvent) -> None:
        message = format_log_message(str(event.payload.get("message") or ""), event.timestamp)
        if not message:
            return
        path = Path(snapshot.log_path)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8", newline="\n") as handle:
                handle.write(message + "\n")
        except OSError:
            LOGGER.exception("could not write the batch log")

    def _ensure_idle(self) -> None:
        if self.is_running():
            raise BatchAlreadyRunning("a batch is already running")

    def _find(self, batch_id: str) -> BatchSnapshot:
        for snapshot in self._history:
            if snapshot.batch_id == batch_id:
                return snapshot
        raise BatchNotFound(batch_id)

    def _batch_dir(self, batch_id: str) -> Path:
        return self.output_root / batch_id

    def _load_history(self) -> None:
        if not self.history_path.is_file():
            return
        try:
            body = json.loads(self.history_path.read_text(encoding="utf-8"))
            rows = body if isinstance(body, list) else []
            self._history = []
            for row in rows:
                try:
                    self._history.append(BatchSnapshot.model_validate(row, context={"archive": True}))
                except ValueError:
                    LOGGER.warning("Skipped an unreadable batch history record")
        except (OSError, ValueError):
            self._history = []
        if self._history:
            self._snapshot = self._history[-1]
            if self._snapshot.state == "running":
                self._snapshot.state = "interrupted"
                self._snapshot.error = "上次运行意外中断，可以继续批次。"
                self._snapshot.updated_at = time.time()
                self._persist_history()

    def _persist_history(self, *, strict: bool = False) -> None:
        self._history_dirty = True
        self._next_progress_save = monotonic() + self.PROGRESS_SAVE_INTERVAL
        temporary = self.history_path.with_name(
            f".{self.history_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            self.history_path.parent.mkdir(parents=True, exist_ok=True)
            rows = self._history[-self.HISTORY_LIMIT :]
            temporary.write_text(
                json.dumps(
                    [row.model_dump(mode="json") for row in rows],
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            os.replace(temporary, self.history_path)
            self._history_dirty = False
        except OSError:
            # State publication is ancillary to the run. A transient antivirus
            # or filesystem lock must not kill the reader thread and turn a
            # completed core batch into an apparent crash.
            LOGGER.exception("could not write the batch history")
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                pass
            if strict:
                raise
