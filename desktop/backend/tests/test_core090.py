import json
from types import SimpleNamespace

import pytest

from desktop.backend.common.models import BatchItemRequest, TaskRequest
from desktop.backend.common.core_compat import speech_call_options
from desktop.backend.worker.batch_main import _item_options
from desktop.backend.worker.core09 import coloured, preserve_legacy_chat, review_report


def test_archived_defaults_and_old_chat(tmp_path):
    task = TaskRequest.model_validate(dict(input="old.mp4", stage="final-srt", output=str(tmp_path/"old.srt")),
                                      context={"archive": True})
    assert not task.ass and not task.small_track_lanes and task.filler_tier == "保留"
    assert TaskRequest(input="new.mp4").ass
    path = tmp_path/"old-chat-condensed.json"
    for done in (True, False):
        data = json.dumps({"model_group":"target:gemini-free-decision-1", "complete":done})
        path.write_text(data)
        preserve_legacy_chat(task)
        assert path.exists() == done
    assert next(tmp_path.glob("*.bak")).read_text() == data


def test_single_batch_contract():
    row = BatchItemRequest(input="one.mp4", asr="moss-pro", language="ja", asr_fallback="mai2",
                           accept_flawed=True, filler_tier="精简", ass_palette="#223344")
    batch = _item_options(row, {}, task_id="item")
    assert "ass_palette" not in batch and "allow_fish_repair" not in batch
    for k,v in speech_call_options(row).items():
        assert batch[k] == v
    assert batch["asr_repair"] == "off"
    assert speech_call_options(row.model_copy(update={"allow_fish_repair":True}))["asr_repair"] == "on"
    with pytest.raises(ValueError):
        TaskRequest(input="file", asr_fallback="scribe")


def test_style_preserves_text_and_review_survives_cleanup(tmp_path):
    text = "Style: A,font,20,x,y,old,0\nDialogue: 1,2,3,4,5,old,6"
    assert coloured(text, "#123456") == text.replace("old","&H00563412",1)
    root = tmp_path/"task.llm-artifacts"
    root.mkdir()
    paths = SimpleNamespace(task_artifact_dir=root, final_srt=tmp_path/"task.srt")
    assert review_report(paths, False) is None
    (root/"correction-windows.jsonl").write_text('{"flawed":{"private":"hidden"}}\n')
    from pathlib import Path
    result = Path(review_report(paths, False))
    assert result.parent == tmp_path and "hidden" not in result.read_text(encoding="utf-8-sig")
