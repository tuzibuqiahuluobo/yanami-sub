from __future__ import annotations

from pathlib import Path
import sys
import json
from types import SimpleNamespace

from finesub.scheduler import BatchItem, ItemResult
from desktop.backend.common.core_compat import runtime_preferred

from desktop.backend.batches.protocol import BatchWorkerEvent
from desktop.backend.common.models import BatchRequest
from desktop.backend.common.core_compat import unified_llm_contract
from desktop.backend.worker import batch_main


def test_item_progress_survives_same_basename_and_omits_debug(tmp_path):
    request = BatchRequest.model_validate({"items": [{"input": f"{n}/clip.wav"} for n in (1, 2)]})
    events = []

    def scheduler(items, *, item_reporter, **kwargs):
        for item in reversed(items):
            reporter = item_reporter(item.label)
            reporter.debug("private")
            reporter.progress("translated-srt", completed=2, total=5, unit="windows")
        return [ItemResult(label=item.label, status="queued") for item in items]

    batch_main.run_batch_request(request, batch_id="same", batch_root=tmp_path, emit=events.append,
        build_item=lambda *_args, **_kwargs: BatchItem(label="clip.wav", stages={}),
        claims=object(), run_batch=scheduler, default_pipeline_paths=lambda *_a, **_kw: None)
    logs = [e.payload for e in events if "activity" in e.payload]
    assert [e["index"] for e in logs] == [1, 0]
    assert logs[0]["activity"]["payload"]["unit"] == "windows"


def test_raw_fallback_is_still_marked_after_loading_published_outputs(tmp_path):
    from finesub.scheduler import BatchItem

    raw = tmp_path / "existing-raw.srt"
    raw.write_text("raw", encoding="utf-8")
    (tmp_path / "published.json").write_text(json.dumps({"0": {"rawSrt": str(raw)}}), encoding="utf-8")
    request = BatchRequest.model_validate({"items": [{"input": "fixture.wav", "stage": "final-srt"}]})

    def scheduler(items, *, publish, **_kwargs):
        results = [ItemResult(label="fixture", status="done")]
        publish(items, results)
        return results

    result, = batch_main.run_batch_request(request, batch_id="fallback-resumed", batch_root=tmp_path,
        emit=lambda _: None, build_item=lambda *_args, **_kwargs: BatchItem(label="fixture", stages={}),
        claims=object(), run_batch=scheduler, default_pipeline_paths=lambda *_a, **_kw: None)
    assert result.correction_skipped
    assert result.outputs == {"rawSrt": str(raw)}


def test_batch_download_only_overrides_the_selected_row(monkeypatch, tmp_path):
    # No torch in the launcher test environment; only exercise URL handoff.
    monkeypatch.setattr("finesub.pipeline._refuse_local_asr_that_cannot_run", lambda *a: None)
    monkeypatch.setattr("finesub.speech.recognition.asr_backend.resolve_backend", lambda *a, **kw: "ct2")
    from finesub.pipeline import build_item, OutputClaims
    from desktop.backend.worker import media_tools

    selected, automatic = "https://example.test/watch?v=AbC", "https://example.test/watch?v=xyz"
    selected_path = tmp_path / "chosen.mp4"
    seen = []
    monkeypatch.setattr(media_tools, "download_selected_video",
                        lambda url, choice, folder: (seen.append((url, choice.format_id, folder)) or selected_path))
    request = BatchRequest.model_validate({"items": [
        {"input": selected, "output": str(tmp_path / "one" / "custom.srt"), "asr_context": "off",
         "link_format": {"container": "mp4", "format_id": "399"}},
        {"input": automatic, "output": str(tmp_path / "two" / "auto.srt"), "asr_context": "off"},
    ]})

    def scheduler(items, **_kwargs):
        result = items[0].stages["download"](None)
        assert result["audio"] == str(selected_path)
        assert result["output"] == request.items[0].output
        assert selected in result["extra_info"]
        assert items[1].stages["download"].__name__ == "_download"
        return [ItemResult(label=item.label) for item in items]

    batch_main.run_batch_request(request, batch_id="formats", batch_root=tmp_path, emit=lambda _: None,
        build_item=build_item, claims=OutputClaims(), run_batch=scheduler)
    assert seen == [(selected, "399", tmp_path / "one")]


def test_batch_url_publishes_titled_subtitle_in_its_item_directory(monkeypatch, tmp_path):
    from finesub import paths as core_paths
    from finesub.media.source import record_video_info
    from finesub.stages import default_pipeline_paths
    from finesub_bootstrap.task_output import task_stem
    from desktop.backend.worker import main as worker_main

    monkeypatch.setattr(core_paths, "resolve_reference_data_root", lambda: tmp_path)
    monkeypatch.setattr(worker_main, "_published_metadata_path", lambda: None)
    root = tmp_path / "batch"
    url = "https://example.test/watch?v=9"
    record_video_info(url, "批处理视频", tmp_path)
    output = root / "001" / f"{task_stem(source=url)}.srt"
    request = BatchRequest.model_validate({"items": [{"input": url, "output": str(output)}]})
    paths = default_pipeline_paths("downloaded.mp4", output)
    output.parent.mkdir(parents=True)
    paths.raw_srt.write_text("raw", encoding="utf-8")

    def run_batch(items, *, publish, **_kwargs):
        results = [ItemResult(label=item.label, status="done", payload=item.payload) for item in items]
        publish(items, results)
        return results

    result, = batch_main.run_batch_request(
        request, batch_id="naming", batch_root=root, emit=lambda _: None, claims=object(),
        build_item=lambda options, **_: BatchItem(label="link", stages={},
            payload={"audio": "downloaded.mp4", "output": options["output"]}),
        run_batch=run_batch, default_pipeline_paths=default_pipeline_paths,
    )
    assert result.outputs == {"rawSrt": str(output.with_name("批处理视频-raw.srt"))}
    assert paths.raw_srt.is_file()


def test_manual_batch_adapts_media_for_every_item(monkeypatch, tmp_path):
    from finesub.config import clear_config_cache
    from finesub.llm.routing.model_routes import default_model_routes
    config = tmp_path / "config.toml"
    config.write_text('[llm]\nexecution_policy = "agent-only"\n', encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    clear_config_cache(); default_model_routes.cache_clear()
    inputs = [tmp_path / "a.wav", tmp_path / "b.wav"]
    for path in inputs:
        path.write_bytes(b"audio")
    request = BatchRequest.model_validate({"items": [
        {"input": str(path), "stage": "final-srt", "llm_source": "manual",
         "llm_model": ["codebuddy-capable" if unified_llm_contract() else "workbuddy-capable"], "llm_media": "audio"}
        for path in inputs
    ]})
    seen = []

    def build(options, *, claims):
        seen.append(options)
        return BatchItem(label=Path(options["source"]).name, stages={}, payload={})

    try:
        batch_main.run_batch_request(
            request, batch_id="manual", batch_root=tmp_path / "batch", emit=lambda _: None,
            build_item=build,
            run_batch=lambda items, **kwargs: [ItemResult(label=item.label, status="done", payload={}) for item in items],
            default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(final_srt=tmp_path / "out.srt"),
            claims=object(),
        )
        assert len(seen) == 2
        if unified_llm_contract():
            assert all(row["llm_media"] == "text" for row in seen)
            assert all("llm_correction_media" not in row and "llm_planning_media" not in row for row in seen)
        else:
            assert all(row["llm_correction_media"] == row["llm_planning_media"] == "text" for row in seen)
    finally:
        clear_config_cache(); default_model_routes.cache_clear()


def test_batch_worker_uses_core_scheduler_and_isolates_a_bad_item(
    monkeypatch, tmp_path: Path
) -> None:
    monkeypatch.setitem(sys.modules, "finesub.pipeline", None)
    good = tmp_path / "good.wav"
    bad = tmp_path / "missing.wav"
    good.write_bytes(b"audio")
    request = BatchRequest.model_validate(
        {
            "items": [
                {
                    "input": str(good),
                    "llm_model": ["correction-text=correction-capable"],
                },
                {
                    "input": str(bad),
                    "llm_model": ["correction-text=correction-capable"],
                },
            ],
            "workers": {"download": 3, "asr": 1, "llm": 2},
            "retry_failed": 2,
        }
    )
    scheduler_calls: list[dict] = []
    built_options: list[dict] = []
    route_seen: dict[str, str] = {}
    published_file = tmp_path / "good-raw.srt"

    def build_item(options, *, claims):
        built_options.append(options)
        if options["source"] == str(bad):
            raise FileNotFoundError(str(bad))
        return BatchItem(
            label=good.name,
            stages={},
            payload={"audio": good, "output": options.get("output")},
            row=options,
        )

    def run_batch(items, **kwargs):
        route_seen.update(runtime_preferred())
        scheduler_calls.append(kwargs)
        results = [ItemResult(label=items[0].label, status="done", payload=items[0].payload)]
        failed = ItemResult(label=items[1].label, status="failed")
        failed.error = "FileNotFoundError: missing.wav"
        results.append(failed)
        kwargs["publish"](items, results)
        return results

    def publish_output(*_args, **_kwargs):
        published_file.write_text("subtitle", encoding="utf-8")
        return {"rawSrt": str(published_file)}

    monkeypatch.setattr(batch_main, "_publish_output", publish_output)
    events: list[BatchWorkerEvent] = []

    final = batch_main.run_batch_request(
        request,
        batch_id="batch-test",
        batch_root=tmp_path / "batch",
        emit=events.append,
        build_item=build_item,
        run_batch=run_batch,
        default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(
            final_srt=tmp_path / "internal.srt"
        ),
        claims=object(),
    )

    assert [item.state for item in final] == ["done", "failed"]
    assert final[0].outputs == {"rawSrt": str(published_file)}
    assert scheduler_calls[0]["workers"] == {"download": 3, "asr": 1, "llm": 2}
    assert scheduler_calls[0]["retry_failed"] == 2
    assert all("llm_model" not in options for options in built_options)
    assert all("llm_source" not in options for options in built_options)
    assert all("llm_agent" not in options for options in built_options)
    assert route_seen == {"correction-text": "correction-capable"}
    assert scheduler_calls[0]["status_path"] == tmp_path / "batch" / "batch-status.jsonl"
    assert events[-1].type == "completed"


def test_batch_worker_reuses_a_still_present_published_output(
    monkeypatch, tmp_path: Path
) -> None:
    source = tmp_path / "source.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "source-raw.srt"
    output.write_text("existing", encoding="utf-8")
    batch_root = tmp_path / "batch"
    batch_root.mkdir()
    (batch_root / "published.json").write_text(
        '{"0":{"rawSrt":"' + str(output).replace("\\", "\\\\") + '"}}',
        encoding="utf-8",
    )
    request = BatchRequest.model_validate({"items": [{"input": str(source)}]})

    def build_item(options, *, claims):
        return BatchItem(
            label=source.name,
            stages={},
            payload={"audio": source, "output": options.get("output")},
        )

    def run_batch(items, **kwargs):
        results = [ItemResult(label=items[0].label, status="done", payload=items[0].payload)]
        kwargs["publish"](items, results)
        return results

    publish_calls: list[object] = []
    monkeypatch.setattr(
        batch_main,
        "_publish_output",
        lambda *_args, **_kwargs: publish_calls.append(object()),
    )

    final = batch_main.run_batch_request(
        request,
        batch_id="batch-test",
        batch_root=batch_root,
        emit=lambda _event: None,
        build_item=build_item,
        run_batch=run_batch,
        default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(
            final_srt=tmp_path / "internal.srt"
        ),
        claims=object(),
    )

    assert publish_calls == []
    assert final[0].outputs == {"rawSrt": str(output)}


def test_batch_without_agent_runs_raw_and_marks_partial_result(
    monkeypatch, tmp_path: Path
) -> None:
    from desktop.backend.settings.local_agents import COMMANDS_ENV

    monkeypatch.delenv("GEMINI_FREE", raising=False)
    monkeypatch.delenv(COMMANDS_ENV, raising=False)
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    request = BatchRequest.model_validate({"items": [{
        "input": str(source), "output": str(output),
        "stage": "final-srt", "llm_source": "auto",
    }]})
    built: list[dict] = []
    events: list[BatchWorkerEvent] = []
    published = tmp_path / "published-raw.srt"
    published.write_text("raw", encoding="utf-8")

    def build_item(options, *, claims):
        built.append(options)
        return BatchItem(
            label=source.name, stages={},
            payload={"audio": source, "output": output},
        )

    def run_batch(items, **kwargs):
        results = [ItemResult(label=items[0].label, status="done", payload=items[0].payload)]
        kwargs["publish"](items, results)
        return results

    monkeypatch.setattr(batch_main, "_publish_output", lambda paths, item, **kwargs: (
        {"rawSrt": str(published)} if item.stage == "raw-srt" else {}
    ))
    final = batch_main.run_batch_request(
        request, batch_id="batch-auto", batch_root=tmp_path / "batch",
        emit=events.append, build_item=build_item, run_batch=run_batch,
        default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(final_srt=output),
        claims=object(),
    )

    assert built[0]["stage"] == "raw-srt"
    assert final[0].state == "done"
    assert final[0].correction_skipped
    assert final[0].outputs == {"rawSrt": str(published)}
    assert final[0].skip_reason


def test_batch_exhausted_agent_keeps_raw_output(
    monkeypatch, tmp_path: Path
) -> None:
    from desktop.backend.settings.local_agents import COMMANDS_ENV

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": ["dsh.exe"]}))
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    output.parent.mkdir()
    output.with_name("a-raw.srt").write_text("raw", encoding="utf-8")
    request = BatchRequest.model_validate({"items": [{
        "input": str(source), "output": str(output),
        "stage": "final-srt", "llm_source": "agent",
    }]})
    events: list[BatchWorkerEvent] = []
    published = tmp_path / "published-raw.srt"
    published.write_text("raw", encoding="utf-8")

    def fail_agent(payload):
        error = RuntimeError("Agent quota exhausted")
        error._harness_route_decision = {"candidates": [
            {"decision": "attempted", "outcome": "failed", "failure_kind": "quota"},
        ]}
        raise error

    def build_item(options, *, claims):
        return BatchItem(
            label=source.name, stages={"llm": fail_agent},
            payload={"audio": source, "output": output},
        )

    def run_batch(items, **kwargs):
        payload = items[0].stages["llm"](items[0].payload)
        results = [ItemResult(label=items[0].label, status="done", payload=payload)]
        kwargs["publish"](items, results)
        return results

    monkeypatch.setattr(batch_main, "_publish_output", lambda paths, item, **kwargs: (
        {"rawSrt": str(published)} if item.stage == "raw-srt" else {}
    ))
    final = batch_main.run_batch_request(
        request, batch_id="batch-agent", batch_root=tmp_path / "batch",
        emit=events.append, build_item=build_item, run_batch=run_batch,
        default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(final_srt=output),
        claims=object(),
    )

    assert final[0].correction_skipped
    assert final[0].outputs == {"rawSrt": str(published)}
    assert any("Agent quota exhausted" in event.payload.get("message", "") for event in events)


def test_batch_successful_agent_fallback_reports_failed_target(
    monkeypatch, tmp_path: Path
) -> None:
    from desktop.backend.settings.local_agents import COMMANDS_ENV

    config = tmp_path / "config.toml"
    config.write_text("[llm]\n", encoding="utf-8")
    monkeypatch.setenv("FINESUB_CONFIG_FILE", str(config))
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": ["dsh.exe"]}))
    source = tmp_path / "a.wav"
    source.write_bytes(b"audio")
    output = tmp_path / "run" / "a.srt"
    artifact_log = output.parent / "a.llm-artifacts" / "task-artifacts.jsonl"
    request = BatchRequest.model_validate({"items": [{
        "input": str(source), "output": str(output),
        "stage": "final-srt", "llm_source": "agent",
    }]})
    events: list[BatchWorkerEvent] = []

    def succeed_after_fallback(payload):
        artifact_log.parent.mkdir(parents=True)
        artifact_log.write_text(json.dumps({"payload": {
            "route_decision": {"candidates": [
                {"target_id": "local-dsh-first", "outcome": "failed", "failure_kind": "quota"},
                {"target_id": "local-dsh-next", "outcome": "success"},
            ]},
            "execution_attempts": [{
                "target_id": "local-dsh-first", "vendor_error": "QUOTA: Insufficient Balance"
            }],
        }}) + "\n", encoding="utf-8")
        return payload

    def build_item(options, *, claims):
        return BatchItem(
            label=source.name, stages={"llm": succeed_after_fallback},
            payload={"audio": source, "output": output},
        )

    def run_batch(items, **kwargs):
        payload = items[0].stages["llm"](items[0].payload)
        results = [ItemResult(label=items[0].label, status="done", payload=payload)]
        kwargs["publish"](items, results)
        return results

    monkeypatch.setattr(batch_main, "_publish_output", lambda paths, item, **kwargs: (
        {"finalSrt": str(output)}
    ))
    final = batch_main.run_batch_request(
        request, batch_id="batch-fallback", batch_root=tmp_path / "batch",
        emit=events.append, build_item=build_item, run_batch=run_batch,
        default_pipeline_paths=lambda *_args, **_kwargs: SimpleNamespace(final_srt=output),
        claims=object(),
    )

    assert final[0].state == "done"
    assert not final[0].correction_skipped
    assert any("local-dsh-first" in event.payload.get("message", "")
               and "QUOTA: Insufficient Balance" in event.payload.get("message", "")
               for event in events)

def test_resume_seven_items_only_builds_missing_last_item(tmp_path):
    published = {}
    for i in range(6):
        output = tmp_path / f"{i}.srt"
        output.write_text("existing", encoding="utf8")
        published[str(i)] = {"finalSrt": str(output)}
    (tmp_path / "published.json").write_text(json.dumps(published), encoding="utf8")
    request = BatchRequest.model_validate({"items": [
        {"input": f"{i}.wav", "stage": "final-srt"} for i in range(7)
    ]})
    built = []

    def build(options, **kwargs):
        built.append(options["source"])
        return BatchItem(label="last", stages={})

    def scheduler(items, *, publish, **kwargs):
        assert len(items) == 7 and all(not item.stages for item in items[:6])
        results = [ItemResult(label=item.label) for item in items]
        publish(items, results)
        return results

    final = batch_main.run_batch_request(request, batch_id="continue", batch_root=tmp_path,
        emit=lambda _: None, build_item=build, claims=object(), run_batch=scheduler)
    assert built == ["6.wav"]
    assert [row.state for row in final] == ["done"] * 6 + ["queued"]
    assert final[4].outputs == published["4"]
