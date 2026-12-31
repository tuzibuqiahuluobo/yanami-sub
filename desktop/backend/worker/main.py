from __future__ import annotations

import argparse
from collections.abc import Callable
from contextlib import ExitStack, contextmanager, redirect_stderr, redirect_stdout
import hashlib
import json
import logging
import os
from pathlib import Path
import shutil
import sys
import traceback
from typing import Any, Protocol

from finesub.reporting import quieted_libraries, reporting_to
from finesub.speech.runtime.resources import check_tier_device_agreement
from finesub_bootstrap.artifacts import (
    DELIVERABLE_KEY_BY_STAGE,
    DELIVERABLE_SUFFIX_BY_STAGE,
    cleanup_intermediate,
)
from finesub_bootstrap.locks import (
    LockUnavailable,
    TASK_ACTIVITY_ROOT_VARIABLE,
    active_lock_path,
    holding_activity,
    holding_lock,
    lease_record,
    task_lock_path,
    task_workspace_lock_path,
)

from desktop.backend.common.models import TaskRequest
from desktop.backend.common.artifact_diagnostics import TASK_DIAGNOSTICS, append_artifact_diagnostics, paths_from_output
from desktop.backend.common.core_compat import effective_task_request, llm_call_options, validate_side_track, speech_call_options
from desktop.backend.settings.local_agents import install_local_agent_command_overrides
from desktop.backend.worker.agent_health_check import (
    check_agent_health,
    validate_source_availability,
)
from desktop.backend.worker.model_source import SourceRoute, source_route
from desktop.backend.worker.protocol import EventLogWriter, WorkerEvent, encode_event
from desktop.backend.worker.runtime import initialize_native_paths, record_runtime_success
from desktop.backend.worker.compiler_output import configure_compiler_output
from desktop.backend.worker.qwen_attention import configure_qwen_attention


class PipelineCallable(Protocol):
    def __call__(self, source: str, **kwargs: Any) -> Any: ...


Emit = Callable[[WorkerEvent], None]
LOGGER = logging.getLogger(__name__)


class WorkerReporter:
    """Turn pipeline events into the protocol the launcher already speaks.

    Stage transitions become `stage` events, which is what the progress list
    renders. Everything else -- summaries, warnings, the final path -- becomes
    a log line, because that is the channel the drawer and `task-log.txt`
    share. `debug` becomes a `debug` event, which reaches the file only:
    diagnosing a desktop run should not mean reproducing it on the CLI, but
    per-group recovery detail would spend the whole drawer budget.
    """

    def __init__(self, task_id: str, emit: Emit) -> None:
        self.task_id = task_id
        self.emit = emit
        self._last_progress: dict[str, tuple[int, int]] = {}
        self._last_call = None
        self._stage = "startup"
        self._model_stages: dict[tuple[str, str], set[str]] = {}

    def planned(self, stages) -> None:
        return

    def stage_started(self, stage: str, *, reused: bool = False, detail: str = "") -> None:
        self._stage = stage
        # The pipeline names the stage it is entering. Announcing anything
        # before that -- the requested stage, in particular -- is a claim about
        # where the run is that nothing has established: it read as every
        # earlier stage being finished the moment the task started.
        self._last_progress.pop(stage, None)
        self.emit(
            WorkerEvent.progress(
                self.task_id,
                stage=stage,
                message="已有结果，跳过" if reused else (detail or "正在处理"),
                reused=reused,
            )
        )

    def progress(self, stage, *, completed, total=None, unit="", detail="") -> None:
        # FineSub knows the unit of work for some stages, not an overall task
        # percentage. Keep unknown totals indeterminate and avoid filling the
        # bounded event deque with hundreds of near-identical updates.
        if not isinstance(total, (int, float)) or total < 1:
            return
        if not isinstance(completed, (int, float)):
            return
        count = max(0, min(int(completed), int(total)))
        size = int(total)
        previous = self._last_progress.get(stage)
        if previous and previous[1] == size:
            old_bucket = previous[0] * 50 // size
            new_bucket = count * 50 // size
            if old_bucket == new_bucket and count != size:
                return
        self._last_progress[stage] = (count, size)
        event = WorkerEvent.stage_progress(
            self.task_id, stage=stage, completed=count, total=size,
        )
        if unit:
            event.payload["unit"] = str(unit)[:32]
        if detail:
            event.payload["detail"] = str(detail)[:160]
        self.emit(event)

    def summary(self, stage: str, metrics) -> None:
        body = "，".join(
            f"{label} {value}"
            for label, value in metrics.items()
            if value not in (None, 0, "")
        )
        if body:
            self._log(f"{stage}: {body}")

    def warning(self, code: str, message: str, *, impact: str = "", action: str = "") -> None:
        tail = "；".join(part for part in (impact, action) if part)
        self._log(f"Warning: {message}" + (f"（{tail}）" if tail else ""))

    def debug(self, message: str, fields=None) -> None:
        if message in {"llm api call", "agent call"} and fields and fields.get("model"):
            model = str(fields["model"])
            provider = str(fields.get("tier") or fields.get("driver") or "unknown")
            stages = self._model_stages.setdefault((provider, model), set())
            success = str(fields.get("code")) in {"0", "200"}
            call = (self._stage, provider, model, success)
            if not success or call != self._last_call:
                self._log(f"模型调用 / Model call: stage={self._stage} provider={provider} model={model} status={'answered' if success else 'failed'} code={fields.get('code', 'unknown')}")
            self._last_call = call
            if success:
                stages.add(self._stage)
        body = " ".join(f"{key}={value}" for key, value in (fields or {}).items())
        self.emit(
            WorkerEvent.debug(self.task_id, f"{message} {body}".strip())
        )

    def completed(self, output, elapsed_sec: float) -> None:
        for (provider, model), stages in self._model_stages.items():
            if stages:
                self._log(f"实际响应模型 / Responding model: {provider} / {model}; stages={','.join(sorted(stages))}")
        self._log(f"完成：{output}")

    def failed(self, stage: str, message: str) -> None:
        self._log(f"失败（{stage}）：{message}")

    def _log(self, message: str) -> None:
        self.emit(WorkerEvent.log(self.task_id, message))


# Which `PipelinePaths` attribute holds each stage's subtitle. The name it is
# recorded under, and the file it resolves to, are `finesub_bootstrap.artifacts`
# -- shared with the CLI so both front ends file a subtitle the same way.
_PATHS_ATTRIBUTE_BY_STAGE = {
    "raw-srt": "raw_srt",
    "translated-srt": "translated_srt",
    "final-srt": "final_srt",
}

# These are expert results, not shared deliverables: keep them in the private
# task workspace and use desktop-only keys so old CLI/history readers continue
# to see exactly the three subtitle keys they understand.
_EXPERT_OUTPUT_BY_STAGE = {
    "vocal": ("vocalAudio", "vocal_audio"),
    "aligned": ("alignedJson", "aligned_json"),
    "stable": ("stableJson", "stable_json"),
}


def _published_metadata_path() -> Path | None:
    from finesub.paths import resolve_managed_app_paths

    app_paths = resolve_managed_app_paths()
    return app_paths.user_data / "published-subtitles.json" if app_paths is not None else None


def _published_metadata() -> dict[str, dict[str, str]]:
    path = _published_metadata_path()
    if path is None:
        return {}
    try:
        body = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(body, dict):
        return {}
    return {key: value for key, value in body.items()
            if isinstance(key, str) and isinstance(value, dict)}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _record_published_output(path: Path, source: Path) -> None:
    """Keep overwrite evidence private; the shared CLI index forbids new keys."""

    metadata_path = _published_metadata_path()
    if metadata_path is None:
        return
    from finesub_bootstrap.fsops import write_atomic

    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    with holding_lock(metadata_path.with_suffix(".lock"), timeout=10):
        current = _published_metadata()
        current[str(path)] = {"sha256": _sha256(path), "source": str(source)}
        write_atomic(metadata_path, json.dumps(current, ensure_ascii=False, sort_keys=True) + "\n")


def _claimed_outputs() -> dict[Path, dict[str, str]]:
    """Every subtitle path this machine's task index already claims as ours.

    Publishing beside the user's own media means the name we want may already
    be taken. A path we wrote before is ours to replace -- rerunning a file has
    to land on the same name, or one video accumulates a folder of copies. A
    path we have never written belongs to whoever put it there.

    The index is read directly rather than taken from the request: `TaskRequest`
    is the front end's payload and is persisted verbatim, so a field saying
    "this file is ours" would let a front end claim any path on the disk.

    A machine whose index cannot be read yields nothing, which errs towards
    writing a new name rather than overwriting a stranger's subtitle.

    Only paths in the shared index AND our private digest ledger are reusable.
    A prior version without a digest conservatively gets a new filename.
    """

    from finesub.paths import resolve_managed_app_paths
    from finesub_bootstrap import task_index

    # The worker is handed a task id and a request, never a layout, so it
    # resolves the installation the same way any other process without an
    # environment does: the package shipping this code, else the managed
    # location every front end shares.
    app_paths = resolve_managed_app_paths()
    if app_paths is None:
        return {}
    metadata = _published_metadata()
    claimed: dict[Path, dict[str, str]] = {}
    for entry in task_index.read(
        app_paths.user_data / "tasks.json", app_paths.tasks
    ):
        outputs = entry.get("outputs")
        if not isinstance(outputs, dict):
            continue
        for key, value in outputs.items():
            if isinstance(value, str) and value:
                path = Path(value).expanduser().resolve()
                evidence = metadata.get(str(path), {})
                if isinstance(evidence.get("sha256"), str) and isinstance(evidence.get("source"), str):
                    claimed[path] = evidence
    return claimed


def _file_unchanged(path: Path, expected_sha256: str) -> bool:
    """A same-size edit is still an edit; mtimes are not trustworthy here."""
    try:
        return _sha256(path) == expected_sha256
    except OSError:
        return False


def _unclaimed_destination(destination: Path, *, source: Path) -> Path:
    """`destination`, or a free name beside it when a stranger holds that one.

    Reuse only an unchanged subtitle from this exact source media file.
    """

    if not destination.exists():
        return destination
    claimed = _claimed_outputs()
    if destination in claimed:
        evidence = claimed[destination]
        if evidence["source"] == str(source) and _file_unchanged(destination, evidence["sha256"]):
            return destination
        # File was modified by user - don't overwrite
    candidate = destination.with_name(
        f"{destination.stem}.finesub{destination.suffix}"
    )
    serial = 2
    while candidate.exists():
        # Check if this candidate is also claimed and unchanged
        if candidate in claimed:
            evidence = claimed[candidate]
            if evidence["source"] == str(source) and _file_unchanged(candidate, evidence["sha256"]):
                return candidate
        candidate = destination.with_name(
            f"{destination.stem}.finesub.{serial}{destination.suffix}"
        )
        serial += 1
    return candidate


def _publish_primary_output(
    paths: Any,
    request: TaskRequest,
    *,
    task_id: str,
) -> dict[str, str]:
    """Expose the requested result without moving its pipeline artifact."""

    expert = _EXPERT_OUTPUT_BY_STAGE.get(request.stage)
    if expert is not None:
        key, attribute = expert
        generated = Path(getattr(paths, attribute)).expanduser().resolve()
        if not generated.is_file():
            raise FileNotFoundError(
                f"FineSub completed without producing {request.stage}: {generated}"
            )
        return {key: str(generated)}

    attribute = _PATHS_ATTRIBUTE_BY_STAGE.get(request.stage)
    key = DELIVERABLE_KEY_BY_STAGE.get(request.stage)
    suffix = DELIVERABLE_SUFFIX_BY_STAGE.get(request.stage)
    # All three, because they are separate tables: a stage added to one and not
    # the others should publish nothing, the way an unknown stage always has,
    # rather than raise inside the worker and fail an otherwise finished task.
    if attribute is None or key is None or suffix is None:
        return {}
    generated = Path(getattr(paths, attribute)).expanduser().resolve()
    if not generated.is_file():
        raise FileNotFoundError(
            f"FineSub completed without producing {request.stage}: {generated}"
        )

    from finesub.media.source import is_url

    if is_url(request.input):
        from finesub.media.source import load_url_info
        from finesub.paths import resolve_reference_data_root
        from finesub_bootstrap.task_output import task_stem
        from desktop.backend.common.link_names import link_subtitle_stem

        if request.name or (
            request.output and Path(request.output).name != f"{task_stem(source=request.input)}.srt"
        ):
            return {key: str(generated)}
        try:
            title = load_url_info(resolve_reference_data_root()).get(request.input, {}).get("title")
        except (OSError, ValueError):
            title = None  # An unreadable metadata cache must not lose a finished subtitle.
        stem = link_subtitle_stem(title, timestamp=generated.stat().st_mtime)
        desired = generated.with_name(f"{stem}{suffix}")
        destination = _publish_deliverable(generated, desired, source=generated, task_id=task_id)
        return {key: str(destination)}

    imported = Path(request.input).expanduser()
    if not imported.is_file():
        return {key: str(generated)}

    destination = _publish_deliverable(generated, imported.resolve().with_name(f"{imported.stem}{suffix}"),
                                     source=imported.resolve(), task_id=task_id)
    return {key: str(destination)}


def _publish_deliverable(generated: Path, desired: Path, *, source: Path, task_id: str, palette: str = "") -> Path:
    destination = _unclaimed_destination(desired, source=source)
    if destination != generated:
        temporary = destination.with_name(
            f".{destination.name}.{task_id}.part"
        )
        temporary.unlink(missing_ok=True)
        try:
            if palette:
                from desktop.backend.worker.core09 import coloured
                temporary.write_text(coloured(generated.read_text(encoding="utf-8-sig"), palette), encoding="utf-8-sig")
            else:
                shutil.copy2(generated, temporary)
            os.replace(temporary, destination)
        finally:
            temporary.unlink(missing_ok=True)
    try:
        _record_published_output(destination, source)
    except (OSError, LockUnavailable) as error:
        # The deliverable is already safely published. Missing evidence only
        # prevents future replacement; it cannot authorize an overwrite.
        LOGGER.warning("could not record published subtitle digest: %s", error)
    return destination


def speech_model_provenance(paths: Any) -> str:
    """Describe the saved ASR identity, explicitly including reused results."""
    path = getattr(paths, "aligned_json", None)
    if not path:
        return ""
    try:
        path = Path(path)
        if path.is_symlink() or path.stat().st_size > 16 * 1024 * 1024:
            return ""
        metadata = json.loads(path.read_text(encoding="utf-8")).get("metadata", {})
        record = metadata.get("joint_asr") or metadata.get("asr_align") or {}
        model = record.get("model")
        if not model:
            return ""
        return "识别产物模型（可能复用） / ASR artifact model (may be reused): " + " ".join(str(model).split())[:200]
    except (OSError, ValueError, AttributeError, TypeError):
        return ""


def _publish_output(paths: Any, request: TaskRequest, *, task_id: str) -> dict[str, str]:
    outputs = _publish_primary_output(paths, request, task_id=task_id)
    from desktop.backend.worker.core09 import review_report
    if request.stage.endswith("-srt"):
        report = review_report(paths, request.accept_flawed)
        if report:
            outputs["reviewReport"] = report
    if request.ass:
        for key, attr in (("final", "final_srt"), ("raw", "raw_srt")):
            if key + "Srt" not in outputs:
                continue
            generated = Path(getattr(paths, attr)).with_suffix(".ass")
            if generated.is_file() and not generated.is_symlink():
                media = Path(request.input)
                source = media.resolve() if media.is_file() else generated
                desired = Path(outputs[key + "Srt"]).with_suffix(".ass")
                destination = generated if desired == generated and not request.ass_palette else _publish_deliverable(
                    generated, desired, source=source, task_id=task_id, palette=request.ass_palette)
                outputs[key + "Ass"] = str(destination)
    if request.diarize == "off" and request.asr == "local":
        return outputs
    for key, attribute in (("speakerTimeline", "diar_json"), ("speakerRows", "diar_rows_json"), ("speakerJudge", "speaker_judge_json")):
        report = getattr(paths, attribute, None)
        if report and Path(report).is_file() and not Path(report).is_symlink():
            outputs[key] = str(report)
    if request.speaker_tracks == "off":
        return outputs
    stable = Path(paths.stable_json)
    directory = stable.with_name(stable.name.removesuffix("-stable.json") + "-speakers")
    if not directory.is_dir():
        return outputs  # The optional core stage may warn and skip; never invent a deliverable.
    if directory.is_symlink():
        raise ValueError("Speaker output directory must not be a symlink")
    source = Path(request.input).expanduser()
    extensions = {".srt", ".ass"} if request.speaker_tracks == "both" else {"." + request.speaker_tracks}
    for generated in sorted(directory.iterdir()):
        if generated.suffix.lower() not in extensions or not generated.is_file():
            continue
        if generated.is_symlink():
            raise ValueError("Speaker outputs must not be symlinks")
        destination = generated
        palette = request.ass_palette if generated.suffix.lower() == ".ass" else ""
        if source.is_file():
            destination = _publish_deliverable(generated, source.resolve().with_name(f"{source.stem}-{generated.name}"),
                                             source=source.resolve(), task_id=task_id, palette=palette)
        elif palette:
            destination = _publish_deliverable(generated, directory.parent / generated.name,
                                              source=generated, task_id=task_id, palette=palette)
        outputs[f"speaker:{generated.name}"] = str(destination)
    return outputs


def _resolve_output_path(request: TaskRequest) -> str | None:
    """Map the request's naming choice onto the pipeline's output path.

    ``output`` is an explicit path and wins. ``name`` is the CLI's ``--name``:
    a bare stem that produces out/<name>/<name>.srt, leaving the location alone.
    """

    if request.output:
        return request.output
    if not request.name:
        return None
    from finesub.paths import resolve_name_output_path

    return str(resolve_name_output_path(request.name))


def cleanup_task_intermediates(output_srt, *, preserve=()) -> None:
    from desktop.backend.worker.knowledge_feedback import retain_task_style

    try:
        retain_task_style(output_srt)
    except Exception as error:
        # Retaining feedback context is best effort, just like cleanup itself:
        # keep the original artifacts rather than fail a published task.
        LOGGER.warning("无法保留本任务的风格选择，已跳过中间产物清理 / Style record could not be retained; kept intermediates: %s", error)
        return
    cleanup_intermediate(output_srt, preserve=[*preserve, output_srt])


@contextmanager
def _routing_override(values: list[str]):
    """Apply one task's core route pin without leaking it across tests/calls."""

    from finesub.llm.routing.model_routes import (
        install_runtime_preferred,
        parse_llm_model_args,
    )
    from finesub.llm.routing import model_routes
    previous = dict(model_routes._RUNTIME_PREFERRED)
    install_runtime_preferred(parse_llm_model_args(values))
    try:
        yield
    finally:
        install_runtime_preferred(previous)


def _prepare_task_knowledge(
    request: TaskRequest,
    *,
    stage: str,
    knowledge: str | None = None,
    config_files: dict[str, Path] | None = None,
) -> None:
    effective_knowledge = request.knowledge if knowledge is None else knowledge
    needs_store = stage in {"translated-srt", "final-srt"} and (
        effective_knowledge != "none" or request.style_mode != "none"
    )
    if needs_store or (stage != "vocal" and request.asr_context != "off" and effective_knowledge != "none"):
        from finesub.paths import resolve_knowledge_root
        from desktop.backend.knowledge.schema_guard import prepare_knowledge_store

        root = resolve_knowledge_root(required=False)
        if root is not None:
            prepare_knowledge_store(root, **({"config_files": config_files} if config_files is not None else {}))


def _execute_pipeline(
    request: TaskRequest,
    *,
    stage: str,
    task_id: str,
    pipeline: PipelineCallable,
    knowledge: str | None = None,
    route: SourceRoute | None = None,
) -> Any:
    if stage in {"translated-srt", "final-srt"}:
        validate_side_track(request)
        from desktop.backend.worker.core09 import preserve_legacy_chat
        preserve_legacy_chat(request)
    _prepare_task_knowledge(request, stage=stage, knowledge=knowledge,
        config_files=getattr(route, "backup_files", None))
    from desktop.backend.worker.url_input import run_after_url_download

    return run_after_url_download(
        pipeline,
        request.input,
        link_format=request.link_format,
        output_path=_resolve_output_path(request),
        stage=stage,
        model_name=request.model_name,
        device=request.device,
        language=request.language,
        gpu_tier=request.gpu_tier,
        gap_sec=request.gap_sec,
        separator_sample_rate=request.separator_sample_rate,
        separate=request.separate,
        vad_silero_assist=request.vad_silero_assist,
        qwen_verify=request.qwen_verify,
        lang_redecode=request.lang_redecode,
        asr_decode_batch=request.asr_decode_batch,
        asr_context=request.asr_context,
        word=request.word,
        asr_stabilize_profile=request.asr_stabilize_profile,
        **speech_call_options(request),
        split_length_scale=request.split_length_scale,
        **llm_call_options(request, route=route, knowledge=knowledge),
        llm_fast=request.llm_fast,
        llm_video=request.llm_video,
        extra_info=request.extra_info,
        extra_style=request.extra_style,
        task_summary=request.task_summary,
        style=request.style,
        style_mode=request.style_mode,
        download_video_source=request.download_video_source,
        refined_srt=request.refined_srt,
        side_track=request.side_track if stage in {'translated-srt', 'final-srt'} else None,
        chat_condense=request.chat_condense if request.side_track and stage in {'translated-srt', 'final-srt'} else None,
        task_id=task_id,
        postprocess_profile=request.postprocess_profile,
        max_retries_per_window=request.max_retries_per_window,
        max_replacements_per_window=request.max_replacements_per_window,
        resume=request.resume,
    )


def _expected_subtitles(request: TaskRequest) -> tuple[Path, Path] | None:
    # The desktop and batch managers resolve an explicit output before
    # launching the worker. Without it, a URL can resolve to a different video
    # id; guessing an output path could mislabel a completed correction.
    output = _resolve_output_path(request)
    if not output:
        return None
    final = Path(output).expanduser()
    if not final.suffix:
        final = final.with_suffix(".srt")
    translated = final.with_name(f"{final.stem}-translated.srt")
    return translated, final


def _raw_subtitle_available(request: TaskRequest) -> bool:
    """True once the pipeline's pre-correction transcript exists on disk.

    Source-agnostic proof that upstream stages (separation/ASR/stabilize)
    already succeeded, usable as evidence for API-sourced failures which
    carry none of the Agent-harness-specific error attributes below.
    """

    outputs = _expected_subtitles(request)
    if outputs is None:
        return False
    _translated, final = outputs
    raw = final.with_name(f"{final.stem}-raw.srt")
    return raw.is_file()


def _correction_exhausted(request: TaskRequest, error: Exception, *, source: str) -> bool:
    """True when only the correction/translation stage failed, for either
    model source, and it is safe to fall back to the raw subtitle.

    RC6.13+: API errors are now checked for permanent failure kinds (invalid
    API key, authentication errors) just like Agent errors, so configuration
    mistakes aren't silently masked as "correction skipped, raw subtitle
    preserved".

    Renamed from `_agent_correction_exhausted`. The previous version only
    recognized Agent-harness-specific error markers (`CapabilityUnavailableError`,
    `_harness_route_decision`), so it never matched an API-sourced failure --
    those always propagated as a hard task failure, contradicting the
    "保留原始字幕" behavior RC6.10 documents.
    """

    outputs = _expected_subtitles(request)
    if outputs is None:
        return False
    translated, final = outputs
    if translated.is_file() or final.is_file():
        return False  # never mask a failure once real output already exists

    matched = type(error).__name__ == "CapabilityUnavailableError"
    if not matched:
        decision = getattr(error, "_harness_route_decision", None)
        if isinstance(decision, dict):
            candidates = decision.get("candidates")
            rows = [item for item in candidates if isinstance(item, dict)] if isinstance(candidates, list) else []
            matched = bool(rows) and len(rows) == len(candidates) and all(
                item.get("reason") not in {"fallback_not_allowed", "permanent_failure"}
                and item.get("failure_kind") != "permanent"
                and item.get("decision") != "pending"
                and item.get("outcome") != "success"
                for item in rows
            )

    # An API error is recoverable only when it came from the FineSub LLM
    # correction call. A raw subtitle on disk alone is not enough evidence:
    # a disk, decoder or packaging failure later in the pipeline must surface.
    if not matched and source == "api":
        # Check if this looks like a permanent configuration error
        error_str = str(error).lower()
        error_type = type(error).__name__

        # Permanent failure indicators (should NOT be masked)
        permanent_indicators = [
            "invalid api key",
            "invalid_api_key",
            "authentication",
            "unauthorized",
            "forbidden",
            "permission denied",
            "api key not found",
            "invalid key",
        ]

        if any(indicator in error_str for indicator in permanent_indicators):
            # This is a configuration error - fail loudly, don't mask it
            return False

        # Structured errors from the model client are trusted; otherwise the
        # traceback must contain both the correction stage and LLM client.
        failure_kind = getattr(error, "failure_kind", None)
        if failure_kind == "permanent":
            return False
        frames = traceback.extract_tb(error.__traceback__) if error.__traceback__ else []
        from_correction = any(
            frame.name in {"_run_llm_stage", "run_full_correction", "_run_full_correction_impl"}
            or "correction_translation.py" in frame.filename.replace("\\", "/")
            for frame in frames
        )
        from_client = any(
            "/finesub/llm/" in frame.filename.replace("\\", "/")
            for frame in frames
        )
        matched = failure_kind in {"transient", "quota", "rate_limit"} or (from_correction and from_client)

    if not matched:
        return False
    # Batch processing already required this before publishing a raw
    # fallback; single-task execution did not. Applying it everywhere closes
    # that gap: never claim "raw subtitle preserved" when there is in fact
    # no raw file on disk to preserve.
    return _raw_subtitle_available(request)


# Backward-compat alias: keep the old name importable (batch_main.py and any
# external tooling may still reference it) while call sites move to the
# source-agnostic `_correction_exhausted`.
def _agent_correction_exhausted(request: TaskRequest, error: Exception) -> bool:
    return _correction_exhausted(request, error, source="agent")


def _failed_post_correction_knowledge_update(request: TaskRequest, error: Exception) -> bool:
    """Only recover a failed optional *post* update after subtitles exist."""

    if request.knowledge != "update" or request.stage not in {"translated-srt", "final-srt"}:
        return False
    outputs = _expected_subtitles(request)
    if outputs is None:
        return False
    translated, final = outputs
    generated = final if request.stage == "final-srt" else translated
    if not generated.is_file():
        return False
    tb = error.__traceback__
    while tb is not None:
        if tb.tb_frame.f_code.co_name == "_maybe_knowledge_update":
            return True
        tb = tb.tb_next
    return False


def _agent_error_detail(error: Exception) -> str:
    """Expose a bounded CLI stderr clue without copying whole capsules to UI."""

    attempts = getattr(error, "_harness_execution_attempts", None)
    if not isinstance(attempts, list):
        return ""
    for attempt in reversed(attempts):
        if isinstance(attempt, dict):
            vendor_error = str(attempt.get("vendor_error") or "").strip()
            if vendor_error:
                return vendor_error[:400]
        locator = attempt.get("evidence_locator") if isinstance(attempt, dict) else None
        if not isinstance(locator, dict):
            continue
        try:
            from finesub.llm.agent.agent_paths import resolve_evidence_locator

            stderr = resolve_evidence_locator(locator) / "events" / "stderr.log"
            if not stderr.is_file():
                continue
            with stderr.open("rb") as stream:
                stream.seek(max(0, stderr.stat().st_size - 4096))
                lines = stream.read().decode("utf-8", errors="replace").splitlines()
            detail = next((line.strip() for line in reversed(lines) if line.strip()), "")
            if detail:
                return detail[:400]
        except (OSError, ValueError):
            continue
    return ""


def _agent_error_message(error: Exception) -> str:
    message = str(error)
    detail = _agent_error_detail(error)
    return f"{message}；Agent 错误详情：{detail}" if detail else message


def _route_artifact_log(request: TaskRequest) -> tuple[Path | None, int]:
    outputs = _expected_subtitles(request)
    if outputs is None:
        return None, 0
    final = outputs[1]
    base = final.with_suffix("")
    path = base.with_name(f"{base.name}.llm-artifacts") / "task-artifacts.jsonl"
    try:
        return path, path.stat().st_size
    except OSError:
        return path, 0


def _agent_route_failures(
    decision: object, attempts: object, log: Callable[[str], None], seen: set[str]
) -> None:
    if not isinstance(decision, dict):
        return
    candidates = decision.get("candidates")
    if not isinstance(candidates, list):
        return
    attempt_rows = [row for row in attempts if isinstance(row, dict)] if isinstance(attempts, list) else []
    for candidate in candidates:
        if not isinstance(candidate, dict):
            continue
        failed = candidate.get("outcome") == "failed"
        unavailable = candidate.get("decision") == "skipped" and candidate.get("reason") in {
            "backend_unavailable", "provider_disabled", "capability_mismatch"
        }
        if not (failed or unavailable):
            continue
        target = str(candidate.get("target_id") or "").strip()
        if not target:
            continue
        reason = str(candidate.get("failure_kind") or candidate.get("reason") or "unknown")
        detail = next(
            (str(row.get("vendor_error") or "").strip() for row in reversed(attempt_rows)
             if row.get("target_id") == target and row.get("vendor_error")),
            str(candidate.get("detail") or "").strip(),
        )[:400]

        # Build a user-friendly message with actionable guidance
        message = f"本地 Agent {target} 未能使用（{reason}）"
        if detail:
            message += f"：{detail}"

        # Add actionable guidance based on reason
        if reason == "quota":
            message += "\n  → 建议：请充值 API 配额后重试"
        elif reason == "provider_disabled":
            message += "\n  → 建议：请在设置中检查该 Agent 是否被禁用，或重新运行健康检查"
        elif reason == "transient":
            message += "\n  → 建议：临时错误，可能是网络问题或服务暂时不可用，请稍后重试"
        elif reason == "backend_unavailable":
            message += "\n  → 建议：Agent 后端不可用，请检查 Agent 是否正确安装和配置"
        elif reason == "capability_mismatch":
            message += "\n  → 建议：Agent 不支持当前任务所需的能力（如音频处理），请选择其他 Agent 或调整任务设置"

        if message not in seen and len(seen) < 24:
            seen.add(message)
            log(message)


def _artifact_agent_route_failures(
    path: Path | None, offset: int, log: Callable[[str], None], seen: set[str]
) -> None:
    if path is None:
        return
    try:
        with path.open("rb") as stream:
            stream.seek(offset if path.stat().st_size >= offset else 0)
            for line in stream:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                payload = row.get("payload") if isinstance(row, dict) else None
                if isinstance(payload, dict):
                    _agent_route_failures(
                        payload.get("route_decision"), payload.get("execution_attempts"), log, seen
                    )
    except OSError:
        return


def run_request(
    request: TaskRequest,
    *,
    task_id: str,
    pipeline: PipelineCallable,
    emit: Emit,
) -> dict[str, str]:
    emit(WorkerEvent.started(task_id))
    output = _resolve_output_path(request)
    if output and request.stage in {"translated-srt", "final-srt"}:
        target = Path(output)
        legacy = target.with_name(f"{target.stem}-programme-reference.srt")
        if legacy.exists() or legacy.is_symlink():
            raise ValueError("这个任务用过已移除的节目参考，不能复用原纠错断点。请新建任务，旧字幕不会删除。 / "
                             "This task used retired programme references. Start a new task; existing subtitles are kept.")
    if request.llm_preset_defaults:
        emit(WorkerEvent.log(task_id, f"使用预设默认参数 / Preset defaults: {request.llm_preset or 'settings'}"))
    request = effective_task_request(request)
    tasks_root = os.environ.get("FINESUB_TASKS_ROOT")
    diagnostics = (Path(tasks_root) / task_id / TASK_DIAGNOSTICS
                   if tasks_root and task_id not in {"", ".", ".."} and ":" not in task_id
                   and Path(task_id).name == task_id else None)

    # Auto mode must not be blocked by an unrelated Agent probe when the free
    # API is selected. With no source, auto can still produce raw subtitles.
    if request.stage in {"translated-srt", "final-srt"} and request.llm_source != "manual":
        emit(WorkerEvent.log(task_id, "正在检查模型源可用性..."))
        selected_source = (
            "api" if request.llm_source == "auto" and os.environ.get("GEMINI_FREE", "").strip()
            else "agent" if request.llm_source == "auto" else request.llm_source
        )
        should_check_agents = selected_source == "agent"
        if request.llm_source != "auto":
            is_available, error_message = validate_source_availability(
                selected_source, check_agents=False,
            )
            if not is_available:
                emit(WorkerEvent.log(task_id, f"模型源检查失败：{error_message}"))
                emit(WorkerEvent.failed(task_id, error_message))
                raise ValueError(error_message)

        if should_check_agents:
            report = check_agent_health(request.llm_agent) if request.llm_agent else check_agent_health()
            if report.statuses:
                summary = report.format_summary()
                emit(WorkerEvent.log(task_id, f"Agent 健康检查：{summary}"))

                # Log detailed status for each unavailable agent
                for status in report.statuses:
                    if not status.available:
                        detail_msg = f"Agent {status.tier} 不可用"
                        if status.reason:
                            detail_msg += f"（{status.reason}）"
                        if status.detail:
                            detail_msg += f"：{status.detail}"
                        emit(WorkerEvent.log(task_id, detail_msg))

                # Explicit Agent selection is a configuration request; auto
                # selection is allowed to keep the raw subtitle instead.
                if request.llm_source == "agent" and not report.any_available:
                    error_msg = (
                        "所有配置的本地 Agent 均不可用。"
                        "请在设置中检查 Agent 配置，或选择使用 API 模式。"
                    )
                    emit(WorkerEvent.log(task_id, error_msg))
                    emit(WorkerEvent.failed(task_id, error_msg))
                    raise ValueError(error_msg)

    try:
        # "normal": the drawer and the task log get the pipeline's own report,
        # not a library's version banner or a progress bar flattened into a
        # file. Verbose detail still reaches the file, as debug events.
        with (
            source_route(request) as route,
            _routing_override(route.models),
            reporting_to(WorkerReporter(task_id, emit)),
            quieted_libraries("normal"),
        ):
            # Same refusal the CLI gives, so the two front ends answer one
            # input the same way. Reachable only because `device` can be None:
            # with a default of "cuda" this could not tell a choice from a
            # default and would have rejected a bare `cpu` tier.
            check_tier_device_agreement(request.gpu_tier, request.device)
            emit(WorkerEvent.route(task_id, source=route.source, targets=route.targets))
            if route.targets:
                emit(WorkerEvent.log(task_id, f"模型来源：{route.source}；尝试顺序：{', '.join(route.targets)}"))
            artifact_log, artifact_offset = _route_artifact_log(request)
            logged_agent_failures: set[str] = set()
            effective_stage = "raw-srt" if route.skip_reason else request.stage
            if request.resume and request.output and _raw_subtitle_available(request):
                base = Path(request.output)
                if base.with_name(f"{base.stem}-stable.json").is_file():
                    emit(WorkerEvent.log(task_id, "检测到历史 stable.json 和原始字幕，复用已有产物（vocal_separation / asr / stabilize / raw_srt），保留翻译断点。"))
            skip_reason = route.skip_reason
            if request.input.lower().startswith(("https://", "http://")):
                emit(WorkerEvent.progress(task_id, stage="download", message=""))
            try:
                paths = _execute_pipeline(request, stage=effective_stage, task_id=task_id, pipeline=pipeline, route=route)
            except Exception as error:
                if route.source == "agent":
                    _agent_route_failures(
                        getattr(error, "_harness_route_decision", None),
                        getattr(error, "_harness_execution_attempts", None),
                        lambda message: emit(WorkerEvent.log(task_id, message)),
                        logged_agent_failures,
                    )
                if _failed_post_correction_knowledge_update(request, error):
                    emit(WorkerEvent.log(
                        task_id,
                        "字幕已生成，但后置知识库更新失败；保留字幕并跳过本次知识库更新："
                        + _agent_error_message(error),
                    ))
                    paths = _execute_pipeline(
                        request, stage=effective_stage, task_id=task_id,
                        pipeline=pipeline, knowledge="none", route=route,
                    )
                elif _correction_exhausted(request, error, source=route.source):
                    skip_reason = (
                        f"所有本地 Agent 均未完成纠错翻译：{_agent_error_message(error)}"
                        if route.source == "agent" else
                        f"纠错翻译失败，已保留原始字幕：{_agent_error_message(error)}"
                    )
                    emit(WorkerEvent.log(task_id, skip_reason))
                    effective_stage = "raw-srt"
                    emit(WorkerEvent.log(task_id, "兜底导出：下方 skipping 包括本次刚生成的产物，不重复识别。"))
                    request = request.model_copy(update={"resume": True})
                    paths = _execute_pipeline(request, stage=effective_stage, task_id=task_id, pipeline=pipeline, route=route)
                else:
                    raise
            if route.source == "agent":
                _artifact_agent_route_failures(
                    artifact_log, artifact_offset,
                    lambda message: emit(WorkerEvent.log(task_id, message)),
                    logged_agent_failures,
                )
            effective_request = request.model_copy(update={"stage": effective_stage})
            outputs = _publish_output(paths, effective_request, task_id=task_id)
            provenance = speech_model_provenance(paths)
            if provenance:
                emit(WorkerEvent.log(task_id, provenance))
            if request.diarize != "off" and request.stage in {"stable", "raw-srt", "translated-srt", "final-srt"}:
                if "speakerTimeline" not in outputs:
                    emit(WorkerEvent.progress(task_id, stage="diarize", skipped=True,
                        message="未生成说话人时间线，普通字幕仍可使用 / Speaker timeline missing; ordinary subtitles remain available"))
                if request.speaker_tracks != "off" and not any(key.startswith("speaker:") for key in outputs):
                    emit(WorkerEvent.progress(task_id, stage="speaker-tracks", skipped=True,
                        message="未生成分轨文件，请查看模型或依赖日志 / Speaker exports missing; check model/dependency logs"))
            if skip_reason:
                emit(WorkerEvent.log(task_id, skip_reason))
                emit(WorkerEvent.progress(task_id, stage="translated-srt", message=skip_reason, skipped=True))
        cleanup = bool(request.cleanup_intermediate and outputs and not skip_reason)
        if diagnostics is not None:
            append_artifact_diagnostics(diagnostics, paths, stage=effective_stage,
                                        action="before_cleanup" if cleanup else "completed")
        if cleanup:
            # `outputs` is empty for the stages that produce no subtitle
            # (`vocal`/`aligned`/`stable`), and with nothing to preserve the
            # cleanup deleted the very artifact the task was asked for: a green
            # task, an empty `outputs`, and nothing to open. The desktop UI only
            # offers the subtitle stages today, so this was a bridge-contract
            # hole rather than a visible one -- but `TaskRequest` accepts all of
            # them and `validate_stage` only guards the two LLM stages.
            preserve = list(outputs.values())
            if outputs.get("speakerTimeline") and outputs.get("finalSrt"):
                # Role export uses the translation before final subtitle reflow.
                final_path = Path(paths.final_srt)
                preserve.append(str(final_path.with_name(f"{final_path.stem}-translated.srt")))
            cleanup_task_intermediates(paths.final_srt, preserve=preserve)
    except Exception as error:
        if diagnostics is not None and request.output:
            append_artifact_diagnostics(diagnostics, paths_from_output(Path(request.output)),
                                        stage=request.stage, action="failed")
        emit(WorkerEvent.failed(task_id, _agent_error_message(error)))
        raise
    terminal = WorkerEvent.completed(task_id, outputs)
    if skip_reason:
        terminal.payload.update(correction_skipped=True, skip_reason=skip_reason)
    emit(terminal)
    return outputs


@contextmanager
def _announcing_this_task(task_id: str, output: str | None = None):
    """Own this task id and announce writes for as long as we run.

    The launcher used to hold this, which said nothing in the one case it
    exists for: closing the window does not stop us -- we are our own process
    group -- so the lock was released while this process kept writing, and
    `finesub relocate` and the task-outputs migration were free to move the
    tree out from under it. Held here it stays true even when we are orphaned,
    and the OS drops it when we actually end.

    The per-task lock is mandatory: without it, retrying from two front ends
    can corrupt the same artifacts. The tree-wide announcement remains best
    effort because unrelated tasks are allowed to run concurrently. Only
    taking that advisory lock is guarded; errors from the run itself must
    propagate unchanged.
    """

    tasks_root = os.environ.get("FINESUB_TASKS_ROOT", "")
    activity_root = os.environ.get(TASK_ACTIVITY_ROOT_VARIABLE, "")
    if not tasks_root:
        yield None
        return
    if not activity_root:
        raise RuntimeError(
            f"{TASK_ACTIVITY_ROOT_VARIABLE} is required for a managed task"
        )
    with ExitStack() as stack:
        stack.enter_context(holding_activity(Path(activity_root)))
        root = Path(tasks_root)
        root.mkdir(parents=True, exist_ok=True)
        stack.enter_context(
            holding_lock(
                task_lock_path(root, task_id),
                timeout=5,
                lease=lease_record(task_id, "desktop"),
            )
        )
        if output:
            # Fixed order across CLI and workers: identity before workspace.
            # Two task ids may intentionally reuse one output directory.
            stack.enter_context(
                holding_lock(
                    task_workspace_lock_path(root, output), timeout=5
                )
            )
        try:
            stack.enter_context(holding_lock(active_lock_path(root), timeout=5))
        except (OSError, LockUnavailable):
            pass
        yield None


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="FineSub isolated desktop worker")
    parser.add_argument("--task-id", required=True)
    return parser.parse_args()


def main() -> int:
    args = _parse_args()
    install_local_agent_command_overrides()
    request_line = sys.stdin.readline()
    if not request_line:
        raise ValueError("worker request is missing")
    request = TaskRequest.model_validate(json.loads(request_line))

    protocol_output = sys.stdout

    def emit(event: WorkerEvent) -> None:
        protocol_output.write(encode_event(event))
        protocol_output.flush()

    log_writer = EventLogWriter(args.task_id, emit)
    try:
        with _announcing_this_task(args.task_id, request.output), redirect_stdout(
            log_writer
        ), redirect_stderr(log_writer):
            initialize_native_paths()
            from desktop.backend.worker.recovery import install
            install()
            configure_compiler_output()
            configure_qwen_attention()
            from finesub import stages
            from desktop.backend.worker.url_input import observe_download

            with observe_download(stages, request, emit) as forward:
                run_request(request, task_id=args.task_id, pipeline=stages.run_pipeline, emit=forward)
            record_runtime_success()
        return 0
    except Exception as error:
        traceback.print_exc(file=log_writer)
        log_writer.flush()
        emit(
            WorkerEvent.failed(
                args.task_id,
                f"{type(error).__name__}: {error}",
            )
        )
        return 1
    finally:
        log_writer.flush()


if __name__ == "__main__":
    raise SystemExit(main())
