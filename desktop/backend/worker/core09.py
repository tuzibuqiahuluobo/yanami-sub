"""Preserve review evidence outside the disposable checkpoint tree."""
import json
import tempfile
from pathlib import Path


def coloured(text: str, palette: str) -> str:
    replacements = {}
    colours = iter(palette.split(","))
    lines = text.splitlines(keepends=True)
    for index, line in enumerate(lines):
        if not line.startswith("Style: "):
            continue
        parts = line.split(",")
        if len(parts) < 7:
            continue
        old = parts[5]
        if old not in replacements:
            rgb = next(colours, "")
            replacements[old] = ("&H00" + rgb[5:] + rgb[3:5] + rgb[1:3]).upper() if rgb else old
        parts[5] = replacements[old]
        lines[index] = ",".join(parts)
    return "".join(lines)


def _ranges(node):
    if isinstance(node, list):
        for child in node:
            yield from _ranges(child)
    elif isinstance(node, dict):
        if node.get("flawed"):
            yield str(node["flawed"])[:100]
        for child in node.values():
            yield from _ranges(child)


def review_report(paths, tolerant: bool):
    root = getattr(paths, "task_artifact_dir", None)
    if not root:
        return None
    root = Path(root)
    notes = []
    try:
        ledger = root / "correction-windows.jsonl"
        if ledger.is_file():
            with ledger.open(encoding="utf-8") as stream:
                for i, line in enumerate(stream, 1):
                    if '"flawed"' in line and json.loads(line).get("flawed"):
                        notes.append(f"Correction window / 纠错窗口 / 校正ウィンドウ #{i}")
        context = root / "research-context.json"
        if context.is_file() and json.loads(context.read_text(encoding="utf-8")).get("flawed"):
            notes.append("Context / 背景 / コンテキスト")
        if getattr(paths, "stable_json", None) and Path(paths.stable_json).is_file():
            metadata = json.loads(Path(paths.stable_json).read_text(encoding="utf-8")).get("metadata", {})
            notes.extend("ASR (s): " + row for row in _ranges(metadata))
    except (OSError, ValueError, AttributeError):
        notes.append("Incomplete evidence / 记录不完整 / 記録が不完全です")
    if not notes and not tolerant:
        return None
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8-sig", prefix="review-", suffix=".txt",
                                     dir=Path(paths.final_srt).parent, delete=False) as report:
        report.write("Review before upload / 上传前请复核 / アップロード前に確認してください\n")
        report.write("\n".join(notes) or "Tolerant mode; no marked windows / 容错模式，未发现标记窗口 / 許容モード、記録なし")
        return report.name


def preserve_legacy_chat(request):
    """Keep completed caches; move only incompatible Decision 1 partial work aside."""
    if not request.output or request.stage not in ("final-srt", "translated-srt"):
        return
    output = Path(request.output)
    path = output.with_name(output.stem + "-chat-condensed.json")
    if not path.is_file() or path.is_symlink():
        return
    try:
        row = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(row, dict) or row.get("complete") is not False:
        return
    if row.get("model_group") in ("target:gemini-free-decision-1", "target:gemini-paid-decision-1"):
        from uuid import uuid4
        path.rename(path.with_suffix(f".{uuid4().hex}.decision1.bak"))
