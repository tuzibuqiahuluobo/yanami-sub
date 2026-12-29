import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from desktop.backend.jobs.history import read_history_file
from desktop.backend.launcher.mcp_server import Server
from desktop.backend.worker.recovery import install


def test_old_partial_records(tmp_path):
    path = tmp_path / "tasks.json"
    path.write_text(json.dumps({"schemaVersion": 1, "tasks": [
        {"task_id": str(i), "state": "completed", "request": {"input": "a.mp4", "stage": stage, "resume": False},
         "outputs": {"rawSrt": "a-raw.srt"}} for i, stage in enumerate(["raw-srt", "translated-srt", "final-srt"])
    ]}))
    raw, translated, final = read_history_file(path, tmp_path)
    assert raw.state == "completed"
    for item in (translated, final):
        assert item.state == "interrupted" and item.error and item.request.resume


def test_quota_and_merge(monkeypatch, tmp_path):
    from finesub.llm.agent import local_agent as agent
    from finesub.llm import output_protocol as protocol
    from finesub.llm.prompt_constants import Thresholds
    monkeypatch.setattr(agent, "_nonzero_exit_error", agent._nonzero_exit_error)
    monkeypatch.setattr(protocol, "_long_merge_errors", protocol._long_merge_errors)
    install()
    install()
    cap = SimpleNamespace(raw_events_path=tmp_path / "raw", stderr_path=tmp_path / "stderr", episode_id="1")
    for kind, expected in [("item.completed", "transient"), ("error", "quota")]:
        cap.raw_events_path.write_text(json.dumps({"type": kind, "message": "You’ve hit your usage limit."}))
        assert agent._nonzero_exit_error(cap, 1).route_failure_kind == expected
    check = protocol._long_merge_errors
    limits = Thresholds.at(.8)
    assert not check(["1", "2"], 0, 6, "你好", limits)
    assert check(["1", "2"], 0, 6.1, "你好", limits)
    assert check(["1", "2"], 0, 6, "长" * 40, limits)


def test_mcp_scope_and_session(tmp_path):
    bridge = Mock()
    server = Server(tmp_path, False, lambda: bridge)
    (tmp_path / "video.mp4").touch()
    for args in ({"path": "../video.mp4"}, {"path": "video.mp4", "translate": True},
                 {"path": "video.mp4", "output": "outside"}, {"path": "https://localhost/a.mp4"}):
        with pytest.raises(ValueError):
            server.call("start_task", args)
    bridge.start_task.assert_not_called()
    data = {"task_id": "test", "state": "running", "outputs": {}, "events": ["private"]}
    bridge.start_task.return_value = {"ok": True, "data": data}
    assert "events" not in server.call("start_task", {"path": "video.mp4"})
    assert bridge.start_task.call_args.args[0]["stage"] == "raw-srt"
    with pytest.raises(ValueError):
        server.call("cancel_task", {"task_id": "other"})
