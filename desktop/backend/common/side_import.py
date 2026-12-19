"""Prepare per-input FineSub side tracks locally, without sending text to a model."""
from pathlib import Path
from bisect import bisect_left, bisect_right
import json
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


def remap(items, segments, offset):
    cues = []
    ordered = sorted(items, key=lambda item: item["start"])
    starts = [item["start"] for item in ordered]
    longest = max((item["end"]-item["start"] for item in ordered), default=0)
    for span in segments:
        start, end, source, speed = (span[k] for k in ("start","end","source","speed"))
        lower = bisect_right(starts, source-longest)
        upper = bisect_left(starts, source+(end-start)*speed)
        for item in ordered[lower:upper]:
            a = max(start, start + (item["start"] - source) / speed)
            b = min(end, start + (item["end"] - source) / speed)
            if b - a >= .08 and b + offset > 0:
                cues.append(dict(item, start=max(0., a + offset), end=b + offset))
                if len(cues) > 150000:
                    raise ValueError("匹配结果过多，请分段处理")
    return cues


def prepare(root: Path, payload: dict, alignment=None):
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
                             reliability="User-supplied subtitles", offset=0 if alignment else values.media_offset)
            if alignment:
                data = json.loads(temp.read_text(encoding="utf-8"))
                media = data["tracks"][0]
                media["items"] = remap(media["items"], alignment["segments"], values.media_offset)
                if not media["items"]:
                    raise ValueError("匹配区间没有对应字幕，请核对原片和字幕时间轴 / No matching cues")
                alignment["examples"] = [{"time":item["start"],"text":item["text"][:120]}
                                         for item in media["items"][:5]]
                temp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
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
    result = dict(path=str(target), tracks=rows, heard=content.media_heard)
    if alignment:
        result["alignment"] = alignment
    return result

