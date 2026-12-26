"""Fixed Premiere MCP operations. Never run a command supplied by the renderer."""
import json
import os
import queue
import subprocess
import threading
from contextlib import contextmanager
from fractions import Fraction
from pathlib import Path

from .premiere import cues
from .video_studio import FLAGS, local


@contextmanager
def connect():
    npm = Path(os.environ["APPDATA"]) / "npm"
    server = npm / "node_modules/adobe-premiere-pro-mcp/dist/cli.js"
    node = Path(os.environ["ProgramFiles"]) / "nodejs/node.exe"
    if not node.is_file() or not server.is_file():
        raise ValueError("mcp")
    safe = {"systemroot","windir","temp","tmp","appdata","localappdata","username","userprofile",
            "programfiles","programfiles(x86)","programdata","path","homedrive","homepath","comspec","pathext"}
    proc = subprocess.Popen([str(node),str(server)],cwd=node.parent,creationflags=FLAGS,
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                            env={k:v for k,v in os.environ.items() if k.lower() in safe})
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
        reply=messages.get(timeout=45)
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
    active=call("get_active_sequence")
    settings=call("get_sequence_settings",sequenceId=active["id"])["settings"]
    return dict(sequence=str(active["id"]),name=str(active["name"]),
                width=int(settings["width"]),height=int(settings["height"]),
                fps=str(Fraction(254016000000,int(settings["timebase"])).limit_denominator(1001)))


def transfer(call, folder, data):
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
    if mode!="mogrt":
        raise ValueError("invalid")
    template=local(data["template"],{".mogrt"})
    rows=cues(srt.read_text(encoding="utf-8-sig"),False)
    if len(rows)>100 or any(n[0]<p[1] for p,n in zip(rows,rows[1:])):
        raise ValueError("overlap")
    tracks=call("list_sequence_tracks",sequenceId=sid)["videoTracks"]
    if not tracks or tracks[-1]["clipCount"]!=0:
        raise ValueError("track")
    index=tracks[-1]["index"]
    for i,(a,b,_,text) in enumerate(rows):
        if i and sequence(call) != current:
            raise ValueError("sequence")
        call("add_text_overlay",sequenceId=sid,trackIndex=index,mogrtPath=str(template),
             startTime=a/1000,duration=(b-a)/1000,text=text,rollbackOnTextFailure=True)
        clips=call("list_sequence_tracks",sequenceId=sid)["videoTracks"][index]["clips"]
        if len(clips)!=i+1 or abs(float(clips[-1]["endTime"])-b/1000)>1/float(Fraction(current["fps"])):
            raise ValueError("pr_action")
    return len(rows)
