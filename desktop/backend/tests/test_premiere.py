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
        return dict(path="test.prproj",activeSequence={"id":"id"},id="id", name="test", settings=dict(width=640,height=360,timebase=8467200000),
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


def test_template_duration(tmp_path, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA",str(tmp_path))
    clips = []
    def call(tool, **kw):
        if tool == "add_text_overlay":
            clips.append(dict(id="clip", startTime=kw["startTime"], endTime=5.32))
            return dict(clipId="clip", textInjectionStatus="complete",
                        textInjectionResults=[dict(textIndex=0, ok=True, readbackText=kw["text"])])
        if tool == "trim_clip":
            assert kw["clipId"] == "clip"
            clips[0]["endTime"] = clips[0]["startTime"] + kw["duration"]
        return dict(path="test.prproj",activeSequence={"id":"id"},id="id", name="test", settings=dict(width=640,height=360,timebase=10160640000),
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
    assert mcp.transfer(call,tmp_path,data, {})["sent"] == 1
    assert len(clips) == 1
    assert clips[0]["endTime"] == pytest.approx(1.8)


def test_native_short_and_resume(tmp_path):
    import threading
    from desktop.backend.launcher.pr_styles import style_sheet
    path = tmp_path / "input.srt"
    rows = [(130,260,"A","测试\nテスト"), (5000,6100,"B","more")]
    path.write_text(pr.srt(rows),encoding="utf-8")
    assert "Y1," in style_sheet(rows,"cast",Fraction(25)).split("[Events]")[1]
    assert "fs46" in style_sheet(rows,"duo",Fraction(25))
    calls = []
    def render(args, work, duration):
        calls.append(duration)
        if len(calls) == 2:
            raise ValueError("cancelled")
        pr.Path(args[-1]).write_bytes(b"clip")
    studio = SimpleNamespace(check=lambda *_: None, tools=lambda:["ffmpeg"], run=render,
                             lock=threading.Lock(), state={})
    data = dict(subtitle=str(path),mode="sparse",width=640,height=360,fps="25",style="duo")
    data["digest"] = pr.plan(studio,data)[0]["digest"]
    with pytest.raises(ValueError,match="cancelled"):
        pr.export(studio,data)
    assert pr.plan(studio,data)[0]["saved"] == 1
    out = pr.export(studio,data)
    assert len(calls)==3 and len(list(out.glob("*.mov")))==2
    assert (out/"Yanami-duo.ass").is_file()
    assert not list(tmp_path.glob(".yanami-resume-*"))


def test_long_captions_batch(tmp_path,monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA",str(tmp_path))
    template=tmp_path/"batch.mogrt"
    with zipfile.ZipFile(template,"w") as z:
        z.writestr("definition.json","{}")
    (tmp_path/"captions.srt").write_text(pr.srt([(i*1000,i*1000+800,"","X") for i in range(112)]))
    clips=[]
    state={}
    def call(tool, **kw):
        if tool=="add_text_overlay":
            key=str(len(clips))
            clips.append(dict(id=key,startTime=kw["startTime"],endTime=kw["startTime"]+kw["duration"]))
            if len(clips)==5:
                state["cancel"]=True
            return dict(clipId=key,textInjectionStatus="complete",
                        textInjectionResults=[dict(textIndex=i,ok=True,readbackText=kw[name])
                        for i,name in enumerate(["text","text2","text3","text4"])])
        return dict(path="test.prproj",activeSequence={"id":"id"},id="id",name="test",
                    settings=dict(width=640,height=360,timebase=10160640000),
                    videoTracks=[dict(index=0,clipCount=len(clips),clips=clips)])
    data=dict(expected=mcp.sequence(call),sequence="id",template=str(template),kind="trial",
              fields=["all","first","rest","clear"])
    monkeypatch.setattr(mcp,"trial_frame",lambda *_:dict(visible=True))
    assert mcp.transfer(call,tmp_path,data,state)["sent"]==1
    data["kind"]="mogrt"
    assert mcp.transfer(call,tmp_path,data,state)["sent"]==5
    state.clear()
    for _ in range(11):
        mcp.transfer(call,tmp_path,data,state)
    assert len(clips)==112
    clips[1]["endTime"]+=1
    with pytest.raises(ValueError,match="track"):
        mcp.transfer(call,tmp_path,data,state)
