from __future__ import annotations

import argparse
from contextlib import nullcontext, redirect_stderr, redirect_stdout
import json
import os
from pathlib import Path
import sys
import threading
import traceback
from typing import Any

from finesub.reporting import quieted_libraries
from finesub_bootstrap.locks import TASK_ACTIVITY_ROOT_VARIABLE, holding_activity

from desktop.backend.batches.item_settings import completed_outputs, published_outputs, validate_item_materials
from desktop.backend.batches.protocol import BatchWorkerEvent, encode_batch_event
from desktop.backend.common.artifact_diagnostics import BATCH_DIAGNOSTICS, append_artifact_diagnostics
from desktop.backend.common.models import (
    BatchItemRequest,
    BatchItemSnapshot,
    BatchRequest,
)
from desktop.backend.settings.local_agents import install_local_agent_command_overrides
from desktop.backend.common.core_compat import effective_task_request, llm_call_options, validate_side_track, speech_call_options, unified_llm_contract
from desktop.backend.worker.main import (
    WorkerReporter,
    speech_model_provenance,
    cleanup_task_intermediates,
    _agent_error_message,
    _agent_route_failures,
    _artifact_agent_route_failures,
    _correction_exhausted,
    _expected_subtitles,
    _failed_post_correction_knowledge_update,
    _publish_output,
    _prepare_task_knowledge,
    _route_artifact_log,
    _routing_override,
)
from desktop.backend.worker.model_source import source_route
from desktop.backend.worker.protocol import EventLogWriter
from desktop.backend.worker.runtime import initialize_native_paths, record_runtime_success
from desktop.backend.worker.qwen_attention import configure_qwen_attention
from desktop.backend.worker.compiler_output import configure_compiler_output
from desktop.backend.worker.url_input import run_after_url_download


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="FineSub isolated desktop batch worker")
    parser.add_argument("--batch-id", required=True)
    return parser.parse_args()


def _item_options(
    item: BatchItemRequest, workers: dict[str, int], *, task_id: str
) -> dict[str, Any]:
    options = item.model_dump(mode="python")
    for key in ("diarize", "diarize_backend", "diarize_max_speakers", "speaker_tracks"):
        options.pop(key, None)
    options.pop("ass_palette", None)
    options.pop("allow_fish_repair", None)
    options.update(speech_call_options(item))
    options.update(llm_call_options(item))
    if unified_llm_contract():
        options.pop("llm_correction_media", None)
        options.pop("llm_planning_media", None)
    options["source"] = options.pop("input")
    options.pop("cleanup_intermediate", None)
    options.pop("gemini_transcribe_paid", None)
    if not item.side_track:
        options.pop("chat_condense", None)
    options.pop("moss_pro_paid", None)
    options.pop("llm_model", None)
    options.pop("llm_source", None)
    options.pop("llm_agent", None)
    options.pop("llm_preset", None)
    options.pop("llm_preset_defaults", None)
    options.pop("link_format", None)
    options["task_id"] = task_id
    options["_batch_workers"] = workers
    return options


def _selected_download(row, options):
    """Keep exact-format downloads in the scheduler's normal download slot."""
    def payload(local, **resolved):
        return {
            "audio": local, "output": resolved["output_path"], "llm_video": resolved["llm_video"],
            "extra_info": resolved["extra_info"], "_prior_timing": resolved["_prior_timing"],
            "_run_started_monotonic": resolved["_run_started_monotonic"],
        }

    resolved_options = {key: value for key, value in options.items() if key != "source"}
    return run_after_url_download(payload, row.input, link_format=row.link_format,
                                  output_path=options["output"], **resolved_options)


def _failed_item(source: str, error: BaseException):
    from finesub.scheduler import BatchItem

    def fail(_payload: Any) -> Any:
        raise error

    return BatchItem(
        label=Path(source).name or source,
        stages={"download": fail},
        row={"source": source},
    )


def run_batch_request(
    request: BatchRequest,
    *,
    batch_id: str,
    batch_root: Path,
    emit,
    build_item=None,
    run_batch=None,
    default_pipeline_paths=None,
    claims=None,
) -> list[BatchItemSnapshot]:
    if build_item is None or claims is None:
        from finesub.pipeline import build_item as core_build_item
        from desktop.backend.worker.batch_claims import BatchOutputClaims

        build_item = build_item or core_build_item
        claims = claims or BatchOutputClaims()
    if run_batch is None:
        from finesub.scheduler import run_batch as core_run_batch

        run_batch = core_run_batch
    if default_pipeline_paths is None:
        from finesub.stages import default_pipeline_paths as core_pipeline_paths

        default_pipeline_paths = core_pipeline_paths

    request = request.model_copy(update={"items": [effective_task_request(item) for item in request.items]})
    request.validate_shared_media()
    validate_item_materials(request.items)
    batch_root.mkdir(parents=True, exist_ok=True)
    published = published_outputs(batch_root)
    finished = completed_outputs(request.items, published)
    workers = request.workers.model_dump(mode="python")
    items = []
    route_item = next(
        (item for i, item in enumerate(request.items) if i not in finished and item.stage in {"translated-srt", "final-srt"}),
        next((item for i, item in enumerate(request.items) if i not in finished), request.items[0]),
    )
    skip_reasons: dict[int, str] = {}
    # A single `source_route()` call covers item construction *and* the
    # `run_batch(...)` execution below -- previously this opened two
    # independent context managers (see the removed second `with` block
    # further down). Each call to `source_route()`/`_targets()` re-derives
    # the candidate model list from live state (env vars, detected Agent
    # tiers), and while the resulting `group_id` is a deterministic hash of
    # that list, nothing guaranteed the *inputs* stayed identical between
    # the two calls -- e.g. an Agent detection result or an env var changing
    # between them could route item construction against one model group
    # and the actual batch execution against a different, silently
    # inconsistent one. Reusing a single `route` for both removes that
    # TOCTOU-style gap entirely instead of relying on the two computations
    # happening to agree.
    with source_route(route_item) as route, _routing_override(route.models):
        if route.targets:
            emit(BatchWorkerEvent.log(
                batch_id, f"模型来源：{route.source}；尝试顺序：{', '.join(route.targets)}"
            ))
        labels = {}

        def build_row(index, row):
            if index in finished:
                from finesub.scheduler import BatchItem
                # Preserve original indexes, controls and workspace paths without
                # scheduling even a post-translation knowledge call.
                item = BatchItem(label=Path(row.input).name or row.input, stages={}, row={"source": row.input})
            else:
                item = prepare_row(index, row)
            original = item.label
            suffix = 1
            while item.label in labels:
                suffix += 1
                item.label = f"{original} ({suffix})"
            labels[item.label] = index
            return item

        def prepare_row(index, row):
            try:
                effective_row = row
                if row.stage in {"translated-srt", "final-srt"}:
                    effective_row = row.model_copy(update={
                        "llm_correction_media": route.correction_media,
                        "llm_planning_media": route.planning_media,
                    })
                if route.skip_reason and row.stage in {"translated-srt", "final-srt"}:
                    skip_reasons[index] = route.skip_reason
                    effective_row = row.model_copy(update={"stage": "raw-srt"})
                if effective_row.stage == "raw-srt":
                    effective_row = effective_row.model_copy(update={"llm_video": None, "refined_srt": None, "side_track": None})
                if effective_row.stage in {"translated-srt", "final-srt"}:
                    for path in (effective_row.llm_video, effective_row.refined_srt, effective_row.side_track):
                        if path and not Path(path).expanduser().is_file():
                            raise ValueError(f"本条项目的参考文件不存在：{path} / Per-item reference file not found")
                validate_side_track(effective_row)
                from desktop.backend.worker.core09 import preserve_legacy_chat
                preserve_legacy_chat(effective_row)
                _prepare_task_knowledge(effective_row, stage=effective_row.stage,
                    config_files=getattr(route, "backup_files", None))
                options = _item_options(effective_row, workers, task_id=f"{batch_id}-{index + 1}")
                item = build_item(options, claims=claims)
                if effective_row.link_format:
                    item.stages = {**item.stages, "download": lambda _: _selected_download(effective_row, options)}
                # Was `route.source == "agent" and ...`: an API-sourced item
                # whose correction call failed at runtime (rate limit,
                # revoked key, network error, ...) fell straight through to
                # the scheduler's own retry/failure handling with no chance
                # to degrade to the raw subtitle, unlike an Agent-sourced
                # item. The guard now applies uniformly to both sources.
                if not route.skip_reason and "llm" in item.stages:
                    original_llm = item.stages["llm"]

                    def guarded_llm(payload, *, _call=original_llm, _row=row, _index=index, _source=route.source):
                        artifact_log, artifact_offset = _route_artifact_log(_row)
                        logged_failures: set[str] = set()

                        def log_failure(message: str) -> None:
                            emit(BatchWorkerEvent.log(batch_id, f"项目 {_index + 1}：{message}"))

                        try:
                            return _call(payload)
                        except Exception as error:
                            if _source == "agent":
                                _agent_route_failures(
                                    getattr(error, "_harness_route_decision", None),
                                    getattr(error, "_harness_execution_attempts", None),
                                    log_failure, logged_failures,
                                )
                            if _failed_post_correction_knowledge_update(_row, error):
                                emit(BatchWorkerEvent.log(
                                    batch_id,
                                    f"项目 {_index + 1} 字幕已生成，后置知识库更新失败并已跳过："
                                    f"{_agent_error_message(error)}",
                                ))
                                return payload
                            if _correction_exhausted(_row, error, source=_source):
                                reason = (
                                    f"项目 {_index + 1} 所有本地 Agent 均未完成纠错翻译；"
                                    f"保留原始字幕：{_agent_error_message(error)}"
                                    if _source == "agent" else
                                    f"项目 {_index + 1} 纠错翻译失败，已保留原始字幕："
                                    f"{_agent_error_message(error)}"
                                )
                                skip_reasons[_index] = reason
                                emit(BatchWorkerEvent.log(batch_id, reason))
                                return payload
                            raise
                        finally:
                            if _source == "agent":
                                _artifact_agent_route_failures(
                                    artifact_log, artifact_offset, log_failure, logged_failures
                                )

                    item.stages = {**item.stages, "llm": guarded_llm}
                return item
            except BaseException as error:  # one malformed/disappeared item may fail alone
                return _failed_item(row.input, error)

        items.extend(build_row(index, row) for index, row in enumerate(request.items))

        def admit(control):
            index = int(control["desktop_index"])
            if index < len(request.items):
                raise ValueError("项目已在恢复清单中 / Item already in resumed request")
            if index != len(request.items):
                raise ValueError("追加项目顺序不连续，请继续批次 / Intake index gap; resume batch")
            row = effective_task_request(BatchItemRequest.model_validate(control["request"]))
            if row.input != control["source"]:
                raise ValueError("Intake source mismatch")
            BatchRequest.model_validate({**request.model_dump(), "items": [
                *[item.model_dump() for item in request.items], row.model_dump()]})
            validate_item_materials([*request.items, row])
            request.items.append(row)
            item = build_row(index, row)
            items.append(item)
            return item

        from finesub.batch_state import control_intake
        intake = control_intake(batch_root / "control.jsonl", admit=admit,
                                cursor_path=batch_root / "control-cursor.txt")

        published_path = batch_root / "published.json"
        publish_errors: dict[int, str] = {}
        publication_lock = threading.Lock()

        def save_published() -> None:
            temporary = published_path.with_name(f".{published_path.name}.{os.getpid()}.tmp")
            temporary.write_text(
                json.dumps(published, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            os.replace(temporary, published_path)

        def snapshots(results) -> list[BatchItemSnapshot]:
            rows: list[BatchItemSnapshot] = []
            for index, result in enumerate(results):
                state = "done" if index in finished else result.view_state
                error = result.error
                if index in publish_errors:
                    state = "failed"
                    error = publish_errors[index]
                outputs = published.get(str(index), {})
                correction_skipped = (
                    state == "done" and request.items[index].stage in {"translated-srt", "final-srt"}
                    and "rawSrt" in outputs and not {"translatedSrt", "finalSrt"} & outputs.keys()
                )
                rows.append(
                    BatchItemSnapshot(
                        index=index,
                        input=request.items[index].input,
                        label=items[index].label,
                        state=state,
                        stage="" if index in finished else result.stage,
                        error=error,
                        correction_skipped=correction_skipped,
                        skip_reason=(skip_reasons.get(index, "已保留原始字幕，可单独补译 / Raw subtitle kept; translation can be continued")
                                     if correction_skipped else ""),
                        outputs=outputs,
                    )
                )
            return rows

        def publish(_items, results) -> None:
            with publication_lock:
                for index, result in enumerate(results):
                    key = str(index)
                    existing = published.get(key, {})
                    if index in finished or result.status != "done":
                        continue
                    # An older fallback may only have a raw subtitle. Keep it
                    # if no translated artifact was produced by this attempt.
                    if existing.get("rawSrt") and Path(existing["rawSrt"]).is_file() and (
                        index in skip_reasons or not result.payload
                    ):
                        continue
                    published.pop(key, None)
                    item_request = request.items[index]
                    if index in skip_reasons:
                        item_request = item_request.model_copy(update={"stage": "raw-srt"})
                    try:
                        payload = result.payload or {}
                        paths = default_pipeline_paths(
                            payload["audio"], output_path=payload.get("output")
                        )
                        outputs = _publish_output(
                            paths,
                            item_request,
                            task_id=f"{batch_id}-{index + 1}",
                        )
                        published[key] = outputs
                        provenance = speech_model_provenance(paths)
                        if provenance:
                            emit(BatchWorkerEvent.log(batch_id, f"[{index + 1}] {provenance}"))
                        from desktop.backend.worker.url_input import video_result
                        outputs.update(video_result(item_request.model_copy(update={"output":payload.get("output")}),payload.get("audio")))
                        save_published()
                        cleanup = bool(item_request.cleanup_intermediate and outputs and index not in skip_reasons)
                        append_artifact_diagnostics(batch_root / BATCH_DIAGNOSTICS, paths,
                            stage=item_request.stage, item=index + 1,
                            action="before_cleanup" if cleanup else "completed")
                        if cleanup:
                            cleanup_task_intermediates(
                                paths.final_srt,
                                preserve=outputs.values(),
                            )
                    except Exception as error:  # publishing fails this item, not the batch
                        publish_errors[index] = f"{type(error).__name__}: {error}"
                emit(
                    BatchWorkerEvent(
                        type="snapshot",
                        batch_id=batch_id,
                        payload={
                            "items": [row.model_dump(mode="json") for row in snapshots(results)]
                        },
                    )
                )

        # `run_batch` now executes inside the *same* `source_route()` scope
        # that built `items` above, instead of a second independent call.
        # See the comment where this `with` block opens.
        def reporter(label):
            def forward(event):
                if event.type not in {"stage", "progress", "log"}:
                    return
                data = event.payload
                message = data.get("message") or data.get("stage", "")
                if event.type == "progress":
                    message = f"{message}: {data.get('completed')}/{data.get('total')} {data.get('unit', '')}"
                emit(BatchWorkerEvent(
                    type="log", batch_id=batch_id, timestamp=event.timestamp,
                    payload={"message": f"[{label}] {message}", "index": labels.get(label),
                             "activity": event.model_dump(mode="json")},
                ))
            return WorkerReporter(f"{batch_id}:{label}", forward)

        results = run_batch(
            items,
            workers=workers,
            asr_queue_size=request.asr_queue_size,
            retry_failed=request.retry_failed,
            status_path=batch_root / "batch-status.jsonl",
            publish=publish,
            intake=intake,
            item_reporter=reporter,
        )
    final = snapshots(results)
    emit(
        BatchWorkerEvent(
            type="completed",
            batch_id=batch_id,
            payload={"items": [row.model_dump(mode="json") for row in final]},
        )
    )
    return final


def main() -> int:
    args = _parse_args()
    install_local_agent_command_overrides()
    request_line = sys.stdin.readline()
    if not request_line:
        raise ValueError("batch request is missing")
    request = BatchRequest.model_validate_json(request_line)
    batch_root = Path(
        os.environ.get("YANAMI_SUB_BATCH_ROOT", "")
    ).expanduser()
    if not str(batch_root) or str(batch_root) == ".":
        raise RuntimeError("YANAMI_SUB_BATCH_ROOT is required")
    batch_root.mkdir(parents=True, exist_ok=True)

    protocol_output = sys.stdout
    write_lock = threading.Lock()

    def emit(event: BatchWorkerEvent) -> None:
        with write_lock:
            protocol_output.write(encode_batch_event(event))
            protocol_output.flush()

    def forward_log(event) -> None:
        emit(BatchWorkerEvent(
            type="log", batch_id=args.batch_id,
            timestamp=event.timestamp, payload=event.payload,
        ))

    log_writer = EventLogWriter(args.batch_id, forward_log)
    activity_root = os.environ.get(TASK_ACTIVITY_ROOT_VARIABLE, "")
    activity = (
        holding_activity(Path(activity_root)) if activity_root else nullcontext()
    )
    try:
        emit(BatchWorkerEvent(type="started", batch_id=args.batch_id))
        with activity, redirect_stdout(log_writer), redirect_stderr(log_writer), quieted_libraries(
            "normal"
        ):
            initialize_native_paths()
            from desktop.backend.worker.recovery import install
            install()
            configure_compiler_output()
            configure_qwen_attention()
            final = run_batch_request(
                request,
                batch_id=args.batch_id,
                batch_root=batch_root,
                emit=emit,
            )
            if final and all(row.state == "done" for row in final):
                record_runtime_success()
        return 0
    except BaseException as error:
        traceback.print_exc(file=log_writer)
        log_writer.flush()
        emit(
            BatchWorkerEvent(
                type="failed",
                batch_id=args.batch_id,
                payload={"message": f"{type(error).__name__}: {error}"},
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
