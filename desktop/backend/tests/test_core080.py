import pytest

from desktop.backend.common.core_compat import validate_side_track
from desktop.backend.common.models import TaskRequest, TaskDefaults, BatchItemRequest
from desktop.backend.settings.store import SettingsStore
from desktop.backend.worker.batch_main import _item_options
from desktop.backend.worker.knowledge_main import _run_cli


def test_archived_defaults_and_rows_upgrade():
    defaults = TaskDefaults(asr="gemini-35t", diarize_backend="sortformer")
    assert defaults.asr == "gemini-transcribe" and defaults.diarize_backend is None
    row = BatchItemRequest(input="video", asr="moss-diarization-aligner", asr_rows="gemini-35t",
                           diarize_backend="diarizen", song_rescue="off")
    opts = _item_options(row, {}, task_id="job")
    assert opts["asr_rows"] == "gemini-transcribe" and opts["diarize_backend"] is None
    assert opts["song_rescue"] == "off" and "gemini_transcribe_paid" not in opts


def test_cloud_keys_and_consent(tmp_path, monkeypatch):
    settings = SettingsStore(tmp_path)
    monkeypatch.setattr(settings, "_read_keys", lambda: {"GEMINI_PAID": "test"})
    row = TaskRequest(input="video", asr="gemini-transcribe")
    assert settings.validate_request(row).code == "asr_credentials_required"
    assert settings.validate_request(row.model_copy(update={"gemini_transcribe_paid": True})) is None
    qwen = TaskRequest(input="video", asr="qwen-asr")
    assert settings.validate_request(qwen).code == "asr_credentials_required"
    monkeypatch.setattr(settings, "_read_keys", lambda: {"QWEN_ASR": "test"})
    assert settings.validate_request(qwen) is None


def test_actual_side_track_rules(tmp_path):
    from finesub.llm.side_tracks.tracks import add_track
    path, srt = tmp_path / "track.json", tmp_path / "sample.srt"
    srt.write_text("1\n00:00:01,000 --> 00:00:03,000\nTest\n", encoding="utf-8")
    add_track(path, srt, track_id="sample", label="example", language="en", audio="present", reliability="manual")
    row = BatchItemRequest(input="video", stage="final-srt", side_track=str(path), chat_condense="literal",
                           llm_difficulty="quality", diarize="judge-text")
    validate_side_track(row)
    assert _item_options(row, {}, task_id="x")["chat_condense"] == "literal"
    with pytest.raises(ValueError, match="speaker judge"):
        validate_side_track(row.model_copy(update={"diarize": "off"}))
    with pytest.raises(ValueError, match="Quality"):
        validate_side_track(row.model_copy(update={"llm_difficulty": "efficiency"}))


def test_real_report(tmp_path, monkeypatch):
    monkeypatch.setenv("FINESUB_KNOWLEDGE_ROOT", str(tmp_path))
    assert _run_cli("maintenance", "report", [])["output"]
