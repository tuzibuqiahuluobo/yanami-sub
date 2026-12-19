"""Offline planning. Budgets are conservative estimates, not disk reservations."""
from functools import lru_cache
import math
from pathlib import Path
import shutil
import subprocess

from finesub_bootstrap.model_caches import missing_pipeline_models

MIB = 1024 ** 2


def volumes(writes):
    grouped = {}
    for folder, label, mb in writes:
        if not folder or not mb:
            continue
        path = Path(folder).resolve()
        while not path.exists() and path != path.parent:
            path = path.parent
        try:
            device = path.stat().st_dev or path.anchor
            if device not in grouped:
                grouped[device] = dict(path=str(folder), labels=[], need=0, free=shutil.disk_usage(path).free)
        except OSError as exc:
            raise ValueError(f"无法检查写入位置 / Cannot check disk: {folder}") from exc
        row = grouped[device]
        if label not in row["labels"]:
            row["labels"].append(label)
        row["need"] += math.ceil(mb * MIB)
    return list(grouped.values())


def enforce(rows):
    for row in rows:
        if row["free"] < row["need"]:
            raise ValueError(f"预计空间不足 / Low disk space: {row['path']} ({' + '.join(row['labels'])}) · "
                             f"预计需 / need {math.ceil(row['need']/MIB)} MiB，剩余 / free {row['free']//MIB} MiB。"
                             "请释放空间或迁移数据目录 / Free space or relocate data.")


def model_writes(resources, items=None):
    paths = resources.runtime.paths
    missing = missing_pipeline_models(paths.models)
    locations = resources._model_locations()
    for key, mb in (("separator", 700), ("whisper", 1700), ("qwen-referee", 1500)):
        if key not in missing:
            continue
        if items is not None and not any(
            item.asr == "local" and (item.separate is not False if key == "separator" else
            item.stage != "vocal" and (key == "whisper" or item.qwen_verify != "off"))
            for item in items
        ):
            continue
        yield locations["separator" if key == "separator" else "hf_home"], key, mb


def install_check(resources, resource):
    paths = resources.runtime.paths
    if resource == "uv":
        writes = [(paths.cache, "Python cache", 3500), (paths.runtime, "Python", 7600)]
    elif resource == "models":
        writes = model_writes(resources)
    else:
        mb = {"ffmpeg": 220, "git": 90, "yt-dlp": 35, "tokcount": 15}.get(resource, 0)
        writes = [(paths.cache, resource, mb), (paths.runtime, resource, mb * 3)]
    enforce(volumes(writes))


@lru_cache(maxsize=256)
def _duration(probe, path, mtime, size):
    try:
        proc = subprocess.run([str(probe), "-v", "error", "-protocol_whitelist", "file",
            "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, timeout=4, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        seconds = float(proc.stdout)
        if proc.returncode == 0 and math.isfinite(seconds) and 0 < seconds < 365 * 86400:
            return seconds
    except (ValueError, OSError, subprocess.TimeoutExpired):
        pass
    return None


def task_plan(resources, items):
    paths = resources.runtime.paths
    directory = resources.tool_directory("ffmpeg", "ffmpeg.exe")
    probe = Path(directory) / "ffprobe.exe" if directory else None
    writes = [(paths.tasks, "任务 / Tasks", 256)]
    writes.extend(model_writes(resources, items))
    duration = calls = unknown = translations = 0
    for item in items:
        url = item.input.lower().startswith(("http://", "https://"))
        source = None if url else Path(item.input).expanduser()
        seconds = None
        if source and source.is_file():
            stat = source.stat()
            if probe and probe.is_file():
                seconds = _duration(probe, source.resolve(), stat.st_mtime_ns, stat.st_size)
            if item.stage in ("raw-srt", "translated-srt", "final-srt"):
                writes.append((source.parent, "字幕 / SRT", 8))
        if url:
            writes.append((paths.tasks, "链接 / Download", 1024 if item.download_video_source else 128))
        if not seconds:
            unknown += 1
        # Allow a stereo float work track plus decoded audio, metadata and checkpoints.
        writes.append((paths.tasks, "音频 / Audio", (seconds or 1800) * (0.42 if item.asr == "local" else 0.08)))
        if item.stage in ("translated-srt", "final-srt"):
            translations += 1
            if seconds:
                duration += seconds
                calls += math.ceil(seconds / 300)
    return dict(disks=volumes(writes), seconds=round(duration), calls=calls,
                unknown=unknown, translations=translations)

