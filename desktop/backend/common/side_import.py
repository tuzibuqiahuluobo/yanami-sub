"""Prepare per-input FineSub side tracks locally, without sending text to a model."""
from pathlib import Path
import tempfile
import uuid

from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

from .preflight import enforce, volumes


class ImportOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    media: str = ""
    chat: str = ""
    media_offset: float = Field(0, ge=-86400, le=86400)
    chat_offset: float = Field(0, ge=-86400, le=86400)
    media_language: str = Field("zh", pattern=r"^[a-zA-Z0-9-]{2,16}$")
    chat_language: str = Field("zh", pattern=r"^[a-zA-Z0-9-]{2,16}$")
    audio: Literal["present", "partial", "absent"] = "present"


def prepare(root: Path, payload: dict):
    from finesub.llm.side_tracks import tracks

    values = ImportOptions.model_validate(payload)
    if not (values.media or values.chat):
        raise ValueError("至少选择一种旁轨 / Select subtitles or chat")
    size = 0
    for name, extra in [(values.media, set()), (values.chat, {".xml", ".json"})]:
        if not name:
            continue
        path = Path(name)
        if not path.is_file() or path.suffix.lower() not in {".srt", ".vtt", ".ass", ".ssa"} | extra:
            raise ValueError("文件不存在或格式不支持 / Missing or unsupported file: " + name)
        size += path.stat().st_size
    if size > 64 * 1024**2:
        raise ValueError("旁轨文件合计不能超过 64 MiB / Maximum combined input: 64 MiB")
    enforce(volumes([(root, "旁轨 / Side tracks", 8 + size * 6 / 1024**2)]))
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as stage:
        temp = Path(stage) / "tracks.json"
        if values.media:
            tracks.add_track(temp, values.media, track_id="media", label="Background",
                             language=values.media_language, audio=values.audio,
                             reliability="User-supplied subtitles", offset=values.media_offset)
        if values.chat:
            tracks.add_chat_track(temp, values.chat, track_id="chat", label="Chat",
                                  language=values.chat_language, offset=values.chat_offset)
        content = tracks.load(temp)
        rows = []
        for track in content.tracks:
            if not track.items:
                raise ValueError("未识别到有效内容 / No usable cues: " + track.id)
            rows.append(dict(kind=track.id, count=len(track.items), start=min(i.start for i in track.items),
                             end=max(i.end if i.end is not None else i.start for i in track.items)))
        target = root / (uuid.uuid4().hex + ".json")
        temp.replace(target)
    return dict(path=str(target), tracks=rows, heard=content.media_heard)

