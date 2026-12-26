from fractions import Fraction
from types import SimpleNamespace
import xml.etree.ElementTree as ET
import zipfile
import pytest

from desktop.backend.launcher import premiere as pr, premiere_mcp as mcp

ASS = r"""[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.50,0:00:01.50,A,../张,0,0,0,,{\i1}你好,字幕\N第二行
Dialogue: 0,0:00:10.60,0:00:11.90,B,,0,0,0,,end
"""


def test_export(tmp_path):
    path = tmp_path / "测试.ass"
    path.write_text(ASS, encoding="utf-16")
    args = dict(subtitle=str(path), mode="text", width=1920, height=1080, fps="30", split=True)
    studio = SimpleNamespace(check=lambda *_: None)
    info = pr.plan(studio, args)[0]
    assert info["speakers"] == 2
    args.update(digest=info["digest"])
    folder = pr.export(studio, args)
    assert len(list(folder.glob("*.srt"))) == 3
    srt = folder / "captions.srt"
    assert pr.cues(srt.read_text(encoding="utf-8-sig"), False)[0] == (500, 1500, "Default", "你好,字幕\n第二行")
    before = pr.snapshot(folder)
    srt.write_text("changed")
    assert before != pr.snapshot(folder)
    path.write_text(ASS.replace("end", "changed"), encoding="utf-8")
    with pytest.raises(ValueError, match="changed"):
        pr.export(studio, args)


def test_sparse_xml(tmp_path):
    fps = Fraction(30000, 1001)
    spans = pr.spans(pr.cues(ASS, True), fps, True)
    assert spans == [[14, 45], [317, 357]]
    xml = tmp_path / "overlay.xml"
    pr.xml_sequence(xml, [(a,b,tmp_path/f"A {a}.mov") for a,b in spans], fps, 640, 360)
    root = ET.parse(xml)
    assert root.findtext(".//ntsc") == "TRUE"
    assert root.findall(".//clipitem/start")[1].text == "317"
    assert "A%20317" in root.findall(".//pathurl")[1].text


def test_handoff(tmp_path):
    calls = []
    def call(tool, **kwargs):
        calls.append(tool)
        return dict(id="id", name="test", settings=dict(width=640,height=360,timebase=8467200000),
                    videoTracks=[dict(index=0,clipCount=1)])
    seq = mcp.sequence(call)
    data = dict(sequence="id",expected=seq,kind="srt")
    (tmp_path/"captions.srt").write_text(pr.srt(pr.cues(ASS, True)), encoding="utf-8")
    with pytest.raises(ValueError, match="sequence"):
        mcp.transfer(call,tmp_path,dict(data,sequence="other"))
    assert "import_media" not in calls
    assert mcp.transfer(call,tmp_path,data) == 1
    assert calls[-1] == "create_caption_track"
    template = tmp_path/"test.mogrt"
    with zipfile.ZipFile(template,"w") as z:
        z.writestr("definition.json","{}")
    with pytest.raises(ValueError, match="track"):
        mcp.transfer(call,tmp_path,dict(data,kind="mogrt",template=str(template)))
    assert "add_text_overlay" not in calls

def test_panel_directory(tmp_path, monkeypatch):
    import json
    monkeypatch.setattr(mcp.Path, "home", lambda: tmp_path)
    monkeypatch.delenv("PREMIERE_TEMP_DIR", raising=False)
    config = tmp_path/".premiere-mcp-bridge"/"config.json"
    config.parent.mkdir()
    config.write_text(json.dumps({"tempDirectory": str(tmp_path)}))
    assert mcp.bridge_directory() == tmp_path
    monkeypatch.setenv("PREMIERE_TEMP_DIR", str(config.parent))
    assert mcp.bridge_directory() == config.parent


def test_template_duration(tmp_path):
    clips = []
    def call(tool, **kw):
        if tool == "add_text_overlay":
            clips.append(dict(id="clip", startTime=kw["startTime"], endTime=5.32))
            return dict(clipId="clip", textInjectionStatus="complete",
                        textInjectionResults=[dict(textIndex=0, ok=True, readbackText=kw["text"])])
        if tool == "trim_clip":
            assert kw["clipId"] == "clip"
            clips[0]["endTime"] = clips[0]["startTime"] + kw["duration"]
        return dict(id="id", name="test", settings=dict(width=640,height=360,timebase=10160640000),
                    videoTracks=[dict(index=0,clipCount=len(clips),clips=clips)])
    template = tmp_path/"test.mogrt"
    data = dict(sequence="id",expected=mcp.sequence(call),kind="mogrt",template=str(template))
    (tmp_path/"captions.srt").write_text(pr.srt([(400,1800,"","test")]))
    with zipfile.ZipFile(template,"w") as z:
        z.writestr("project.prgraphic","")
    with pytest.raises(ValueError, match="template"):
        mcp.transfer(call,tmp_path,data)
    assert not clips
    with zipfile.ZipFile(template,"w") as z:
        z.writestr("definition.json","{}")
    assert mcp.transfer(call,tmp_path,data) == 1
    assert clips[0]["endTime"] == pytest.approx(1.8)
