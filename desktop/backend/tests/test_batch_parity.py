from __future__ import annotations

import json

import pytest

from desktop.backend.batches.manager import BatchManager
from desktop.backend.common.models import BatchRequest, BatchSnapshot, TaskRequest
from desktop.backend.worker import batch_main
from desktop.backend.worker.batch_claims import BatchOutputClaims


@pytest.mark.parametrize("media", [("text", "video"), ("video", "text"), ("text", "audio")])
def test_mixed_manifest_keeps_old_history_but_cannot_start_or_resume(tmp_path, monkeypatch, media):
    rows = [
        {"input": "recognition.wav", "stage": "raw-srt", "llm_media": "video"},
        {"input": "a.mp4", "stage": "final-srt", "llm_media": "audio", "llm_correction_media": media[0]},
        {"input": "b.mp4", "stage": "translated-srt", "llm_media": media[1]},
    ]
    history = tmp_path / "batches.json"
    history.write_text(json.dumps([{"batch_id": "batch-old", "created_at": 1, "updated_at": 1, "state": "failed",
                                    "items": [], "request": {"items": rows}}]), encoding="utf-8")
    manager = BatchManager(python_executable="unused", worker_env={}, history_path=history, output_root=tmp_path)
    monkeypatch.setattr(manager, "_spawn", lambda *_: pytest.fail("must not spawn for conflicting media"))
    assert manager.history()[0].batch_id == "batch-old"
    manifest = tmp_path / "batch.jsonl"
    manifest.write_text("\n".join(json.dumps(row) for row in rows), encoding="utf-8")
    message = "第 2 项.*第 3 项.*分成不同批次"
    with pytest.raises(ValueError, match=message):
        manager.import_manifest(manifest)
    with pytest.raises(ValueError, match=message):
        manager.resume("batch-old")
    with pytest.raises(ValueError, match=message):
        manager.start(manager.request_for("batch-old"))

    monkeypatch.setattr(batch_main, "source_route", lambda *_: pytest.fail("no model route before consent check"))
    batch_root = tmp_path / "not-started"
    with pytest.raises(ValueError, match=message):
        batch_main.run_batch_request(manager.request_for("batch-old"), batch_id="batch-old", batch_root=batch_root,
                                     emit=lambda _: None, build_item=object(), claims=object(),
                                     run_batch=object(), default_pipeline_paths=object())
    assert not batch_root.exists()


def test_same_effective_media_allows_batch_and_ignores_raw_items_and_preset_placeholders():
    items = [{"input": "raw.wav", "stage": "raw-srt", "llm_media": "audio"},
             {"input": "a.mp4", "stage": "final-srt", "llm_media": "video", "llm_correction_media": "text"},
             {"input": "b.mp4", "stage": "translated-srt", "llm_media": "text"}]
    assert len(BatchRequest.model_validate({"items": items}).items) == 3
    items = [{**row, "llm_preset": "default", "llm_preset_defaults": True, "llm_correction_media": ""} for row in items]
    assert len(BatchRequest.model_validate({"items": items}).items) == 3


def test_url_identity_and_core_output_claim_rollback(tmp_path):
    upper = "https://example.test/watch?v=AbC"
    lower = "https://example.test/watch?v=abc"
    assert len(BatchRequest(items=[{"input": upper}, {"input": lower}]).items) == 2
    with pytest.raises(ValueError, match="listed twice"):
        BatchRequest(items=[{"input": upper}, {"input": f" {upper} "}])
    with pytest.raises(ValueError, match="listed twice"):
        BatchRequest(items=[{"input": "Local.MP4"}, {"input": "local.mp4"}])

    claims = BatchOutputClaims()
    a = {"source": upper, "output": str(tmp_path / "one.srt")}
    b = {"source": lower, "output": str(tmp_path / "two.srt")}
    with claims.claiming(a):
        pass
    with pytest.raises(ValueError, match="would both write"):
        with claims.claiming({**b, "output": a["output"]}):
            pytest.fail("write ownership must be preserved")
    with pytest.raises(RuntimeError, match="failed to build"):
        with claims.claiming(b):
            raise RuntimeError("failed to build")
    with claims.claiming(b):
        pass
    for row in (a, b):
        with pytest.raises(ValueError, match="listed twice"):
            with claims.claiming(row):
                pytest.fail("must not reopen an owned claim")


def test_worker_admits_both_case_sensitive_urls_with_the_real_core_builder(monkeypatch, tmp_path):
    # No torch in the launcher test environment; only exercise URL handoff.
    monkeypatch.setattr("finesub.pipeline._refuse_local_asr_that_cannot_run", lambda *a: None)
    monkeypatch.setattr("finesub.speech.recognition.asr_backend.resolve_backend", lambda *a, **kw: "ct2")
    from finesub.scheduler import ItemResult

    urls = ["https://example.test/watch?v=AbC", "https://example.test/watch?v=abc"]
    request = BatchRequest(items=[{"input": url, "output": str(tmp_path / str(index) / "out.srt"), "stage": "raw-srt"}
                                  for index, url in enumerate(urls)])

    def scheduler(items, **_kwargs):
        assert [item.row["source"] for item in items] == urls
        assert all(item.stages["download"].__name__ == "_download" for item in items)
        assert items[0].label != items[1].label
        return [ItemResult(label=item.label) for item in items]

    assert len(batch_main.run_batch_request(request, batch_id="links", batch_root=tmp_path,
                                            emit=lambda _: None, run_batch=scheduler)) == 2


def test_old_programme_fields_are_discarded_not_executed_and_history_is_intact(tmp_path):
    old_subtitle = tmp_path / "previous-role-export.srt"
    old_subtitle.write_text("previous role export", encoding="utf-8")
    raw = {"input": "source.mp4", "programme_reference": {"clip": "now-missing.mp4"},
           "diarize": "acoustics", "speaker_tracks": "srt"}
    request = TaskRequest.model_validate(raw)
    assert "programme_reference" not in request.model_dump()
    assert not hasattr(request, "programme_reference")
    assert request.speaker_tracks == "srt"
    snapshot = BatchSnapshot.model_validate({"batch_id": "batch-old", "state": "completed", "created_at": 1,
        "updated_at": 1, "request": {"items": [raw]}, "items": [{"index": 0, "input": raw["input"],
        "label": "source.mp4", "state": "done", "outputs": {"programmeReference": str(old_subtitle)}}]},
        context={"archive": True})
    assert snapshot.items[0].outputs["programmeReference"] == str(old_subtitle)
    assert old_subtitle.read_text(encoding="utf-8") == "previous role export"


def test_legacy_programme_checkpoint_is_not_reused_or_deleted(tmp_path, monkeypatch):
    from desktop.backend.worker import main

    output = tmp_path / "subtitle.srt"
    old = tmp_path / "subtitle-programme-reference.srt"
    old.write_text("previous reference", encoding="utf-8")
    output.write_text("previous final", encoding="utf-8")
    monkeypatch.setattr(main, "source_route", lambda *_: pytest.fail("must not route an old correction checkpoint"))
    request = TaskRequest(input="source.mp4", output=str(output), stage="final-srt")
    with pytest.raises(ValueError, match="请新建任务"):
        main.run_request(request, task_id="old", pipeline=lambda *_: pytest.fail("must not run"), emit=lambda _: None)
    assert output.read_text(encoding="utf-8") == "previous final"
    assert old.read_text(encoding="utf-8") == "previous reference"
