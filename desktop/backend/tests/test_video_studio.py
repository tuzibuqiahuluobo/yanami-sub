import json
import threading
from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace

import pytest

from desktop.backend.launcher.video_studio import (
    Export,
    VideoStudio,
    encoding,
    filters,
    find_sources,
    read_draft,
    local,
    VIDEO,
)


def test_studio_validation_and_timing(tmp_path):
    with pytest.raises(ValueError):
        Export(video="x", encoder="arbitrary")
    with pytest.raises(ValueError):
        local("https://example.invalid/x.mp4", VIDEO)
    with pytest.raises(ValueError):
        encoding(Export(video="x", target=1), 3600, True)
    video = tmp_path / "test.mp4"
    video.write_bytes(b"not a real video")
    for ext in (".srt", ".ass"):
        video.with_suffix(ext).write_text("test")
    assert len(find_sources(str(video), "")["subs"]) == 2
    with pytest.raises(ValueError):
        filters(Export(video="x", subtitle="", burn=True), tmp_path, 0)


@pytest.mark.skipif(
    not shutil.which("ffmpeg") or not shutil.which("ffprobe"),
    reason="FFmpeg integration",
)
def test_export_real_video_and_package(tmp_path):
    folder = Path(shutil.which("ffmpeg")).parent
    studio = VideoStudio(SimpleNamespace(tool_directory=lambda *_, tools=folder: tools))
    video = tmp_path / "字幕 [A]'s test.mp4"
    subprocess.run(
        [
            str(shutil.which("ffmpeg")),
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=size=320x240:duration=10",
            "-f",
            "lavfi",
            "-i",
            "sine=duration=10",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            str(video),
        ],
        check=True,
    )
    sub = video.with_suffix(".srt")
    sub.write_text("1\n00:00:03,000 --> 00:00:06,000\nHello 字幕\n", encoding="utf-8")
    second = tmp_path / "other.srt"
    second.write_text("1\n00:00:03,000 --> 00:00:06,000\nTest\n", encoding="utf-8")
    spec = Export(
        second=str(second),
        volume=80,
        video=str(video),
        subtitle=str(sub),
        burn=True,
        start=2,
        capture=True,
        title="テスト",
    )
    assert studio.inspect(video)["audio"] == 1
    preview = studio.export("preview", spec)
    assert abs(studio.inspect(preview)["duration"] - 8) < 0.2
    result = studio.export("encode", spec)
    assert result != video and studio.inspect(result)["height"] == 240
    package = studio.export("package", spec)
    assert (package / "cover.jpg").stat().st_size > 0
    assert (package / "video.mp4").read_bytes() == video.read_bytes()
    assert (package / "captions.srt").read_bytes() == sub.read_bytes()
    assert (package / "second.srt").read_bytes() == second.read_bytes()
    assert (
        json.loads((package / "submission.json").read_text(encoding="utf-8"))["title"]
        == "テスト"
    )
    studio.state = {"status": "running", "id": "test"}
    studio._execute("prepare", spec.model_copy(update={"rights": "original"}))
    status = studio.snapshot()
    assert status["status"] == "done", status
    folder = Path(status["path"])
    assert studio.inspect(folder / status["video"])["height"] == 240
    draft = read_draft(str(folder / "submission.json"))
    assert draft["title"] == "テスト" and "rights" not in draft and "video" not in draft
    assert not studio.review("test")["reviewed"]
    assert studio.review("test", confirm=True)["reviewed"]
    (folder / "submission.txt").write_text("changed")
    with pytest.raises(ValueError, match="changed"):
        studio.review("test")
    studio.state = {"status": "running", "id": "cancel"}
    studio.cancel()
    with pytest.raises(ValueError, match="cancelled"):
        studio.export("encode", spec)
    assert not list(tmp_path.glob(".yanami-*"))


def test_queue_rejects_duplicate_start_and_stale_cancel(monkeypatch):
    studio = VideoStudio(None)
    ended = threading.Event()

    def wait_for_cancel(action, spec):
        studio.stop.wait(5)
        ended.set()
        raise ValueError("cancelled")

    monkeypatch.setattr(studio, "export", wait_for_cancel)
    job = studio.start("encode", {"video": "sample.mp4"})
    try:
        with pytest.raises(ValueError, match="busy"):
            studio.start("preview", {"video": "sample.mp4"})
        studio.cancel("old-job")
        assert not studio.stop.is_set()
    finally:
        studio.cancel(job["id"])
    assert ended.wait(2)


def test_local_only_review_is_per_package(tmp_path, monkeypatch):
    studio = VideoStudio(None)
    access = studio.publishing_access()
    assert not access["canUpload"] and not access["canSubmit"]
    assert access["account"] == "not_checked"
    (tmp_path / "video.mp4").write_bytes(b"sample")
    monkeypatch.setattr(studio, "export", lambda action, spec: tmp_path)
    for key in ("first", "second", "repost"):
        studio.state = {"status": "running", "id": key}
        studio._execute(
            "package",
            Export(
                video="sample.mp4",
                title="sample",
                rights="repost" if key == "repost" else "original",
            ),
        )
    assert studio.review("first", confirm=True)["reviewed"]
    assert not studio.review("second")["reviewed"]
    with pytest.raises(ValueError, match="metadata"):
        studio.review("repost", confirm=True)
    with pytest.raises(ValueError, match="changed"):
        studio.review("unknown", confirm=True)


def test_preflight_blocks_missing_space_and_bad_options(tmp_path, monkeypatch):
    studio = VideoStudio(None)
    monkeypatch.setattr(shutil, "disk_usage", lambda path: SimpleNamespace(free=1024))
    with pytest.raises(ValueError, match="space"):
        studio.check(tmp_path, 2048)
    for bad in [{"target": -10}, {"quality": 999}, {"fps": 1234}, {"extra": "invalid"}]:
        with pytest.raises(ValueError, match="settings"):
            studio.start("encode", {"video": "sample.mp4", **bad})
    assert studio.snapshot()["status"] == "idle"
