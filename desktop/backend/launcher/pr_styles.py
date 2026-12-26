"""No Adobe authoring software, fonts or template binaries are distributed."""
import base64
import re
import subprocess
import tempfile
from pathlib import Path

from .video_studio import FLAGS

PRESETS = {"live", "duo", "cast"}


def style_sheet(rows, preset, fps):
    if preset not in PRESETS:
        raise ValueError("settings")
    lines = ["[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080",
             "ScaledBorderAndShadow: yes", "WrapStyle: 0", "[V4+ Styles]",
             "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding"]
    palette = ["FFFFFF", "FFDC92", "BBABFF", "A4FAD0", "94E9FF"]
    for i, color in enumerate(palette):
        lines.append(f"Style: Y{i},Microsoft YaHei,{68 if preset=='live' else 60},&H00{color},&H00FFFFFF,&H001C100B,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,105,105,80,1")
    lines.extend(["[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"])

    def clock(cs):
        return f"{cs//360000}:{cs//6000%60:02}:{cs//100%60:02}.{cs%100:02}"

    speakers = {}
    for start, end, speaker, body in rows:
        if not body:
            continue
        # Cover at least the first sampled frame even for sub-frame utterances.
        a = int(start * fps / 1000)
        b = max(a+1, -(-end * fps // 1000))
        begin = int(a * 100 / fps)
        finish = max(begin + 1, int((b - 1) * 100 / fps) + 1)
        body = re.sub(r"</?(?:b|i|u|font)(?:\s[^>]*)?>", "", body, flags=re.I)
        body = body.translate(str.maketrans({"{":"｛", "}":"｝", "\\":"＼"}))
        style = speakers.setdefault(speaker, len(speakers)) % len(palette) if preset == "cast" else 0
        if preset == "duo":
            body = body.replace("\n", r"\N{\fs46\1c&HFFDC92&}", 1)
        body = body.replace("\n", r"\N")
        lines.append(f"Dialogue: 0,{clock(begin)},{clock(finish)},Y{style},,0,0,0,,{body}")
    return "\n".join(lines) + "\n"


def preview(studio, data):
    from .premiere import plan
    info, _, _, text, rows, _, fps, w, h = plan(studio, data)
    if data.get("digest") != info["digest"]:
        raise ValueError("changed")
    preset = data.get("style", "source")
    row = min((r for r in rows if r[3]), key=lambda r: r[1]-r[0], default=None)
    if not row:
        raise ValueError("format")
    a, b = row[:2]
    ass = preset != "source" or data["subtitle"].lower().endswith(".ass")
    if preset != "source":
        text = style_sheet(rows, preset, fps)
    filename = "sample.ass" if ass else "sample.srt"
    frame = int((a+b)*fps/2000)
    with tempfile.TemporaryDirectory() as folder:
        (Path(folder) / filename).write_text(text, encoding="utf-8")
        png = subprocess.check_output([studio.tools()[0], "-nostdin", "-loglevel","error",
            "-f","lavfi","-i",f"color=c=black@0:s={w}x{h}:r={fps},format=rgba",
            "-vf",f"setpts=PTS+{frame},{'ass' if ass else 'subtitles'}={filename}:alpha=1,scale=800:450:force_original_aspect_ratio=decrease,format=rgba",
            "-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],
            cwd=folder,timeout=35,creationflags=FLAGS)
    from PIL import Image
    from io import BytesIO
    with Image.open(BytesIO(png)) as im:
        visible = im.getchannel("A").getbbox() is not None
    return dict(image="data:image/png;base64,"+base64.b64encode(png).decode(),
                visible=visible, ms=b-a)
