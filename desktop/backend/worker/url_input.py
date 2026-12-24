"""Hand a downloaded URL to the same media resolver as a local input."""

from pathlib import Path
from contextvars import ContextVar
from contextlib import contextmanager

import time


def video_result(request, media):
    if (
        not media
        or not request.download_video_source
        or not request.input.lower().startswith(("http://", "https://"))
    ):
        return {}
    path = Path(media)
    if path.suffix.lower() not in {
        ".mp4",
        ".mkv",
        ".mov",
        ".webm",
        ".flv",
        ".avi",
        ".m4v",
        ".ts",
        ".m2ts",
        ".wmv",
    }:
        return {}
    if (
        not request.output
        or path.is_symlink()
        or not path.is_file()
        or path.resolve().parent != Path(request.output).resolve().parent
    ):
        return {}
    return {"downloadedVideo": str(path.resolve())}


# One isolated single-task worker per process; capture the exact resolver result,
# including the ordinary (no format override) download without changing core routing.
_capture = ContextVar("download_capture", default=None)


@contextmanager
def observe_download(stages, request, emit):
    original = stages.prepare_url_input
    media = {}

    def resolve(url, *args, **kwargs):
        result = original(url, *args, **kwargs)
        if url == request.input:
            media.update(video_result(request, result[0]))
        return result

    def forward(event):
        if event.type == "completed":
            event.payload["outputs"].update(media)
        emit(event)

    token = _capture.set(lambda local: media.update(video_result(request, local)))
    stages.prepare_url_input = resolve
    try:
        yield forward
    finally:
        stages.prepare_url_input = original
        _capture.reset(token)


def run_after_url_download(pipeline, source, *, link_format=None, **options):
    if link_format is None:
        # The pinned core now handles the ordinary URL and batch cases.
        return pipeline(source, **options)

    from finesub.run_metadata import stage_record
    from finesub.stages import (
        compose_url_extra_info,
        resolve_asr_context,
        resolve_llm_switches,
    )
    from desktop.backend.worker.media_tools import download_selected_video

    if not options["output_path"]:
        raise ValueError(
            "指定下载格式需要任务目录 / Selected formats require a task directory"
        )
    stage = options["stage"]
    switches, _ = resolve_llm_switches(
        stage,
        options["llm_media"],
        options["llm_retrieval"],
        options["llm_difficulty"],
        options["llm_continuity"],
        options["knowledge"],
        options["llm_output_scale"],
        options["llm_parallel_windows"],
    )
    started = time.perf_counter()
    local = download_selected_video(
        source, link_format, Path(options["output_path"]).parent
    )
    if callback := _capture.get():
        callback(local)
    options.update(
        extra_info=compose_url_extra_info(
            source,
            f"媒体文件: {local}",
            options["extra_info"],
            stage=stage,
            asr_context=resolve_asr_context(
                options["asr_context"], knowledge=switches.knowledge
            ),
        ),
        _run_started_monotonic=started,
        _prior_timing={
            "download": stage_record(
                status="executed", elapsed_sec=time.perf_counter() - started
            )
        },
    )
    return pipeline(str(local), **options)
