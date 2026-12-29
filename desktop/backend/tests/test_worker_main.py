from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import json
import sys

import pytest

from finesub.reporting import current_reporter
from finesub_bootstrap.locks import (
    LockUnavailable,
    TASK_ACTIVITY_ROOT_VARIABLE,
    holding_lock,
    task_lock_path,
    task_workspace_lock_path,
    try_lock,
)

from desktop.backend.common.models import TaskRequest
from desktop.backend.worker.main import (
    _agent_error_message,
    _announcing_this_task,
    run_request,
)


def _fake_paths(root: Path) -> SimpleNamespace:
    return SimpleNamespace(
        vocal_audio=root / "a-vocal.ogg",
        aligned_json=root / "a-aligned.json",
        stable_json=root / "a-stable.json",
        raw_srt=root / "a-raw.srt",
        translated_srt=root / "a-translated.srt",
        final_srt=root / "a.srt",
        task_artifact_dir=root / "a.llm-artifacts",
        # Every name here has to be the one `default_pipeline_paths` derives:
        # cleanup now resolves them from the delivered SRT rather than reading
        # this object, so a fake that invents a name tests nothing real.
        metadata_json=root / "a-metadata.json",
    )


def test_worker_task_lock_is_exclusive_but_different_tasks_can_run(
    tmp_path: Path, monkeypatch
) -> None:
    from desktop.backend.worker import main as worker_main

    monkeypatch.setenv("FINESUB_TASKS_ROOT", str(tmp_path))
    monkeypatch.setenv(TASK_ACTIVITY_ROOT_VARIABLE, str(tmp_path / "user-data"))
    # Production waits briefly for the advisory global lock. Tests make both
    # lock attempts immediate so this exercises the same fallback without a
    # five-second delay.
    monkeypatch.setattr(
        worker_main,
        "holding_lock",
        lambda path, **_kwargs: holding_lock(path, timeout=0),
    )

    first = task_lock_path(tmp_path, "task-1")
    second = task_lock_path(tmp_path, "task-2")
    with _announcing_this_task("task-1"):
        assert not try_lock(first)
        with pytest.raises(LockUnavailable):
            with _announcing_this_task("task-1"):
                pass
        with _announcing_this_task("task-2"):
            assert not try_lock(second)

    assert try_lock(first)
    assert try_lock(second)


def test_worker_exclusively_owns_the_output_workspace_it_reuses(
    tmp_path: Path, monkeypatch
) -> None:
    from desktop.backend.worker import main as worker_main

    monkeypatch.setenv("FINESUB_TASKS_ROOT", str(tmp_path))
    monkeypatch.setenv(TASK_ACTIVITY_ROOT_VARIABLE, str(tmp_path / "user-data"))
    monkeypatch.setattr(
        worker_main,
        "holding_lock",
        lambda path, **_kwargs: holding_lock(path, timeout=0),
    )
    reused = tmp_path / "task-a" / "clip.srt"
    separate = tmp_path / "task-c" / "clip.srt"
    workspace = task_workspace_lock_path(tmp_path, reused)

    with _announcing_this_task("task-b", str(reused)):
        assert not try_lock(workspace)
        with pytest.raises(LockUnavailable):
            with _announcing_this_task("task-a", str(reused)):
                pass
        with _announcing_this_task("task-c", str(separate)):
            pass

    assert try_lock(workspace)


def test_worker_maps_request_to_pipeline_keywords(tmp_path: Path) -> None:
    calls: list[tuple[str, dict[str, object]]] = []
    events = []
    request = TaskRequest(
        input=str(tmp_path / "a.wav"),
        language="ja",
        gpu_tier="high",
        gap_sec=0.45,
        separator_sample_rate=32000,
        separate=False,
        vad_silero_assist=True,
        qwen_verify="on",
        lang_redecode="off",
        asr_decode_batch=4,
        asr_context="full",
        word=True,
        asr_stabilize_profile=2,
        split_length_scale=1.2,
        llm_media="video",
        llm_correction_media="audio",
        llm_planning_media="text",
        llm_retrieval="native",
        llm_difficulty="intermediate",
        llm_continuity="parallel",
        llm_parallel_windows=3,
        llm_fast="on",
        llm_output_scale=1.3,
        llm_video=str(tmp_path / "context.mp4"),
        extra_info="stream context",
        extra_style="short lines",
        task_summary="episode summary",
        style="vtuber,casual",
        style_mode="update",
        download_video_source=False,
        knowledge="collect",
        refined_srt=str(tmp_path / "reviewed.srt"),
        postprocess_profile=4,
        max_retries_per_window=7,
        max_replacements_per_window=2,
        resume=False,
        cleanup_intermediate=True,
    )

    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    request = request.model_copy(update={"input": str(source_file)})
    private_output = tmp_path / "private" / "task-1"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    paths.metadata_json.write_text("{}", encoding="utf-8")
    paths.vocal_audio.write_bytes(b"vocal")
    paths.aligned_json.write_text("{}", encoding="utf-8")

    result = run_request(
        request,
        task_id="task-1",
        pipeline=lambda source, **kwargs: (
            calls.append((source, kwargs)) or paths
        ),
        emit=events.append,
    )

    source, kwargs = calls[0]
    assert source == request.input
    assert kwargs["stage"] == "raw-srt"
    assert kwargs["language"] == "ja"
    assert kwargs["gpu_tier"] == "high"
    expected = {
        "gap_sec": 0.45,
        "separator_sample_rate": 32000,
        "separate": False,
        "vad_silero_assist": True,
        "qwen_verify": "on",
        "lang_redecode": "off",
        "asr_decode_batch": 4,
        "asr_context": "full",
        "word": True,
        "asr_stabilize_profile": 2,
        "split_length_scale": 1.2,
        "llm_media": "video",
        "llm_correction_media": "audio",
        "llm_planning_media": "text",
        "llm_retrieval": "native",
        "llm_difficulty": "intermediate",
        "llm_continuity": "parallel",
        "llm_parallel_windows": 3,
        "llm_fast": "on",
        "llm_output_scale": 1.3,
        "llm_video": str(tmp_path / "context.mp4"),
        "extra_info": "stream context",
        "extra_style": "short lines",
        "task_summary": "episode summary",
        "style": "vtuber,casual",
        "style_mode": "update",
        "download_video_source": False,
        "knowledge": "collect",
        "refined_srt": str(tmp_path / "reviewed.srt"),
        "postprocess_profile": 4,
        "max_retries_per_window": 7,
        "max_replacements_per_window": 2,
        "resume": False,
    }
    from desktop.backend.common.core_compat import unified_llm_contract
    if unified_llm_contract():
        expected["llm_media"] = expected.pop("llm_correction_media")
        expected.pop("llm_planning_media")
        expected["knowledge"] = "read"
        assert "llm_planning_media" not in kwargs
        assert "llm_correction_media" not in kwargs
    for key, value in expected.items():
        assert kwargs[key] == value
    assert kwargs["task_id"] == "task-1"
    assert result == {"rawSrt": str(tmp_path / "a-raw.srt")}
    assert (tmp_path / "a-raw.srt").read_text(encoding="utf-8") == "raw subtitle"
    assert not paths.metadata_json.exists()
    assert not paths.vocal_audio.exists()
    assert not paths.aligned_json.exists()
    assert "translatedSrt" not in result
    assert "finalSrt" not in result
    assert events[0].type == "started"
    assert events[-1].type == "completed"


def test_worker_applies_and_restores_one_run_model_routing(tmp_path: Path) -> None:
    from desktop.backend.common.core_compat import runtime_preferred

    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    private_output = tmp_path / "private" / "task-route"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    observed: dict[str, str] = {}
    before = runtime_preferred()

    def pipeline(_source: str, **_kwargs):
        observed.update(runtime_preferred())
        return paths

    run_request(
        TaskRequest(
            input=str(source),
            llm_model=["correction-text=correction-capable"],
        ),
        task_id="task-route",
        pipeline=pipeline,
        emit=lambda _event: None,
    )

    assert observed == {"correction-text": "correction-capable"}
    assert runtime_preferred() == before


def test_no_available_agent_preserves_raw_subtitles_and_marks_correction_skipped(
    tmp_path: Path, monkeypatch
) -> None:
    """Automatic source selection may keep a raw subtitle when none is ready."""
    from desktop.backend.settings.local_agents import COMMANDS_ENV

    monkeypatch.delenv("GEMINI_FREE", raising=False)
    monkeypatch.delenv("GEMINI_PAID", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv(COMMANDS_ENV, raising=False)
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    paths = _fake_paths(tmp_path)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    stages: list[str] = []
    events = []

    outputs = run_request(
        TaskRequest(input=str(source), stage="final-srt", llm_source="auto"),
        task_id="task-no-agent",
        pipeline=lambda _source, **kwargs: stages.append(kwargs["stage"]) or paths,
        emit=events.append,
    )

    assert stages == ["raw-srt"]
    assert "rawSrt" in outputs
    assert any(event.payload.get("skipped") for event in events)


def test_exhausted_agent_chain_preserves_raw_subtitles_and_marks_skip(
    tmp_path: Path, monkeypatch
) -> None:
    """RC6.13+: Pre-check validates agent executables exist before running.

    This test now mocks the health check to pass, then verifies that runtime
    quota exhaustion still falls back to raw subtitles gracefully.
    """
    from desktop.backend.settings.local_agents import COMMANDS_ENV
    from desktop.backend.worker.agent_health_check import AgentHealthReport, AgentStatus

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": ["dsh.exe"]}))

    # Mock agent health check to pass pre-check
    # Need to mock it in BOTH places it's used: agent_health_check module AND main module
    def mock_check_agent_health():
        return AgentHealthReport(
            statuses=(AgentStatus(tier="LOCAL_DSH", available=True),),
            any_available=True,
            source="agent",
        )

    monkeypatch.setattr(
        "desktop.backend.worker.agent_health_check.check_agent_health",
        mock_check_agent_health,
    )
    monkeypatch.setattr(
        "desktop.backend.worker.main.check_agent_health",
        mock_check_agent_health,
    )

    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    paths = _fake_paths(output.parent)
    paths.raw_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    stages: list[str] = []
    events = []

    def pipeline(_source, **kwargs):
        stages.append(kwargs["stage"])
        if kwargs["stage"] == "final-srt":
            error = RuntimeError("Agent quota exhausted")
            error._harness_route_decision = {"candidates": [
                {"decision": "attempted", "outcome": "failed", "failure_kind": "quota"},
            ]}
            raise error
        return paths

    outputs = run_request(
        TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="agent"),
        task_id="task-agent-exhausted",
        pipeline=pipeline,
        emit=events.append,
    )

    assert stages == ["final-srt", "raw-srt"]
    assert "rawSrt" in outputs and "finalSrt" not in outputs
    assert any(event.type == "stage" and event.payload.get("skipped") for event in events)
    assert any("Agent quota exhausted" in event.payload.get("message", "") for event in events)
    assert events[-1].payload["correction_skipped"]
    assert "Agent quota exhausted" in events[-1].payload["skip_reason"]


def test_exhausted_api_correction_preserves_raw_subtitles_and_marks_skip(
    tmp_path: Path, monkeypatch
) -> None:
    """API-sourced regression counterpart to
    test_exhausted_agent_chain_preserves_raw_subtitles_and_marks_skip: before
    this patch, `route.source == "agent"` gated the entire raw-subtitle
    fallback, so a plain API failure (no `_harness_route_decision`, no
    `CapabilityUnavailableError` -- API errors never carry those Agent-only
    attributes) fell straight to `raise` and aborted the task. It must now
    degrade the same way an Agent exhaustion does, provided the raw
    transcript already exists on disk.
    """

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv("GEMINI_FREE", "test-free-key")
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    paths = _fake_paths(output.parent)
    paths.raw_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    stages: list[str] = []
    events = []

    def pipeline(_source, **kwargs):
        stages.append(kwargs["stage"])
        if kwargs["stage"] == "final-srt":
            # A generic API failure: rate limit, revoked key, network error.
            # Deliberately has none of the `_harness_*` attributes an Agent
            # error carries, to prove the fallback no longer depends on them.
            error = RuntimeError("429 Too Many Requests")
            error.failure_kind = "rate_limit"
            raise error
        return paths

    outputs = run_request(
        TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="api"),
        task_id="task-api-exhausted",
        pipeline=pipeline,
        emit=events.append,
    )

    assert stages == ["final-srt", "raw-srt"]
    assert "rawSrt" in outputs and "finalSrt" not in outputs
    assert any(event.type == "stage" and event.payload.get("skipped") for event in events)
    assert any("429 Too Many Requests" in event.payload.get("message", "") for event in events)


def test_api_correction_failure_without_raw_subtitle_still_raises(
    tmp_path: Path, monkeypatch
) -> None:
    """Guardrail on the new fallback: if the pipeline never even produced a
    raw transcript (upstream stages themselves failed, not just correction),
    there is nothing to fall back to and the task must still fail loudly
    rather than silently reporting success with no output.
    """

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv("GEMINI_FREE", "test-free-key")
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    events = []

    def pipeline(_source, **kwargs):
        raise RuntimeError("429 Too Many Requests")  # no raw_srt ever written

    with pytest.raises(RuntimeError):
        run_request(
            TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="api"),
            task_id="task-api-no-raw",
            pipeline=pipeline,
            emit=events.append,
        )


def test_non_llm_failure_with_old_raw_subtitle_is_not_silently_skipped(
    tmp_path: Path, monkeypatch
) -> None:
    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv("GEMINI_FREE", "test-free-key")
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    raw = output.with_name("a-raw.srt")
    raw.parent.mkdir(parents=True)
    raw.write_text("previous raw", encoding="utf-8")

    def pipeline(_source, **_kwargs):
        raise OSError("disk is full")

    with pytest.raises(OSError, match="disk is full"):
        run_request(
            TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="api"),
            task_id="task-api-disk-failure", pipeline=pipeline, emit=lambda _event: None,
        )


def test_failed_knowledge_update_keeps_generated_final_subtitles(
    tmp_path: Path, monkeypatch
) -> None:
    """RC6.13+: Pre-check validates agent executables exist before running.

    This test now mocks the health check to pass, then verifies that a failed
    knowledge update doesn't discard the already-generated final subtitles.
    """
    from desktop.backend.settings.local_agents import COMMANDS_ENV
    from desktop.backend.worker.agent_health_check import AgentHealthReport, AgentStatus

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": ["dsh.exe"]}))

    # Mock agent health check to pass pre-check
    # Need to mock it in BOTH places it's used: agent_health_check module AND main module
    def mock_check_agent_health():
        return AgentHealthReport(
            statuses=(AgentStatus(tier="LOCAL_DSH", available=True),),
            any_available=True,
            source="agent",
        )

    monkeypatch.setattr(
        "desktop.backend.worker.agent_health_check.check_agent_health",
        mock_check_agent_health,
    )
    monkeypatch.setattr(
        "desktop.backend.worker.main.check_agent_health",
        mock_check_agent_health,
    )

    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    paths = _fake_paths(output.parent)
    paths.final_srt.parent.mkdir(parents=True)
    paths.final_srt.write_text("finished subtitle", encoding="utf-8")
    calls: list[str] = []
    events = []

    def _maybe_knowledge_update():
        raise RuntimeError("dsh: QUOTA: Insufficient Balance")

    def pipeline(_source, **kwargs):
        calls.append(kwargs["knowledge"])
        if kwargs["knowledge"] == "update":
            _maybe_knowledge_update()
        return paths

    outputs = run_request(
        TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="agent"),
        task_id="task-knowledge-failed",
        pipeline=pipeline,
        emit=events.append,
    )

    assert calls == ["update", "none"]
    assert Path(outputs["finalSrt"]).read_text(encoding="utf-8") == "finished subtitle"
    assert not any(event.payload.get("skipped") for event in events)
    assert any("知识库更新失败" in event.payload.get("message", "") for event in events)


def test_successful_agent_fallback_reports_failed_target_in_task_log(
    tmp_path: Path, monkeypatch
) -> None:
    """RC6.13+: Mock agent health check to pass pre-validation."""
    from desktop.backend.settings.local_agents import COMMANDS_ENV
    from desktop.backend.worker.agent_health_check import AgentHealthReport, AgentStatus

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": ["dsh.exe"]}))

    # Mock agent health check to pass pre-check
    def mock_check_agent_health():
        return AgentHealthReport(
            statuses=(AgentStatus(tier="LOCAL_DSH", available=True),),
            any_available=True,
            source="agent",
        )

    monkeypatch.setattr(
        "desktop.backend.worker.agent_health_check.check_agent_health",
        mock_check_agent_health,
    )
    monkeypatch.setattr(
        "desktop.backend.worker.main.check_agent_health",
        mock_check_agent_health,
    )

    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    paths = _fake_paths(output.parent)
    events = []

    def pipeline(_source, **_kwargs):
        paths.final_srt.parent.mkdir(parents=True)
        paths.final_srt.write_text("subtitle", encoding="utf-8")
        paths.task_artifact_dir.mkdir()
        record = {"payload": {
            "route_decision": {"candidates": [
                {"target_id": "local-dsh-first", "outcome": "failed", "failure_kind": "quota"},
                {"target_id": "local-dsh-next", "outcome": "success"},
            ]},
            "execution_attempts": [{
                "target_id": "local-dsh-first", "vendor_error": "QUOTA: Insufficient Balance"
            }],
        }}
        (paths.task_artifact_dir / "task-artifacts.jsonl").write_text(
            json.dumps(record) + "\n", encoding="utf-8"
        )
        return paths

    outputs = run_request(
        TaskRequest(input=str(source), output=str(output), stage="final-srt", llm_source="agent"),
        task_id="task-agent-fallback", pipeline=pipeline, emit=events.append,
    )

    assert "finalSrt" in outputs
    messages = [event.payload.get("message", "") for event in events]
    assert any("local-dsh-first" in message and "QUOTA: Insufficient Balance" in message
               for message in messages)
    assert not any("local-dsh-next 未能使用" in message for message in messages)


def test_agent_error_message_includes_bounded_capsule_stderr(tmp_path: Path, monkeypatch) -> None:
    from finesub.llm.agent import agent_paths

    capsule = tmp_path / "capsule"
    stderr = capsule / "events" / "stderr.log"
    stderr.parent.mkdir(parents=True)
    stderr.write_text("debug line\ndsh: QUOTA: Insufficient Balance\n", encoding="utf-8")
    monkeypatch.setattr(agent_paths, "resolve_evidence_locator", lambda locator: capsule)
    error = RuntimeError("dsh exited with status 1")
    error._harness_execution_attempts = [
        {"evidence_locator": {"episode_id": "capsule"}},
    ]

    message = _agent_error_message(error)
    assert "QUOTA: Insufficient Balance" in message
    assert "debug line" not in message

    error._harness_execution_attempts = [{"vendor_error": "dsh: QUOTA: Insufficient Balance"}]
    assert "QUOTA: Insufficient Balance" in _agent_error_message(error)


@pytest.mark.parametrize(
    ("stage", "attribute", "key"),
    [
        ("vocal", "vocal_audio", "vocalAudio"),
        ("aligned", "aligned_json", "alignedJson"),
        ("stable", "stable_json", "stableJson"),
    ],
)
def test_an_expert_stage_exposes_its_private_artifact(
    tmp_path: Path, stage: str, attribute: str, key: str
) -> None:
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    private_output = tmp_path / "private" / "task-1"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    generated = getattr(paths, attribute)
    generated.write_bytes(b"result")

    result = run_request(
        TaskRequest(input=str(source), stage=stage),
        task_id="task-1",
        pipeline=lambda source, **kwargs: paths,
        emit=lambda event: None,
    )

    assert result == {key: str(generated.resolve())}
    assert not (tmp_path / generated.name).exists()


def test_the_cpu_tier_with_an_explicit_cuda_is_refused(tmp_path: Path, monkeypatch) -> None:
    """The desktop answers this input the same way the CLI does.

    `--gpu-tier cpu` says "this run does not use the GPU" and `device: "cuda"`
    asks for it; there is no reading under which both hold, so honouring one
    silently is the next silent misconfiguration. The check is reachable here
    only because `device` can be `None`: with a default of `"cuda"` the worker
    could not tell a choice from a default and would reject a bare `cpu` tier.
    """

    # The core's hardware module imports torch, which a desktop build test does not need.
    monkeypatch.setitem(sys.modules, "finesub.speech.runtime.device", SimpleNamespace(is_gpu_device=lambda device: device in {"cuda", "xpu"}))
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    calls: list[str] = []

    def never(source, **kwargs):
        calls.append(source)
        raise AssertionError("the pipeline must not start")

    with pytest.raises(ValueError, match="does not use the GPU"):
        run_request(
            TaskRequest(input=str(source_file), gpu_tier="cpu", device="cuda"),
            task_id="task-1",
            pipeline=never,
            emit=lambda event: None,
        )
    assert calls == []


def test_the_cpu_tier_alone_is_not_a_contradiction(tmp_path: Path) -> None:
    """The half that must keep working: a bare `cpu` tier sends no device."""

    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    seen: list[dict[str, object]] = []
    private_output = tmp_path / "private" / "task-1"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")

    run_request(
        TaskRequest(input=str(source_file), gpu_tier="cpu"),
        task_id="task-1",
        pipeline=lambda source, **kwargs: (seen.append(kwargs) or paths),
        emit=lambda event: None,
    )

    assert seen[0]["gpu_tier"] == "cpu"
    assert seen[0]["device"] is None


def test_the_only_stage_reported_is_the_one_the_pipeline_entered(
    tmp_path: Path,
) -> None:
    # The worker used to announce the *requested* stage the moment the task
    # started, which the progress list read as "everything before it is done":
    # asking for raw-srt ticked separation, ASR and stabilization instantly and
    # then never moved again. Nothing may be reported until the pipeline says
    # where it is.
    events = []
    paths = _fake_paths(tmp_path / "private")
    paths.raw_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")

    def pipeline(source: str, **kwargs: object) -> object:
        # The pipeline reads the reporter the worker bound for it rather than
        # taking a callback parameter.
        reporter = current_reporter()
        reporter.planned(["vocal", "aligned", "stable", "raw-srt"])
        reporter.stage_started("vocal", reused=True)
        reporter.stage_started("aligned")
        reporter.stage_started("stable")
        reporter.stage_started("raw-srt")
        return paths

    run_request(
        TaskRequest(input=str(source_file)),
        task_id="task-stages",
        pipeline=pipeline,
        emit=events.append,
    )

    stages = [
        (event.payload["stage"], event.payload["reused"])
        for event in events
        if event.type == "stage"
    ]
    assert stages == [
        ("vocal", True),
        ("aligned", False),
        ("stable", False),
        ("raw-srt", False),
    ]
    assert events[0].type == "started"
    assert next(event for event in events if event.type == "stage").payload["stage"] == "vocal"


def test_worker_keeps_private_artifacts_when_pipeline_fails(tmp_path: Path) -> None:
    events = []
    paths = _fake_paths(tmp_path / "private")
    paths.raw_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("partial", encoding="utf-8")

    def fail_after_partial(source: str, **kwargs: object) -> object:
        raise RuntimeError("translation failed")

    try:
        run_request(
            TaskRequest(input=str(tmp_path / "a.wav")),
            task_id="task-partial",
            pipeline=fail_after_partial,
            emit=events.append,
        )
    except RuntimeError:
        pass

    assert paths.raw_srt.exists()


def test_worker_emits_failed_event_before_reraising(tmp_path: Path) -> None:
    events = []

    try:
        run_request(
            TaskRequest(input=str(tmp_path / "a.wav")),
            task_id="task-2",
            pipeline=lambda source, **kwargs: (_ for _ in ()).throw(
                RuntimeError("GPU unavailable")
            ),
            emit=events.append,
        )
    except RuntimeError:
        pass
    else:
        raise AssertionError("run_request should re-raise pipeline failures")

    assert events[-1].type == "failed"
    assert events[-1].payload["message"] == "GPU unavailable"


def _run_with(request: TaskRequest, tmp_path: Path) -> SimpleNamespace:
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    private_output = tmp_path / "private" / "task-1"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    paths.metadata_json.write_text("{}", encoding="utf-8")
    paths.vocal_audio.write_bytes(b"vocal")
    paths.aligned_json.write_text("{}", encoding="utf-8")
    paths.stable_json.write_text("{}", encoding="utf-8")
    paths.task_artifact_dir.mkdir()
    (paths.task_artifact_dir / "session.json").write_text("{}", encoding="utf-8")

    run_request(
        request.model_copy(update={"input": str(source_file)}),
        task_id="task-1",
        pipeline=lambda source, **kwargs: paths,
        emit=lambda event: None,
    )
    return paths


def test_intermediate_artifacts_survive_by_default(tmp_path: Path) -> None:
    # Deleting them was the old default. It made every rerun redo separation
    # and recognition, and left a standalone correction pass with no input.
    paths = _run_with(TaskRequest(input="placeholder"), tmp_path)

    assert paths.stable_json.exists()
    assert paths.aligned_json.exists()
    assert paths.vocal_audio.exists()
    assert paths.metadata_json.exists()
    assert paths.task_artifact_dir.is_dir()


def test_cleanup_keeps_what_a_rerun_needs(tmp_path: Path, monkeypatch) -> None:
    # stable.json survives even here: it is what every later stage reads, and it
    # is tiny next to the vocal audio, which is what actually fills a disk.
    monkeypatch.setenv("FINESUB_TASKS_ROOT", str(tmp_path / "private"))
    paths = _run_with(
        TaskRequest(input="placeholder", cleanup_intermediate=True), tmp_path
    )

    assert paths.stable_json.exists()
    assert not paths.vocal_audio.exists()
    assert not paths.aligned_json.exists()
    assert not paths.metadata_json.exists()
    diagnostic = (paths.final_srt.parent / "task-diagnostics.log").read_text(encoding="utf-8")
    assert '"action": "before_cleanup"' in diagnostic and '"vocal_audio": 5' in diagnostic
    assert "raw subtitle" not in diagnostic


def test_cleanup_removes_the_llm_checkpoints(tmp_path: Path) -> None:
    # They exist to survive a failure, and cleanup only runs when the task
    # finished. Keeping them left the biggest remaining directory on disk for a
    # resume that can no longer happen.
    paths = _run_with(
        TaskRequest(input="placeholder", cleanup_intermediate=True), tmp_path
    )

    assert not paths.task_artifact_dir.exists()


def test_a_task_that_cannot_be_tidied_is_still_a_finished_task(
    tmp_path: Path, monkeypatch
) -> None:
    # Cleanup runs after the subtitle is published, inside the block that marks
    # a task failed. One open handle -- an antivirus scan, an editor holding an
    # artifact -- must not turn a finished task into a failed one.
    from finesub_bootstrap import artifacts

    def _refuse(path: Path) -> None:
        raise PermissionError(f"{path} is in use")

    monkeypatch.setattr(artifacts, "remove_tree", _refuse)

    events = []
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    private_output = tmp_path / "private" / "task-1"
    private_output.mkdir(parents=True)
    paths = _fake_paths(private_output)
    paths.raw_srt.write_text("raw subtitle", encoding="utf-8")
    paths.task_artifact_dir.mkdir()

    outputs = run_request(
        TaskRequest(
            input=str(source_file), cleanup_intermediate=True
        ),
        task_id="task-1",
        pipeline=lambda source, **kwargs: paths,
        emit=events.append,
    )

    assert events[-1].type == "completed"
    assert outputs
    assert paths.task_artifact_dir.is_dir()


def test_a_failed_task_keeps_everything_it_can_resume_from(tmp_path: Path) -> None:
    # The point of the switch being "clean up when finished": a run that dies
    # part way must still find its checkpoints and its separated audio.
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    paths = _fake_paths(tmp_path / "run")
    paths.final_srt.parent.mkdir(parents=True)
    paths.vocal_audio.write_bytes(b"vocal")
    paths.stable_json.write_text("{}", encoding="utf-8")
    paths.task_artifact_dir.mkdir()
    (paths.task_artifact_dir / "session-checkpoints.jsonl").write_text(
        "{}", encoding="utf-8"
    )

    def failing_pipeline(source: str, **kwargs: object):
        raise RuntimeError("the LLM stage died")

    import pytest

    with pytest.raises(RuntimeError):
        run_request(
            TaskRequest(
                input=str(source_file),
                stage="final-srt",
                cleanup_intermediate=True,
            ),
            task_id="task-1",
            pipeline=failing_pipeline,
            emit=lambda event: None,
        )

    assert paths.vocal_audio.exists()
    assert paths.stable_json.exists()
    assert (paths.task_artifact_dir / "session-checkpoints.jsonl").exists()


def test_name_becomes_the_output_stem_without_moving_the_run_directory(
    tmp_path: Path,
) -> None:
    calls: list[dict[str, object]] = []
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    paths = _fake_paths(tmp_path / "run")
    paths.final_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw", encoding="utf-8")

    run_request(
        TaskRequest(input=str(source_file), name="my-clip"),
        task_id="task-1",
        pipeline=lambda source, **kwargs: (calls.append(kwargs) or paths),
        emit=lambda event: None,
    )

    # The CLI's --name contract: out/<name>/<name>.srt.
    assert calls[0]["output_path"] == str(Path("out") / "my-clip" / "my-clip.srt")


def test_an_explicit_output_path_still_wins_over_name(tmp_path: Path) -> None:
    calls: list[dict[str, object]] = []
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    paths = _fake_paths(tmp_path / "run")
    paths.final_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw", encoding="utf-8")

    run_request(
        TaskRequest(
            input=str(source_file),
            name="my-clip",
            output=str(tmp_path / "explicit.srt"),
        ),
        task_id="task-1",
        pipeline=lambda source, **kwargs: (calls.append(kwargs) or paths),
        emit=lambda event: None,
    )

    assert calls[0]["output_path"] == str(tmp_path / "explicit.srt")


def test_a_name_with_a_separator_is_rejected() -> None:
    import pytest

    with pytest.raises(ValueError):
        TaskRequest(input="a.wav", name="../escape")
    with pytest.raises(ValueError):
        TaskRequest(input="a.wav", name="nested/name")


def test_unnamed_final_subtitle_uses_source_filename(tmp_path: Path) -> None:
    from desktop.backend.worker.main import _publish_output

    source = tmp_path / "原文件名.mp4"
    source.write_bytes(b"video")
    paths = _fake_paths(tmp_path / "run")
    paths.final_srt.parent.mkdir(parents=True)
    paths.final_srt.write_text("subtitle", encoding="utf-8")

    result = _publish_output(paths, TaskRequest(input=str(source), stage="final-srt"), task_id="task-default-name")

    assert result == {"finalSrt": str(tmp_path / "原文件名.srt")}
    assert (tmp_path / "原文件名.srt").read_text(encoding="utf-8") == "subtitle"


def _publish_beside(source_file: Path, *, task_id: str, run_dir: Path) -> dict[str, str]:
    paths = _fake_paths(run_dir)
    paths.final_srt.parent.mkdir(parents=True, exist_ok=True)
    paths.raw_srt.write_text(f"subtitle from {task_id}", encoding="utf-8")
    return run_request(
        TaskRequest(input=str(source_file)),
        task_id=task_id,
        pipeline=lambda source, **kwargs: paths,
        emit=lambda event: None,
    )


def _record_outputs(outputs: dict[str, str], *, task_id: str) -> None:
    """File `outputs` in the shared index, the way a finished task does."""

    from finesub_bootstrap import task_index
    from finesub_bootstrap.paths import default_data_root, load_app_paths

    data_root = default_data_root()
    app_paths = load_app_paths(data_root, data_root=data_root)
    task_index.merge_write(
        app_paths.user_data / "tasks.json",
        [{"task_id": task_id, "outputs": outputs}],
        app_paths.tasks,
    )


def test_a_subtitle_we_never_wrote_is_not_overwritten(tmp_path: Path) -> None:
    # The user's own `a-raw.srt` beside their video: hand-made, or another
    # tool's. Publishing over it destroys work the app never produced.
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    stranger = tmp_path / "a-raw.srt"
    stranger.write_text("hand made", encoding="utf-8")

    outputs = _publish_beside(source_file, task_id="task-1", run_dir=tmp_path / "run")

    assert stranger.read_text(encoding="utf-8") == "hand made"
    assert outputs == {"rawSrt": str(tmp_path / "a-raw.finesub.srt")}
    assert (tmp_path / "a-raw.finesub.srt").is_file()


def test_a_rerun_replaces_the_subtitle_the_last_run_published(tmp_path: Path) -> None:
    # Same file, new task id. Treating our own output as a stranger's would
    # leave one video with a folder of near-identical subtitles.
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")

    first = _publish_beside(source_file, task_id="task-1", run_dir=tmp_path / "run-1")
    _record_outputs(first, task_id="task-1")
    second = _publish_beside(source_file, task_id="task-2", run_dir=tmp_path / "run-2")

    assert second == first
    assert (
        Path(second["rawSrt"]).read_text(encoding="utf-8")
        == "subtitle from task-2"
    )
    assert not (tmp_path / "a-raw.finesub.srt").exists()


def test_a_same_size_user_edit_is_not_overwritten(tmp_path: Path) -> None:
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    first = _publish_beside(source_file, task_id="task-1", run_dir=tmp_path / "run-1")
    _record_outputs(first, task_id="task-1")
    original = Path(first["rawSrt"])
    original.write_text("manual subtitle!!!!!", encoding="utf-8")
    assert original.stat().st_size == len("subtitle from task-1".encode("utf-8"))

    second = _publish_beside(source_file, task_id="task-2", run_dir=tmp_path / "run-2")

    assert original.read_text(encoding="utf-8") == "manual subtitle!!!!!"
    assert Path(second["rawSrt"]) != original
    assert Path(second["rawSrt"]).read_text(encoding="utf-8") == "subtitle from task-2"


def test_same_stem_different_media_does_not_claim_subtitle(tmp_path: Path) -> None:
    first_media = tmp_path / "a.wav"
    second_media = tmp_path / "a.mp4"
    first_media.write_bytes(b"first media")
    second_media.write_bytes(b"second media")
    first = _publish_beside(first_media, task_id="task-1", run_dir=tmp_path / "run-1")
    _record_outputs(first, task_id="task-1")

    second = _publish_beside(second_media, task_id="task-2", run_dir=tmp_path / "run-2")

    assert Path(first["rawSrt"]).read_text(encoding="utf-8") == "subtitle from task-1"
    assert Path(second["rawSrt"]) != Path(first["rawSrt"])
    assert Path(second["rawSrt"]).read_text(encoding="utf-8") == "subtitle from task-2"


def test_a_second_stranger_pushes_the_serial_along(tmp_path: Path) -> None:
    source_file = tmp_path / "a.wav"
    source_file.write_bytes(b"audio")
    (tmp_path / "a-raw.srt").write_text("hand made", encoding="utf-8")
    (tmp_path / "a-raw.finesub.srt").write_text("also theirs", encoding="utf-8")

    outputs = _publish_beside(source_file, task_id="task-1", run_dir=tmp_path / "run")

    assert outputs == {"rawSrt": str(tmp_path / "a-raw.finesub.2.srt")}
    assert (tmp_path / "a-raw.finesub.srt").read_text(encoding="utf-8") == "also theirs"


@pytest.mark.parametrize(
    ("title", "expected"),
    [("  日本語：字幕 / Part 1  ", "日本語：字幕 _ Part 1"), ("CON.txt", "2026-11-23_09-08-07"),
     (".../<>", "2026-11-23_09-08-07"), (None, "2026-11-23_09-08-07")],
)
def test_url_subtitle_uses_title_or_local_time_without_moving_artifact(tmp_path, monkeypatch, title, expected):
    from datetime import datetime
    from os import utime

    from finesub import paths as core_paths
    from finesub.media.source import record_video_info
    from desktop.backend.worker import main as worker_main

    monkeypatch.setattr(core_paths, "resolve_reference_data_root", lambda: tmp_path)
    monkeypatch.setattr(worker_main, "_published_metadata_path", lambda: None)
    url = "https://example.test/watch?v=1"
    if title is not None:
        record_video_info(url, title, tmp_path)
    paths = _fake_paths(tmp_path / "run")
    paths.final_srt.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw", encoding="utf-8")
    when = datetime(2026, 11, 23, 9, 8, 7).timestamp()
    utime(paths.raw_srt, (when, when))

    outputs = run_request(
        TaskRequest(input=url),
        task_id="task-url",
        pipeline=lambda source, **kwargs: paths,
        emit=lambda event: None,
    )

    deliverable = paths.raw_srt.with_name(f"{expected}-raw.srt")
    assert outputs == {"rawSrt": str(deliverable)}
    assert paths.raw_srt.read_text(encoding="utf-8") == deliverable.read_text(encoding="utf-8") == "raw"


def test_url_title_never_clobbers_a_custom_name_or_an_existing_file(tmp_path, monkeypatch):
    from finesub import paths as core_paths
    from finesub.media.source import record_video_info
    from finesub_bootstrap.task_output import task_stem
    from desktop.backend.worker import main as worker_main

    monkeypatch.setattr(core_paths, "resolve_reference_data_root", lambda: tmp_path)
    monkeypatch.setattr(worker_main, "_published_metadata_path", lambda: None)
    monkeypatch.setattr(worker_main, "_claimed_outputs", lambda: {})
    url = "https://example.test/watch?v=1"
    record_video_info(url, "Video title", tmp_path)
    paths = _fake_paths(tmp_path)
    paths.raw_srt.write_text("raw", encoding="utf-8")
    reserved = tmp_path / "Video title-raw.srt"
    reserved.write_text("hand-edited", encoding="utf-8")
    for request in (TaskRequest(input=url, name="My subtitles"),
                    TaskRequest(input=url, output=str(tmp_path / "custom.srt"))):
        assert worker_main._publish_primary_output(paths, request, task_id="custom") == {"rawSrt": str(paths.raw_srt)}
    inferred = TaskRequest(input=url, output=str(tmp_path / f"{task_stem(source=url)}.srt"))
    outputs = worker_main._publish_primary_output(paths, inferred, task_id="auto")
    assert outputs == {"rawSrt": str(tmp_path / "Video title-raw.finesub.srt")}
    assert reserved.read_text(encoding="utf-8") == "hand-edited"
