from types import SimpleNamespace

import pytest

from desktop.backend.common import preflight
from desktop.backend.common.models import TaskRequest
from desktop.backend.common.side_import import prepare
from desktop.backend.resources.gpus import parse_nvidia_smi


@pytest.mark.parametrize(("ext", "sample"), [
    ("srt", "1\n00:00:01,000 --> 00:00:02,000\nHello\n"),
    ("vtt", "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n"),
    ("ssa", "[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello\n"),
    ("ass", "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello\n"),
])
def test_combined_import(tmp_path, ext, sample):
    from finesub.llm.side_tracks.tracks import load
    file = tmp_path / ("sample." + ext)
    file.write_text(sample, encoding="utf-8")
    chat = tmp_path / "chat.xml"
    chat.write_text('<i><d p="3.5,1,25,16777215,0,0,abc,1">欢迎</d></i>', encoding="utf-8")
    result = prepare(tmp_path / "out", dict(media=str(file), chat=str(chat), media_offset="1.25", chat_offset="-1"))
    assert result["heard"]
    assert [t["start"] for t in result["tracks"]] == [2.25, 2.5]
    assert load(result["path"]).tracks[0].items[0].text == "Hello"
    assert file.read_text(encoding="utf-8") == sample


def test_reject_invalid_import_without_partial_json(tmp_path):
    media = tmp_path / "one.srt"
    media.write_text("1\n00:00:01,000 --> 00:00:02,000\nHello\n", encoding="utf-8")
    chat = tmp_path / "malformed.json"
    chat.write_text("{}", encoding="utf-8")
    for payload in [{}, {"media": str(media), "chat": str(chat)}, {"media": str(media), "media_offset": "nan"}]:
        with pytest.raises(ValueError):
            prepare(tmp_path / "out", payload)
    assert not list((tmp_path / "out").rglob("*.json"))


def test_combined_volume_check_before_writes(tmp_path, monkeypatch):
    monkeypatch.setattr(preflight.shutil, "disk_usage", lambda _: SimpleNamespace(free=10 * preflight.MIB))
    rows = preflight.volumes([(tmp_path/"cache", "cache", 6), (tmp_path/"install", "runtime", 8)])
    assert len(rows) == 1
    with pytest.raises(ValueError, match="14 MiB"):
        preflight.enforce(rows)
    assert not (tmp_path/"cache").exists()


def test_duration_and_unknown_url(tmp_path, monkeypatch):
    source = tmp_path / "a.mp4"
    source.touch()
    (tmp_path / "ffprobe.exe").touch()
    monkeypatch.setattr(preflight, "_duration", lambda *_: 601)
    monkeypatch.setattr(preflight, "model_writes", lambda *_: [])
    resources = SimpleNamespace(runtime=SimpleNamespace(paths=SimpleNamespace(tasks=tmp_path)),
                                tool_directory=lambda *_: tmp_path)
    plan = preflight.task_plan(resources, [TaskRequest(input=str(source), stage="final-srt"),
        TaskRequest(input="https://example.org/x", stage="final-srt")])
    assert plan["calls"] == 3 and plan["unknown"] == 1
    assert len(plan["disks"]) == 1


def test_old_and_new_driver_output():
    devices = parse_nvidia_smi("0, A, 8192, 579.15\n1, B, 1024")
    assert [d.driver for d in devices] == ["579.15", ""]


def test_youtube_replay(tmp_path):
    import json
    chat = tmp_path / "chat.live_chat.json"
    msg = {"message": {"runs": [{"text": "A viewer comment"}]}}
    item = {"liveChatTextMessageRenderer": msg}
    replay = {"videoOffsetTimeMsec": "1250", "actions": [{"addChatItemAction": {"item": item}}]}
    chat.write_text(json.dumps({"replayChatItemAction": replay}), encoding="utf-8")
    result = prepare(tmp_path / "out", {"chat": str(chat)})
    assert result["tracks"][0]["start"] == 1.25 and not result["heard"]

