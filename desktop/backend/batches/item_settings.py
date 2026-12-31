"""Rules for fields that belong to one input rather than a whole batch."""
import json
from pathlib import Path


def published_outputs(root: Path) -> dict[str, dict[str, str]]:
    try:
        body = json.loads((root / "published.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(body, dict):
        return {}
    return {key: {name: value for name, value in outputs.items() if isinstance(value, str)}
            for key, outputs in body.items() if isinstance(outputs, dict)}


def completed_outputs(items, published):
    """Only the requested artifact proves completion; auxiliary files are optional."""
    keys = {"vocal": "vocalAudio", "aligned": "alignedJson", "stable": "stableJson",
            "raw-srt": "rawSrt", "translated-srt": "translatedSrt", "final-srt": "finalSrt"}
    done = {}
    for index, item in enumerate(items):
        outputs = published.get(str(index), {})
        primary = outputs.get(keys.get(item.stage))
        if not primary:
            continue
        try:
            path = Path(primary)
            if path.is_file() and path.stat().st_size > 0:
                done[index] = outputs
        except (OSError, ValueError):
            continue
    return done


def is_batch_url(source: str) -> bool:
    return source.strip().lower().startswith(("http://", "https://"))


def batch_source_key(source: str) -> str:
    source = source.strip()
    return source if is_batch_url(source) else source.casefold()


def new_item_values(source: str) -> dict:
    return {
        "input": source.strip(), "output": None, "name": "", "group": "", "priority": 0,
        "llm_video": None, "side_track": None, "refined_srt": None, "link_format": None,
    }


def validate_item_materials(items) -> None:
    """Do not execute legacy manifests that accidentally broadcast one file."""
    for field, label in (("llm_video", "补充视频 / supplemental video"),
                         ("side_track", "旁轨 / side track"),
                         ("refined_srt", "人工精修字幕 / refined subtitles")):
        seen = {}
        for index, item in enumerate(items, 1):
            if item.stage not in {"translated-srt", "final-srt"} or not (value := getattr(item, field)):
                continue
            path = str(Path(value).expanduser().resolve()).casefold()
            if path in seen:
                raise ValueError(
                    f"批次第 {seen[path]} 和 {index} 项使用了同一份{label}。请逐项选择对应素材。"
                    f" / Items {seen[path]} and {index} share a per-item file; select the matching file for each."
                )
            seen[path] = index
