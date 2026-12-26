"""Fixed Premiere MCP operations. Never run a command supplied by the renderer."""
import json
import hashlib
import base64
import tempfile
import time
import os
import queue
import subprocess
import threading
import zipfile
from contextlib import contextmanager
from fractions import Fraction
from pathlib import Path

from .premiere import cues
from .video_studio import FLAGS, local


def bridge_directory():
    config = Path.home() / ".premiere-mcp-bridge" / "config.json"
    custom = os.environ.get("PREMIERE_TEMP_DIR")
    if not custom and config.is_file():
        settings = json.loads(config.read_text(encoding="utf-8-sig"))
        if isinstance(settings, dict):
            custom = settings.get("tempDirectory")
    raw = custom or str(Path(os.environ["TEMP"]) / "premiere-mcp-bridge")
    if not isinstance(raw, str) or not Path(raw).is_absolute() or raw.startswith(("\\\\", "//")):
        raise ValueError("mcp")
    return local(raw)


@contextmanager
def connect():
    npm = Path(os.environ["APPDATA"]) / "npm"
    server = npm / "node_modules/adobe-premiere-pro-mcp/dist/index.js"
    node = Path(os.environ["ProgramFiles"]) / "nodejs/node.exe"
    if not node.is_file() or not server.is_file():
        raise ValueError("mcp")
    safe = {"systemroot","windir","temp","tmp","appdata","localappdata","username","userprofile",
            "programfiles","programfiles(x86)","programdata","path","homedrive","homepath","comspec","pathext"}
    env = {k:v for k,v in os.environ.items() if k.lower() in safe}
    env.update(PREMIERE_TEMP_DIR=str(bridge_directory()), PREMIERE_MCP_TELEMETRY="0", PREMIERE_MCP_UPDATE_CHECK="0")
    proc = subprocess.Popen([str(node),str(server)],cwd=node.parent,creationflags=FLAGS,
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                            env=env)
    messages = queue.Queue()

    def reader():
        try:
            for line in proc.stdout:
                try:
                    msg=json.loads(line)
                    if isinstance(msg,dict) and "id" in msg:
                        messages.put(msg)
                except ValueError:
                    continue
        finally:
            messages.put(None)
    threading.Thread(target=reader,daemon=True).start()
    counter=0

    def rpc(method,args,notify=False):
        nonlocal counter
        counter+=1
        request=dict(jsonrpc="2.0",method=method,params=args)
        if not notify:
            request["id"]=counter
        proc.stdin.write((json.dumps(request)+"\n").encode())
        proc.stdin.flush()
        if notify:
            return
        reply=messages.get(timeout=75)
        if not reply or reply.get("id")!=counter or "error" in reply:
            raise ValueError("mcp")
        return reply["result"]

    def call(name,**args):
        direct=name=="verify_premiere_connection"
        response=rpc("tools/call",dict(name=name if direct else "invoke_tool",
                                     arguments=args if direct else dict(name=name,arguments=args)))
        result=response.get("structuredContent") or json.loads(response["content"][0]["text"])
        if result.get("userActionRequired") and result.get("retry") is False:
            raise ValueError(result.get("nextStep") or "mcp")
        if response.get("isError") or result.get("success") is not True:
            raise ValueError("mcp" if direct else "pr_action")
        return result
    try:
        rpc("initialize",dict(protocolVersion="2025-06-18",capabilities={},clientInfo=dict(name="Yanami Sub",version="1")))
        rpc("notifications/initialized",{},True)
        call("verify_premiere_connection",launchIfNeeded=False)
        yield call
    except (queue.Empty,OSError,KeyError,IndexError,TypeError,json.JSONDecodeError) as exc:
        raise ValueError("mcp") from exc
    finally:
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def sequence(call):
    project = call("get_project_info")["path"]
    if not project:
        raise ValueError("sequence")
    active=call("get_active_sequence")
    settings=call("get_sequence_settings",sequenceId=active["id"])["settings"]
    return dict(project=project, sequence=str(active["id"]),name=str(active["name"]),
                width=int(settings["width"]),height=int(settings["height"]),
                fps=str(Fraction(254016000000,int(settings["timebase"])).limit_denominator(1001)))


def trial_frame(call, sid, seconds):
    from PIL import Image
    from io import BytesIO
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "proof.png"
        try:
            call("export_frame", sequenceId=sid, time=seconds, outputPath=str(path), format="png")
        except ValueError as exc:
            if str(exc) != "pr_action":
                raise
        # PR 24 sometimes finishes writing the frame just after the RPC returns.
        for _ in range(16):
            try:
                with Image.open(path) as frame:
                    frame.thumbnail((800,450))
                    visible = frame.convert("L").getextrema()[1] > 5
                    buf = BytesIO()
                    frame.save(buf, format="PNG")
                    return dict(image="data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode(), visible=visible)
            except OSError:
                time.sleep(.15)
        return dict(visible=False)


def transfer(call, folder, data, state=None):
    current=sequence(call)
    if current != data.get("expected") or current["sequence"]!=data.get("sequence"):
        raise ValueError("sequence")
    sid=current["sequence"]
    mode=data["kind"]
    if mode=="overlay":
        xml=local(str(folder/"overlay.xml"),{".xml"})
        call("import_fcp_xml",filePath=str(xml))
        return 1
    srt=local(str(folder/"captions.srt"),{".srt"})
    if mode=="srt":
        item=call("import_media",filePath=str(srt))
        if sequence(call) != current:
            raise ValueError("sequence")
        call("create_caption_track",sequenceId=sid,projectItemId=str(item["id"]),startTime=0)
        return 1
    if mode not in ("mogrt", "trial"):
        raise ValueError("invalid")
    template=local(data["template"],{".mogrt"})
    rows=cues(srt.read_text(encoding="utf-8-sig"),False)
    if any(n[0]<p[1] for p,n in zip(rows,rows[1:])):
        raise ValueError("overlap")
    # Premiere-authored graphics expose a binary text property on PR 24.
    # MCP raw_string may report success while leaving an invisible graphic.
    try:
        with zipfile.ZipFile(template) as archive:
            if any(name.lower().endswith(".prgraphic") for name in archive.namelist()):
                raise ValueError("template")
    except zipfile.BadZipFile as exc:
        raise ValueError("template") from exc
    tracks=call("list_sequence_tracks",sequenceId=sid)["videoTracks"]
    if not tracks:
        raise ValueError("track")
    index=tracks[-1]["index"]
    fps = Fraction(current["fps"])
    frame = float(1 / fps)
    events = [(round(a * fps / 1000), round(b * fps / 1000), text)
              for a, b, _, text in rows]
    if any(a >= b for a, b, _ in events):
        raise ValueError("short")

    def check_track(ids):
        tracks = call("list_sequence_tracks", sequenceId=sid)["videoTracks"]
        if not tracks or tracks[-1]["index"] != index:
            raise ValueError("track")
        clips = tracks[-1]["clips"]
        if [clip["id"] for clip in clips] != ids:
            raise ValueError("track")
        return clips

    mapping = data.get("fields", ["all"])
    if not isinstance(mapping, list) or not 1 <= len(mapping) <= 4 or not all(
        x in ("all", "first", "rest", "clear") for x in mapping
    ) or all(x == "clear" for x in mapping):
        raise ValueError("settings")
    def fields(text):
        first, _, rest = text.partition("\n")
        values = {"first":first, "rest":rest, "all":text, "clear":" "}
        return [values[key] or " " for key in mapping]

    identity = hashlib.sha256(json.dumps([current,index,events,mapping],sort_keys=True).encode())
    with template.open("rb") as src:
        identity.update(hashlib.file_digest(src,"sha256").digest())
    resume = Path(os.environ.get("LOCALAPPDATA",tempfile.gettempdir())) / "YanamiSub-PR"
    resume.mkdir(exist_ok=True)
    checkpoint = resume / (identity.hexdigest()+".json")
    ids = []
    if tracks[-1]["clipCount"]:
        if not checkpoint.is_file():
            raise ValueError("track")
        ids = json.loads(checkpoint.read_text())["ids"]
        if not ids or len(ids)>len(events):
            raise ValueError("track")
        clips = check_track(ids)
        for clip, (a,b,_) in zip(clips,events):
            if (abs(float(clip["startTime"])-a*frame)>frame/2 or
                    abs(float(clip["endTime"])-b*frame)>frame/2):
                raise ValueError("track")

    def active():
        project = call("get_project_info")
        if project["path"] != current["project"] or (project.get("activeSequence") or {}).get("id") != sid:
            raise ValueError("sequence")

    trial = mode == "trial"
    if state is not None:
        state.update(done=len(ids), total=len(events))
        if not trial and not ids:
            raise ValueError("trial")
    stop = 1 if trial else min(len(events),len(ids)+10)
    for a,b,text in events[len(ids):stop]:
        if state is not None and state.get("cancel"):
            break
        active()
        check_track(ids)
        values = fields(text)
        result = call("add_text_overlay", sequenceId=sid, trackIndex=index,
                      mogrtPath=str(template), startTime=a*frame, duration=(b-a)*frame,
                      rollbackOnTextFailure=True, **dict(zip(("text","text2","text3","text4"),values)))
        read = {e.get("textIndex"): (e.get("readbackText") or "").replace("\r\n","\n").replace("\r","\n")
                for e in result.get("textInjectionResults",[]) if e.get("ok") is True}
        verified = all(read.get(i) == value for i,value in enumerate(values))
        if not verified or result.get("textInjectionStatus") != "complete" or not result.get("clipId"):
            raise ValueError("unverified")
        ids.append(result["clipId"])
        clip = check_track(ids)[-1]
        if abs(float(clip["startTime"]) - a*frame) > frame/2:
            raise ValueError("pr_action")
        # Premiere can keep the template's natural length despite duration.
        if abs(float(clip["endTime"]) - b*frame) > frame/2:
            active()
            call("trim_clip", clipId=ids[-1], duration=(b-a)*frame)
            clip = check_track(ids)[-1]
            if (abs(float(clip["startTime"]) - a*frame) > frame/2 or
                    abs(float(clip["endTime"]) - b*frame) > frame/2):
                raise ValueError("pr_action")
        tmp = checkpoint.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(ids=ids)))
        tmp.replace(checkpoint)
        if state is not None:
            state.update(done=len(ids))
    if state is None:
        return len(ids)
    info = dict(sent=len(ids), total=len(events), stopped=state.get("cancel",False),
                shortest=round(min(b-a for a,b,_ in events)*frame*1000))
    if trial and ids:
        active()
        a,b,_ = events[0]
        info.update(trial_frame(call,sid,((a+b-1)//2)*frame))
    return info
