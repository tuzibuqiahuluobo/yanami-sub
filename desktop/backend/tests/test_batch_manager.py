from __future__ import annotations

from io import StringIO
import json
from pathlib import Path
import sys
import time

import pytest

from desktop.backend.batches.manager import BatchManager
from desktop.backend.batches.protocol import (
    BatchWorkerEvent,
    encode_batch_event,
    parse_batch_event,
)
from desktop.backend.common.models import BatchRequest, BatchSnapshot
from desktop.backend.worker.protocol import format_log_message


class FakeProcess:
    def __init__(self, output: str, return_code: int = 0) -> None:
        self.stdin = StringIO()
        self.stdout = StringIO(output)
        self.return_code = return_code

    def poll(self):
        return self.return_code

    def wait(self):
        return self.return_code


def test_completion_poll_skips_history_and_reports_each_finished_run_once(tmp_path, monkeypatch):
    history = tmp_path / "batches.json"
    manager = BatchManager(python_executable="unused", worker_env={}, history_path=history, output_root=tmp_path)
    monkeypatch.setattr(manager, "_spawn", lambda *_: FakeProcess(""))
    monkeypatch.setattr(manager, "_start_reader", lambda *_: None)
    batch = manager.start(BatchRequest(items=[
        {"input": "a.wav"}, {"input": "b.wav"}, {"input": "c.wav"},
    ]))
    assert manager.completion(0) is None
    snapshot = manager._snapshot
    snapshot.items[0].state = "done"
    snapshot.items[1].state = "done"
    snapshot.items[1].correction_skipped = True
    snapshot.items[2].state = "failed"
    snapshot.state = "completed"
    completion = manager.completion(0)
    assert completion == {"run_id": 1, "batch_id": batch.batch_id, "state": "completed",
                          "log_path": batch.log_path, "done": 1, "failed": 1, "skipped": 1}
    snapshot.updated_at += 1
    assert manager.completion(1) is None
    manager._persist_history()
    assert BatchManager(python_executable="unused", worker_env={}, history_path=history,
                        output_root=tmp_path).completion(0) is None
    manager.resume(batch.batch_id)
    snapshot.state = "cancelled"
    assert manager.completion(1)["run_id"] == 2
    assert manager.completion(2) is None


def test_batch_keeps_legacy_records_but_blocks_duplicate_reference_files(tmp_path):
    history = tmp_path / "batches.json"
    request = {"items": [
        {"input": "a.mp4", "stage": "final-srt", "refined_srt": str(tmp_path / "shared.srt")},
        {"input": "b.mp4", "stage": "final-srt", "refined_srt": str(tmp_path / "." / "shared.srt")},
    ]}
    raw = {"batch_id": "batch-old", "state": "failed", "created_at": 1, "updated_at": 1,
           "items": [], "request": request}
    history.write_text(json.dumps([{"bad": True}, raw]), encoding="utf-8")
    manager = BatchManager(python_executable="unused", worker_env={},
        process_factory=lambda *_a, **_kw: pytest.fail("should not spawn unsafe request"),
        history_path=history, output_root=tmp_path)
    assert manager.history()[0].batch_id == "batch-old"
    with pytest.raises(ValueError, match="第 1 和 2 项"):
        manager.resume("batch-old")


def test_batch_can_prepare_one_raw_item_for_translation_without_changing_history(tmp_path):
    history = tmp_path / "batches.json"
    item = tmp_path / "batch-old" / "001-test"
    item.mkdir(parents=True)
    (item / "test-raw.srt").write_text("raw", encoding="utf-8")
    stable = item / "test-stable.json"
    stable.write_text("{}", encoding="utf-8")
    request = {"items": [{"input": "a.mp4", "stage": "translated-srt", "resume": False,
        "output": str(item / "test.srt"), "moss_pro_paid": True}]}
    snapshot = BatchSnapshot.model_validate({"batch_id": "batch-old", "state": "completed",
        "created_at": 1, "updated_at": 1, "request": request, "items": [
            {"index": 0, "input": "a.mp4", "label": "a", "state": "done", "correction_skipped": True,
             "outputs": {"rawSrt": str(item / "test-raw.srt")}}]})
    history.write_text(json.dumps([snapshot.model_dump(mode="json")]), encoding="utf-8")
    manager = BatchManager(python_executable="unused", worker_env={},
        process_factory=lambda *_a, **_kw: pytest.fail("only prepare, never run"),
        history_path=history, output_root=tmp_path)
    next_task = manager.translation_request(snapshot.batch_id, 0)
    assert next_task.stage == "translated-srt" and next_task.resume is True and next_task.moss_pro_paid is False
    assert next_task.output == str(item / "test.srt")
    assert manager.history()[0] == snapshot
    stable.unlink()
    with pytest.raises(ValueError, match="Recognition files are missing"):
        manager.translation_request(snapshot.batch_id, 0)


def test_running_append_inherits_shared_choices_but_never_per_item_files(tmp_path, monkeypatch):
    manager = BatchManager(python_executable="unused", worker_env={},
        process_factory=lambda *_a, **_kw: pytest.fail("mocked spawn"),
        history_path=tmp_path / "batches.json", output_root=tmp_path)
    monkeypatch.setattr(manager, "_spawn", lambda *_: FakeProcess("", return_code=None))
    monkeypatch.setattr(manager, "_start_reader", lambda *_: None)
    request = BatchRequest.model_validate({"items": [
        {"input": "https://example.test/first", "name": "first",
         "stage": "final-srt", "llm_video": "video.mp4", "refined_srt": "first.srt",
         "link_format": {"container": "mp4", "format_id": "399"}}
    ]})
    started = manager.start(request)
    updated = manager.append(started.batch_id, ["second.mp4"])
    first, second = updated.request.items
    assert first.name == "first" and first.link_format is not None
    assert second.stage == first.stage and second.name == ""
    assert second.llm_video is second.refined_srt is second.link_format is None
    assert Path(second.output).parent != Path(first.output).parent


@pytest.mark.parametrize("failure", [False, True])
def test_batch_handoff_lease_covers_spawn_and_is_released_on_exit_or_failure(tmp_path, monkeypatch, failure):
    from finesub_bootstrap.locks import active_run_count
    root = tmp_path / "user-data"
    process = FakeProcess("")
    def spawn(*_args, **_kwargs):
        assert active_run_count(root) > 0
        if failure:
            raise OSError("spawn failed")
        return process
    manager = BatchManager(python_executable="python.exe", worker_env={},
        process_factory=spawn, history_path=root / "batches.json", output_root=tmp_path / "tasks")
    monkeypatch.setattr(manager, "_start_reader", lambda *_args: None)
    request = BatchRequest.model_validate({"items": [{"input": "a.wav"}]})
    if failure:
        with pytest.raises(OSError, match="spawn failed"):
            manager.start(request)
    else:
        started = manager.start(request)
        assert active_run_count(root) > 0
        manager._read_worker(started.batch_id, process)
    assert active_run_count(root) == 0 and not manager._runtime_activities


def test_batch_protocol_turns_non_protocol_output_into_a_log() -> None:
    event = parse_batch_event("a library banner\n", batch_id="batch-1")

    assert event.type == "log"
    assert event.batch_id == "batch-1"
    assert event.payload["message"] == "a library banner"


def test_batch_protocol_keeps_mixed_language_log_text() -> None:
    event = BatchWorkerEvent.log("batch-1", "纠错翻译 Translation / café / 日本語 ✅")

    received = parse_batch_event(
        encode_batch_event(event).encode("utf-8").decode("utf-8"),
        batch_id="batch-1",
    )

    assert received == event


def test_batch_protocol_recovers_native_windows_tool_output(monkeypatch) -> None:
    monkeypatch.setattr("locale.getencoding", lambda: "cp936")
    native_line = "正在创建库 Build library / café\n"
    received = parse_batch_event(
        native_line.encode("cp936").decode("utf-8", errors="surrogateescape"),
        batch_id="batch-1",
    )
    assert received.payload["message"] == native_line.rstrip("\n")


def test_batch_logs_timestamp_every_line_and_the_terminal_error(tmp_path: Path) -> None:
    stamp = "2026-09-30T02:03:04.567Z"
    message = "项目 1 Recognition / café / 日本語 ✅\n项目 2 纠错翻译 Translation"
    error = "RuntimeError: 批次失败 Batch failed"
    events = []

    def process_factory(command, **_kwargs):
        batch_id = command[-1]
        events.extend([
            BatchWorkerEvent(type="log", batch_id=batch_id, timestamp=stamp, payload={"message": message}),
            BatchWorkerEvent(type="failed", batch_id=batch_id, timestamp=stamp, payload={"message": error}),
        ])
        return FakeProcess("".join(encode_batch_event(event) for event in events), return_code=1)

    manager = BatchManager(
        python_executable="python.exe", worker_env={}, process_factory=process_factory,
        history_path=tmp_path / "batches.json", output_root=tmp_path / "tasks",
    )
    started = manager.start(BatchRequest.model_validate({"items": [{"input": "a.wav"}]}))
    deadline = time.monotonic() + 2
    while manager.snapshot().state == "running" and time.monotonic() < deadline:
        time.sleep(0.01)

    assert manager.snapshot().state == "failed"
    assert manager.snapshot().error == error
    assert Path(started.log_path).read_text("utf-8") == (
        format_log_message(message, stamp) + "\n" + format_log_message(error, stamp) + "\n"
    )
    assert events[0].payload["message"] == message


def test_batch_coalesces_progress_writes_but_not_results(tmp_path, monkeypatch):
    clock = [100.0]
    monkeypatch.setattr("desktop.backend.batches.manager.monotonic", lambda: clock[0])
    process = FakeProcess("")
    manager = BatchManager(python_executable="python.exe", worker_env={},
        history_path=tmp_path / "batches.json", output_root=tmp_path / "tasks")
    monkeypatch.setattr(manager, "_spawn", lambda *_: process)
    monkeypatch.setattr(manager, "_start_reader", lambda *_: None)
    save = manager._persist_history
    writes = []
    def persist(**kwargs):
        writes.append(manager._snapshot.state)
        return save(**kwargs)
    monkeypatch.setattr(manager, "_persist_history", persist)
    started = manager.start(BatchRequest(items=[{"input": "a.wav"}, {"input": "b.wav"}]))
    first, second = (row.model_dump() for row in started.items)
    output = str(tmp_path / "a-raw.srt")

    def saved():
        return json.loads(manager.history_path.read_text(encoding="utf-8"))[-1]

    def packet(kind, rows):
        return encode_batch_event(BatchWorkerEvent(type=kind, batch_id=started.batch_id, payload={"items": rows}))

    def events():
        for line in range(100):
            yield encode_batch_event(BatchWorkerEvent.log(started.batch_id, f"worker message {line:03d}"))
        assert len(writes) == 1
        assert len(Path(started.log_path).read_text(encoding="utf-8").splitlines()) == 100
        yield packet("snapshot", [{**first, "state": "running", "stage": "download"}, second])
        assert manager.snapshot().items[0].stage == "download"
        assert saved()["items"][0]["state"] == "queued"
        clock[0] += manager.PROGRESS_SAVE_INTERVAL
        yield packet("snapshot", [{**first, "state": "running", "stage": "asr"}, second])
        assert len(writes) == 2 and saved()["items"][0]["stage"] == "asr"
        done = {**first, "state": "done", "outputs": {"rawSrt": output}, "correction_skipped": True}
        failed = {**second, "state": "failed", "error": "source unavailable"}
        yield packet("snapshot", [done, failed])
        assert len(writes) == 3  # Even inside the throttle window.
        assert saved()["items"][0]["outputs"]["rawSrt"] == output
        assert saved()["items"][0]["correction_skipped"]
        assert saved()["items"][1]["error"] == "source unavailable"
        restored = BatchManager(python_executable="python.exe", worker_env={},
            history_path=manager.history_path, output_root=manager.output_root)
        assert restored.snapshot().state == "interrupted"
        assert restored.snapshot().items[0].outputs == {"rawSrt": output}
        for _ in range(20):
            yield packet("snapshot", [done, failed])
        assert len(writes) == 3
        yield packet("completed", [done, failed])
        assert saved()["state"] == "completed"

    process.stdout = events()
    assert manager._consume_worker(started.batch_id, process)
    assert writes == ["running", "running", "running", "completed", "completed"]


def test_batch_retries_a_locked_history_on_the_next_event_after_cooldown(tmp_path, monkeypatch):
    import os

    clock = [100.0]
    monkeypatch.setattr("desktop.backend.batches.manager.monotonic", lambda: clock[0])
    process = FakeProcess("")
    manager = BatchManager(python_executable="python.exe", worker_env={},
        history_path=tmp_path / "batches.json", output_root=tmp_path / "tasks")
    monkeypatch.setattr(manager, "_spawn", lambda *_: process)
    monkeypatch.setattr(manager, "_start_reader", lambda *_: None)
    started = manager.start(BatchRequest(items=[{"input": "a.wav"}]))
    replace = os.replace
    blocked = [True]
    def replace_once(source, target):
        if target == manager.history_path and blocked[0]:
            blocked[0] = False
            raise PermissionError("history file temporarily locked")
        return replace(source, target)
    monkeypatch.setattr("desktop.backend.batches.manager.os.replace", replace_once)
    row = {**started.items[0].model_dump(), "state": "failed", "error": "test failure"}

    def events():
        yield encode_batch_event(BatchWorkerEvent(type="snapshot", batch_id=started.batch_id, payload={"items": [row]}))
        assert json.loads(manager.history_path.read_text("utf-8"))[-1]["items"][0]["state"] == "queued"
        clock[0] += manager.PROGRESS_SAVE_INTERVAL
        yield encode_batch_event(BatchWorkerEvent.log(started.batch_id, "worker still running"))
        assert json.loads(manager.history_path.read_text("utf-8"))[-1]["items"][0]["error"] == "test failure"

    process.stdout = events()
    assert manager._consume_worker(started.batch_id, process)


def test_batch_manager_persists_core_worker_progress_and_owned_outputs(
    tmp_path: Path,
) -> None:
    source = tmp_path / "video.mp4"
    source.write_bytes(b"media")
    published = tmp_path / "video-raw.srt"
    published.write_text("subtitle", encoding="utf-8")
    commands: list[list[str]] = []

    def process_factory(command, **_kwargs):
        commands.append(command)
        batch_id = command[-1]
        row = {
            "index": 0,
            "input": str(source),
            "label": source.name,
            "state": "done",
            "stage": "",
            "error": "",
            "outputs": {"rawSrt": str(published)},
        }
        output = "".join(
            [
                encode_batch_event(BatchWorkerEvent(type="started", batch_id=batch_id)),
                encode_batch_event(
                    BatchWorkerEvent(
                        type="snapshot", batch_id=batch_id, payload={"items": [row]}
                    )
                ),
                encode_batch_event(
                    BatchWorkerEvent(
                        type="completed", batch_id=batch_id, payload={"items": [row]}
                    )
                ),
            ]
        )
        return FakeProcess(output)

    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        process_factory=process_factory,
        history_path=tmp_path / "user-data" / "batches.json",
        output_root=tmp_path / "tasks" / "batches",
    )
    started = manager.start(
        BatchRequest.model_validate({"items": [{"input": str(source)}]})
    )

    deadline = time.time() + 2
    current = manager.snapshot()
    while current is not None and current.state == "running" and time.time() < deadline:
        time.sleep(0.01)
        current = manager.snapshot()

    assert current is not None
    assert current.state == "completed"
    assert current.items[0].outputs == {"rawSrt": str(published)}
    completed_log = Path(started.log_path).read_text(encoding="utf-8")
    assert completed_log.count("Saved item 1:") == 1
    assert str(published) in completed_log and f"Shared batch log: {started.log_path}" in completed_log
    assert Path(started.request.items[0].output or "").is_relative_to(
        tmp_path / "tasks" / "batches"
    )
    assert commands[0][2:4] == ["desktop.backend.worker.batch_main", "--batch-id"]
    assert (tmp_path / "user-data" / "batches.json").is_file()

    opened: list[Path] = []
    assert manager.open_owned_output(
        current.batch_id, str(published), opened.append
    ) == published.resolve()
    assert opened == [published.resolve()]
    with pytest.raises(ValueError):
        manager.open_owned_output(current.batch_id, str(source), opened.append)
    with pytest.raises(ValueError, match="已经全部完成"):
        manager.resume(current.batch_id)


def test_a_persisted_running_batch_returns_as_interrupted(tmp_path: Path) -> None:
    source = tmp_path / "a.wav"
    request = BatchRequest.model_validate({"items": [{"input": str(source)}]})
    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        process_factory=lambda *_args, **_kwargs: FakeProcess(""),
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "tasks",
    )
    started = manager.start(request)
    # Simulate a process that disappeared before a terminal protocol event.
    deadline = time.time() + 2
    while manager.snapshot() and manager.snapshot().state == "running" and time.time() < deadline:
        time.sleep(0.01)

    body = started.model_copy(update={"state": "running"})
    (tmp_path / "batches.json").write_text(
        f"[{body.model_dump_json()}]", encoding="utf-8"
    )
    reopened = BatchManager(
        python_executable="python.exe",
        worker_env={},
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "tasks",
    )

    assert reopened.snapshot() is not None
    assert reopened.snapshot().state == "interrupted"


def test_batch_output_root_can_move_only_while_idle(tmp_path: Path) -> None:
    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "old",
    )

    manager.set_output_root(tmp_path / "new")

    assert manager.output_root == (tmp_path / "new").resolve()


def test_batch_manifest_round_trip_is_core_compatible(
    monkeypatch, tmp_path: Path
) -> None:
    monkeypatch.setitem(sys.modules, "finesub.pipeline", None)
    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "tasks",
    )
    request = BatchRequest.model_validate(
        {
            "items": [
                {
                    "input": str(tmp_path / "视频.mp4"),
                    "output": str(tmp_path / "old.srt"),
                    "model_name": "large-v3",
                    "llm_source": "auto",
                    "gap_sec": 0.5,
                    "device": "cuda",
                    "gpu_index": 1,
                    "gpu_name": "Test GPU",
                    "cleanup_intermediate": True,
                    "group": "anime",
                    "priority": 7,
                }
            ],
            "workers": {"download": 3, "asr": 2, "llm": 4},
            "asr_queue_size": 6,
            "retry_failed": 2,
        }
    )
    destination = tmp_path / "batch.jsonl"

    exported = manager.export_manifest(destination, request)
    core_rows = [
        json.loads(line)
        for line in destination.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    imported, ignored = manager.import_manifest(destination)

    assert exported == {"path": str(destination.resolve()), "count": 1}
    assert core_rows[0]["source"].endswith("视频.mp4")
    assert core_rows[0]["model"] == "large-v3"
    assert core_rows[0]["gap"] == 0.5
    assert "input" not in core_rows[0]
    assert "output" not in core_rows[0]
    assert "llm_source" not in core_rows[0]
    assert core_rows[0]["_desktop"]["llm_source"] == "auto"
    assert imported.items[0].input == request.items[0].input
    assert imported.items[0].llm_source == "auto"
    assert imported.items[0].gpu_index == 1
    assert imported.items[0].gpu_name == "Test GPU"
    assert imported.items[0].cleanup_intermediate is True
    assert imported.workers == request.workers
    assert imported.asr_queue_size == 6
    assert imported.retry_failed == 2
    assert ignored == []


def test_batch_manifest_drops_core_owned_paths_and_view_fields(tmp_path: Path) -> None:
    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "tasks",
    )
    manifest = tmp_path / "queue.jsonl"
    manifest.write_text(
        '{"source":"clip.mp4","output":"D:/escape.srt","task_id":"old",'
        '"task_artifact_dir":"D:/escape","knowledge_root":"D:/knowledge",'
        '"test_profile":"tiny","_state":"done",'
        '"gemini_transcribe_paid":true,"_desktop":{"moss_pro_paid":true,"batch":{"items":[],"retry_failed":3}}}\n',
        encoding="utf-8",
    )

    imported, ignored = manager.import_manifest(manifest)

    assert imported.items[0].input == "clip.mp4"
    assert imported.items[0].output is None
    assert not imported.items[0].gemini_transcribe_paid and not imported.items[0].moss_pro_paid
    assert imported.retry_failed == 3
    assert ignored == [
        "knowledge_root",
        "output",
        "task_artifact_dir",
        "task_id",
        "test_profile",
    ]


def test_batch_manifest_reports_the_invalid_line(tmp_path: Path) -> None:
    manager = BatchManager(
        python_executable="python.exe",
        worker_env={},
        history_path=tmp_path / "batches.json",
        output_root=tmp_path / "tasks",
    )
    manifest = tmp_path / "bad.jsonl"
    manifest.write_text('{"source":"a.mp4"}\n{"unknown":true}\n', encoding="utf-8")

    with pytest.raises(ValueError, match="第 2 行"):
        manager.import_manifest(manifest)

def test_resuming_preserves_valid_artifact_but_not_empty_or_missing_files(tmp_path, monkeypatch):
    manager = BatchManager(python_executable="unused", worker_env={}, history_path=tmp_path/"history.json", output_root=tmp_path)
    monkeypatch.setattr(manager, "_spawn", lambda *_: FakeProcess(""))
    monkeypatch.setattr(manager, "_start_reader", lambda *_: None)
    snapshot = manager.start(BatchRequest(items=[{"input": f"{n}.wav"} for n in range(3)]))
    manager._snapshot.state = "interrupted"
    manager._process = None
    root = tmp_path / snapshot.batch_id
    root.mkdir(exist_ok=True)
    (root / "0.srt").write_text("ready")
    (root / "1.srt").touch()
    (root / "published.json").write_text(json.dumps({str(i): {"rawSrt": str(root/f"{i}.srt")} for i in range(3)}))
    assert [r.input for r in manager.pending_request(snapshot.batch_id).items] == ["1.wav", "2.wav"]
    result = manager.resume(snapshot.batch_id)
    assert [r.state for r in result.items] == ["done", "queued", "queued"]
    assert result.items[0].outputs == {"rawSrt":str(root/"0.srt")}
