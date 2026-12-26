"""Offline video exports. Only fixed local FFmpeg operations, never a shell."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

VIDEO = {
    ".mp4",
    ".mov",
    ".mkv",
    ".webm",
    ".flv",
    ".avi",
    ".m4v",
    ".ts",
    ".m2ts",
    ".wmv",
}
ENCODERS = ("libx264", "libx265", "h264_nvenc", "h264_qsv", "h264_amf")
SAFE_INPUT = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,matroska,webm,avi,flv,mpegts,asf,mpeg,mpegvideo,image2,jpeg_pipe,png_pipe",
]
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Export(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=4096, allow_inf_nan=False)
    video: str
    subtitle: str = ""
    second: str = ""
    secondSize: int = Field(default=18, ge=8, le=72)
    secondPosition: Literal[2, 5, 8] = 8
    directory: str = ""
    encoder: Literal["libx264", "libx265", "h264_nvenc", "h264_qsv", "h264_amf"] = (
        "libx264"
    )
    container: Literal["mp4", "mkv"] = "mp4"
    quality: int = Field(default=21, ge=12, le=40)
    target: int = Field(default=0, ge=0, le=102400)
    speed: Literal["fast", "medium", "slow"] = "fast"
    height: Literal[0, 720, 1080, 1440, 2160] = 0
    fps: Literal[0, 24, 25, 30, 50, 60] = 0
    audio: int = Field(default=0, ge=0, le=99)
    volume: int = Field(default=100, ge=0, le=300)
    kbps: Literal[96, 128, 192, 256, 320] = 192
    burn: bool = False
    font: Literal["Microsoft YaHei", "Arial", "Yu Gothic", "SimHei"] = "Microsoft YaHei"
    size: int = Field(default=20, ge=8, le=72)
    outline: int = Field(default=2, ge=0, le=8)
    position: Literal[2, 5, 8] = 2
    margin: int = Field(default=16, ge=0, le=120)
    start: float = Field(default=0, ge=0, le=86400)
    title: str = Field(default="", max_length=200)
    source: str = ""
    author: str = ""
    category: str = ""
    tags: str = ""
    description: str = ""
    cover: str = ""
    capture: bool = False
    rights: Literal["", "original", "repost"] = ""


DRAFT_FIELDS = (
    "title",
    "author",
    "source",
    "category",
    "tags",
    "description",
    "rights",
)


def read_draft(raw):
    path = local(raw, {".json"})
    if path.stat().st_size > 256 * 1024:
        raise ValueError("metadata")
    try:
        fields = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(fields, dict) or "title" not in fields:
            raise ValueError
        # Only text: never restore paths, copyright decisions, permissions or confirmation.
        allowed = set(DRAFT_FIELDS) - {"rights"}
        return Export(
            video="", **{k: fields[k] for k in allowed if k in fields}
        ).model_dump(include=allowed)
    except (ValueError, RecursionError) as exc:
        raise ValueError("metadata") from exc


def local(raw, extensions=None):
    path = Path(raw)
    if not path.is_absolute() or raw.startswith(("\\\\", "//")) or path.is_symlink():
        raise ValueError("file")
    path = path.resolve()
    if extensions and (
        path.suffix.lower() not in extensions
        or not path.is_file()
        or not path.stat().st_size
    ):
        raise ValueError("file")
    if not extensions and not path.is_dir():
        raise ValueError("folder")
    return path


def find_sources(video, subtitle):
    """URL downloads live beside their pipeline SRT; never guess between candidates."""
    if not video and subtitle:
        folder = local(subtitle, {".srt", ".ass"}).parent
        videos = [
            str(p)
            for p in folder.iterdir()
            if p.suffix.lower() in VIDEO
            and p.is_file()
            and not p.is_symlink()
            and not p.name.startswith("Yanami-")
        ]
        return {"videos": videos[:50]}
    source = local(video, VIDEO)
    return {
        "subs": [
            str(p)
            for p in source.parent.iterdir()
            if p.stem.casefold() == source.stem.casefold()
            and p.suffix.lower() in {".srt", ".ass"}
            and p.is_file()
            and not p.is_symlink()
        ]
    }


def encoding(spec, duration, has_audio):
    args = ["-c:v", spec.encoder, "-pix_fmt", "yuv420p"]
    if spec.encoder.startswith("lib"):
        args += ["-preset", spec.speed]
    if spec.target:
        rate = int(spec.target * 8192 * 0.97 / duration) - (
            spec.kbps if has_audio else 0
        )
        if not 100 <= rate <= 500000:
            raise ValueError("bitrate")
        args += ["-b:v", f"{rate}k"]
    elif spec.encoder.startswith("lib"):
        args += ["-crf", str(spec.quality)]
    elif spec.encoder == "h264_nvenc":
        args += ["-rc", "vbr", "-cq", str(spec.quality), "-b:v", "0"]
    elif spec.encoder == "h264_qsv":
        args += ["-global_quality", str(spec.quality)]
    else:
        args += ["-rc", "cqp", "-qp_i", str(spec.quality), "-qp_p", str(spec.quality)]
    return args + ["-c:a", "aac", "-b:a", f"{spec.kbps}k"]


def filters(spec, work, offset):
    chain = [f"scale=-2:'trunc(min(ih,{spec.height or 65536})/2)*2'"]
    if spec.fps:
        chain.append(f"fps={spec.fps}")
    if spec.burn:
        sub = local(spec.subtitle, {".srt", ".ass"})
        if sub.stat().st_size > 32 * 1024**2:
            raise ValueError("subtitle")
        name = "captions" + sub.suffix.lower()
        shutil.copyfile(sub, work / name)
        style = (
            f"FontName={spec.font},FontSize={spec.size},Outline={spec.outline},"
            f"Alignment={spec.position},MarginV={spec.margin}"
        )
        render = "subtitles=" + name
        if name.endswith(".srt"):
            render += ":force_style='" + style + "'"
        chain.extend([f"setpts=PTS+{offset}/TB", render])
        if spec.second:
            other = local(spec.second, {".srt", ".ass"})
            if other == sub or not 0 < other.stat().st_size <= 32 * 1024**2:
                raise ValueError("subtitle")
            name = "second" + other.suffix.lower()
            shutil.copyfile(other, work / name)
            extra = "subtitles=" + name
            if name.endswith(".srt"):
                extra += f":force_style='FontName={spec.font},FontSize={spec.secondSize},Outline={spec.outline},Alignment={spec.secondPosition},MarginV={spec.margin}'"
            chain.append(extra)
        chain.append(f"setpts=PTS-{offset}/TB")
    return ",".join(chain)


def package_snapshot(folder: Path):
    """Bind a local review to the generated files, not paths supplied by the UI."""
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("changed")
    stamps = {}
    for path in folder.iterdir():
        if path.is_symlink() or not path.is_file():
            raise ValueError("changed")
        stat = path.stat()
        stamps[path.name] = (stat.st_ino, stat.st_size, stat.st_mtime_ns)
    return stamps


class VideoStudio:
    def __init__(self, resources):
        self.creator = None
        if not getattr(__import__("sys"), "frozen", False):
            from .biliup import Biliup
            self.creator = Biliup(self)
        self.resources = resources
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.state = {"status": "idle"}
        self.process = None
        self.outputs = {}
        self.premiere_exports = {}
        self.pr_state = {}
        self.premiere_lock = threading.Lock()
        self.reviews = {}

    @staticmethod
    def publishing_access():
        # No registered application or approved authorization service in this build.
        # A browser session, settings or a renderer flag cannot grant ARC_BASE.
        return {
            "scope": "ARC_BASE",
            "application": "unconfigured",
            "account": "not_checked",
            "canUpload": False,
            "canSubmit": False,
        }

    def review(self, identifier, *, confirm=False):
        with self.lock:
            if not isinstance(identifier, str) or identifier not in self.reviews:
                raise ValueError("changed")
            folder = self.outputs[identifier]
            entry = self.reviews[identifier]
            try:
                if package_snapshot(folder) != entry["files"]:
                    raise ValueError("changed")
            except (OSError, ValueError) as exc:
                self.reviews.pop(identifier, None)
                raise ValueError("changed") from exc
            if confirm:
                if not entry["valid"]:
                    raise ValueError("metadata")
                entry["reviewed"] = True
            return {
                "reviewed": entry["reviewed"],
                "valid": entry["valid"],
                "video": entry["video"],
            }

    def reviewed_package(self, identifier):
        if not self.review(identifier)["reviewed"]:
            raise ValueError("review")
        with self.lock:
            entry = self.reviews.get(identifier)
            if not entry:
                raise ValueError("changed")
            return self.outputs[identifier] / entry["video"], entry["fields"]

    def tools(self):
        folder = self.resources.tool_directory("ffmpeg", "ffmpeg.exe")
        ext = ".exe" if os.name == "nt" else ""
        if not folder or not all(
            (Path(folder) / (name + ext)).is_file() for name in ("ffmpeg", "ffprobe")
        ):
            raise ValueError("tools")
        return [str(Path(folder) / (name + ext)) for name in ("ffmpeg", "ffprobe")]

    def inspect(self, path):
        _, probe = self.tools()
        try:
            data = json.loads(
                subprocess.check_output(
                    [
                        probe,
                        "-v",
                        "error",
                        *SAFE_INPUT,
                        "-show_entries",
                        "stream=codec_type,width,height:stream_disposition=attached_pic:format=duration",
                        "-of",
                        "json",
                        str(path),
                    ],
                    stderr=subprocess.DEVNULL,
                    timeout=25,
                    creationflags=FLAGS,
                )
            )
            duration = float(data["format"]["duration"])
            video = next(
                s
                for s in data["streams"]
                if s["codec_type"] == "video"
                and not s.get("disposition", {}).get("attached_pic")
            )
            if not 0 < duration < 10**7:
                raise ValueError
            return dict(
                duration=duration,
                width=video["width"],
                height=video["height"],
                audio=sum(s["codec_type"] == "audio" for s in data["streams"]),
                bytes=path.stat().st_size,
            )
        except (KeyError, ValueError, StopIteration, subprocess.SubprocessError) as exc:
            raise ValueError("invalid") from exc

    def capabilities(self):
        ffmpeg, _ = self.tools()
        result = []
        for encoder in ENCODERS:
            try:
                subprocess.run(
                    [
                        ffmpeg,
                        "-nostdin",
                        "-v",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        "color=size=320x240",
                        "-frames:v",
                        "1",
                        "-c:v",
                        encoder,
                        "-f",
                        "null",
                        "-",
                    ],
                    check=True,
                    timeout=8,
                    stderr=subprocess.DEVNULL,
                    creationflags=FLAGS,
                )
                result.append(encoder)
            except subprocess.SubprocessError:
                continue
        return {"encoders": result}

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def cancel(self, identifier=None):
        with self.lock:
            if identifier is not None and identifier != self.state.get("id"):
                return
            self.stop.set()
            if self.process and self.process.poll() is None:
                self.process.kill()

    def start(self, action, payload):
        if action not in ("encode", "preview", "package", "prepare", "premiere"):
            raise ValueError("invalid")
        try:
            spec = payload if action == "premiere" else Export.model_validate(payload)
            if action == "prepare" and spec.burn:
                sub = local(spec.subtitle, {".srt", ".ass"})
                if (
                    not sub.stat().st_size
                    or sub.stat().st_size > 32 * 1024**2
                    or not sub.read_bytes().strip()
                ):
                    raise ValueError("subtitle")
        except ValueError as exc:
            raise ValueError("settings") from exc
        with self.lock:
            if self.state["status"] == "running":
                raise ValueError("busy")
            self.stop.clear()
            self.state = {"status": "running", "progress": 0, "id": uuid4().hex, "action": action}
            threading.Thread(
                target=self._execute, args=(action, spec), daemon=True
            ).start()
            return dict(self.state)

    def _execute(self, action, spec):
        review = None
        try:
            if action == "premiere":
                from .premiere import export, snapshot
                path = export(self, spec)
            elif action == "prepare":
                # Keep the intermediate encode private. Only publish the completed folder.
                source = local(spec.video, VIDEO)
                folder = local(spec.directory) if spec.directory else source.parent
                self.check(
                    folder,
                    2
                    * (spec.target * 1024**2 if spec.target else source.stat().st_size),
                )
                with tempfile.TemporaryDirectory(
                    dir=folder, prefix=".yanami-stage-"
                ) as temp:
                    encoded = self.export(
                        "encode", spec.model_copy(update={"directory": temp})
                    )
                    self.check(folder, encoded.stat().st_size)
                    with self.lock:
                        self.state.update(step="package", progress=0)
                    path = self.export(
                        "package",
                        spec.model_copy(
                            update={"video": str(encoded), "directory": str(folder)}
                        ),
                    )
            else:
                path = self.export(action, spec)
            result = dict(status="done", progress=100, path=str(path))
            if action == "premiere":
                fingerprint = snapshot(path)
                result.update(hasSrt=(path/"captions.srt").is_file(),hasXml=(path/"overlay.xml").is_file())
            if action in ("prepare", "package"):
                files = package_snapshot(path)
                name = next(k for k in files if k.startswith("video."))
                review = dict(
                    fields={k: getattr(spec, k) for k in DRAFT_FIELDS},
                    files=files,
                    reviewed=False,
                    video=name,
                    valid=bool(
                        spec.title.strip()
                        and spec.rights
                        and (
                            spec.rights == "original"
                            or (spec.source.strip() and spec.author.strip())
                        )
                    ),
                )
                result.update(reviewed=False, valid=review["valid"], video=name)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            result = dict(
                status="failed", error=str(exc) if isinstance(exc, ValueError) else "io"
            )
        except Exception:
            result = dict(status="failed", error="io")
        with self.lock:
            if result["status"] == "done":
                self.outputs[self.state["id"]] = path
                if action == "premiere":
                    self.premiere_exports[self.state["id"]] = (path, fingerprint)
                if review:
                    self.reviews[self.state["id"]] = review
            elif self.stop.is_set():
                result = {"status": "cancelled"}
            self.state.update(result)

    def check(self, folder, need=0):
        if self.stop.is_set():
            raise ValueError("cancelled")
        if shutil.disk_usage(folder).free < need + 64 * 1024**2:
            raise ValueError("space")

    def run(self, args, work, duration):
        with self.lock:
            self.check(work)
            self.process = p = subprocess.Popen(
                args,
                cwd=work,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                creationflags=FLAGS,
            )
        try:
            with p:
                for line in p.stdout:
                    if line.startswith(b"out_time_us=") and line[12:].strip().isdigit():
                        try:
                            self.check(work)
                        except ValueError:
                            p.kill()
                            raise
                        with self.lock:
                            self.state["progress"] = min(
                                99, int(line[12:]) / 10000 / duration
                            )
                if p.wait():
                    raise ValueError("encode")
        finally:
            with self.lock:
                self.process = None

    def export(self, action, spec):
        ffmpeg, _ = self.tools()
        video = local(spec.video, VIDEO)
        info = self.inspect(video)
        folder = local(spec.directory) if spec.directory else video.parent
        duration = info["duration"]
        preview = action == "preview"
        package = action == "package"
        offset = spec.start if preview else 0
        if (preview or (package and spec.capture)) and spec.start >= duration:
            raise ValueError("time")
        length = min(8, duration - offset) if preview else duration
        estimate = (
            info["bytes"] if package or not spec.target else spec.target * 1024**2
        )
        self.check(folder, int(estimate * length / duration))
        label = "Bilibili" if package else "Preview" if preview else "Export"
        token = uuid4().hex[:10]
        dest = folder / f"Yanami-{label}-{video.stem[:64]}-{token}"
        base = [
            ffmpeg,
            "-nostdin",
            "-hide_banner",
            "-v",
            "error",
            "-n",
            "-progress",
            "pipe:1",
        ]
        with tempfile.TemporaryDirectory(dir=folder, prefix=".yanami-") as temp:
            work = Path(temp)
            if package:
                bundle = work / "bundle"
                bundle.mkdir()
                with video.open("rb") as src, (bundle / ("video" + video.suffix)).open(
                    "xb"
                ) as out:
                    while block := src.read(4 * 1024**2):
                        self.check(work)
                        out.write(block)
                        with self.lock:
                            self.state["progress"] = min(
                                99, out.tell() * 99 / info["bytes"]
                            )
                if (bundle / ("video" + video.suffix)).stat().st_size != info["bytes"]:
                    raise ValueError("io")
                if spec.subtitle:
                    sub = local(spec.subtitle, {".srt", ".ass"})
                    if sub.stat().st_size > 32 * 1024**2:
                        raise ValueError("subtitle")
                    shutil.copyfile(sub, bundle / ("captions" + sub.suffix))
                    if spec.second:
                        other = local(spec.second, {".srt", ".ass"})
                        if not 0 < other.stat().st_size <= 32 * 1024**2:
                            raise ValueError("subtitle")
                        shutil.copyfile(other, bundle / ("second" + other.suffix))
                if spec.capture:
                    self.run(
                        base
                        + [
                            "-ss",
                            str(spec.start),
                            *SAFE_INPUT,
                            "-i",
                            str(video),
                            "-map",
                            "0:V:0",
                            "-frames:v",
                            "1",
                            "-q:v",
                            "2",
                            "bundle/cover.jpg",
                        ],
                        work,
                        duration,
                    )
                    if not (bundle / "cover.jpg").is_file():
                        raise ValueError("time")
                elif spec.cover:
                    cover = local(spec.cover, {".jpg", ".jpeg", ".png"})
                    if cover.stat().st_size > 32 * 1024**2:
                        raise ValueError("file")
                    shutil.copyfile(cover, bundle / ("cover" + cover.suffix))
                fields = {k: getattr(spec, k) for k in DRAFT_FIELDS}
                (bundle / "submission.json").write_text(
                    json.dumps(fields, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                (bundle / "submission.txt").write_text(
                    "\n\n".join(f"{k}: {v}" for k, v in fields.items()),
                    encoding="utf-8-sig",
                )
                self.check(work)
                bundle.rename(dest)
                return dest
            if spec.audio and spec.audio >= info["audio"]:
                raise ValueError("settings")
            target = work / ("out." + spec.container)
            args = base + [
                "-ss",
                str(offset),
                *SAFE_INPUT,
                "-i",
                str(video),
                "-map",
                "0:V:0",
                "-map",
                f"0:a:{spec.audio}?",
                "-map_metadata",
                "-1",
                "-map_chapters",
                "-1",
                "-vf",
                filters(spec, work, offset),
                *(
                    ["-af", f"volume={spec.volume / 100}"]
                    if info["audio"] and spec.volume != 100
                    else []
                ),
                *encoding(spec, duration, info["audio"]),
            ]
            if preview:
                args += ["-t", str(length)]
            if spec.container == "mp4":
                args += ["-movflags", "+faststart"]
            self.run(args + [target.name], work, length)
            self.check(work)
            result = self.inspect(target)
            if abs(result["duration"] - length) > max(1, length * 0.01) or (
                info["audio"] and not result["audio"]
            ):
                raise ValueError("invalid")
            final = Path(str(dest) + target.suffix)
            if final.exists():
                raise ValueError("io")
            target.rename(final)
            return final
