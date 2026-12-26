"""Premiere interchange. Keep libass's clock absolute even for sparse clips."""
from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from fractions import Fraction
from pathlib import Path
from uuid import uuid4

from .video_studio import FLAGS, SAFE_INPUT, VIDEO, local

RATES = ("24", "25", "30", "50", "60", "24000/1001", "30000/1001", "60000/1001")


def millis(value):
    h, m, s, f = re.fullmatch(r"(\d{1,3}):([0-5]\d):([0-5]\d)[.,](\d{1,3})", value.strip()).groups()
    return ((int(h)*60+int(m))*60+int(s))*1000 + int(f.ljust(3, "0"))


def cues(text, ass):
    rows = []
    if ass:
        active = False
        keys = "layer start end style name marginl marginr marginv effect text".split()
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("["):
                active = line.lower() == "[events]"
            if not active:
                continue
            tag, _, body = line.partition(":")
            if tag.lower() == "format":
                keys = [k.strip().lower() for k in body.split(",")]
                if keys[-1] != "text":
                    raise ValueError("format")
            if tag.lower() != "dialogue":
                continue
            row = dict(zip(keys, body.lstrip().split(",", len(keys)-1)))
            content = row["text"]
            # Vector drawing instructions belong to the rendered layer, not the transcript.
            clean = re.sub(r"\{[^}]*\}", "", content)
            clean = re.sub(r"\\[nN]", "\n", clean).replace(r"\h", " ").strip()
            if re.search(r"\\p[1-9]", content):
                clean = ""
            speaker = row.get("name", "").strip() or row.get("actor", "").strip() or row.get("style", "").strip() or "Default"
            rows.append((millis(row["start"]), millis(row["end"]), speaker, clean))
    else:
        for block in re.split(r"\n[ \t]*\n+", text.strip()):
            lines = block.strip().splitlines()
            if lines and lines[0].strip().isdigit():
                lines.pop(0)
            start, end = lines[0].split("-->")
            rows.append((millis(start), millis(end.split()[0]), "Default", "\n".join(lines[1:]).strip()))
    if not rows or len(rows)>200000 or any(not 0 <= a < b <= 86400000 for a,b,_,_ in rows):
        raise ValueError("format")
    return sorted(rows, key=lambda x:x[0])


def stamp(t):
    return f"{t//3600000:02}:{t//60000%60:02}:{t//1000%60:02},{t%1000:03}"


def srt(rows):
    return "".join(f"{i}\n{stamp(a)} --> {stamp(b)}\n{text}\n\n"
                   for i,(a,b,_,text) in enumerate(rows,1))


def spans(rows, fps, sparse):
    groups = []
    for start, end, *_ in rows:
        a, b = int(start*fps/1000), math.ceil(end*fps/1000)
        if not groups or (sparse and a-groups[-1][1] > fps*3):
            groups.append([a if sparse else 0, b])
        else:
            groups[-1][1] = max(groups[-1][1], b)
    return groups


def media_info(studio, raw):
    path = local(raw, VIDEO)
    data = json.loads(subprocess.check_output([studio.tools()[1], "-v","error", *SAFE_INPUT,
        "-select_streams","V:0","-show_entries","stream=width,height,r_frame_rate,avg_frame_rate:stream_side_data=rotation",
        "-of","json",str(path)],timeout=25,creationflags=FLAGS))
    v = data["streams"][0]
    w,h = v["width"],v["height"]
    if any(s.get("rotation",0)%180 for s in v.get("side_data_list",[])):
        w,h = h,w
    rate = Fraction(v["r_frame_rate"] if v.get("r_frame_rate") not in (None,"0/0") else v["avg_frame_rate"])
    return dict(width=w,height=h,fps=str(rate),variable=abs(float(Fraction(v["avg_frame_rate"]) if v.get("avg_frame_rate") not in (None,"0/0") else rate)-float(rate))>0.01)


def plan(studio, data):
    source = local(data["subtitle"], {".ass",".srt"})
    if source.stat().st_size > 16*1024**2:
        raise ValueError("format")
    raw = source.read_bytes()
    try:
        text = raw.decode("utf-16" if raw.startswith((b"\xff\xfe",b"\xfe\xff")) else "utf-8-sig").replace("\r\n","\n").replace("\r","\n")
        rows = cues(text,source.suffix.lower()==".ass")
        width,height = int(data["width"]),int(data["height"])
        fps = Fraction(str(data["fps"]))
    except (ValueError,KeyError,TypeError,ZeroDivisionError,AttributeError,IndexError) as exc:
        raise ValueError("format") from exc
    mode = data["mode"]
    if mode not in ("text","full","sparse") or not (64<=width<=7680 and 64<=height<=7680 and width*height<=33554432 and 1<=fps<=120):
        raise ValueError("settings")
    folder = local(data["directory"]) if data.get("directory") else source.parent
    spans_ = spans(rows,fps,mode=="sparse") if mode!="text" else []
    if mode == "sparse":
        step = round(fps*60)
        spans_ = [(a, min(a+step, end)) for start,end in spans_
                  for a in range(start, end, step)]
    if len(spans_)>2000 or mode=="sparse" and str(fps) not in RATES:
        raise ValueError("segments")
    if spans_:
        studio.tools()
    seconds = sum(b-a for a,b in spans_)/fps
    estimate = int(sum(b-a for a,b in spans_)*width*height*0.16)+len(raw)*4
    summary = dict(count=len(rows),speakers=len({r[2] for r in rows}),clips=len(spans_),seconds=float(seconds),
                   need=estimate,free=shutil.disk_usage(folder).free, end=max(r[1] for r in rows)/1000,
                   digest=hashlib.sha256(raw).hexdigest())
    if mode == "sparse":
        key = json.dumps(["v1",summary["digest"],source.suffix.lower(),data.get("style","source"),
                          width,height,str(fps),spans_])
        summary["cache"] = ".yanami-resume-" + hashlib.sha256(key.encode()).hexdigest()[:24]
        cache = folder / summary["cache"]
        if cache.is_dir() and cache.resolve() == cache:
            saved = [i for i in range(len(spans_)) if (cache/f"{i}.sha256").is_file()
                     and (cache/f"{i}.mov").is_file()]
            summary["saved"] = len(saved)
            summary["need"] -= int(sum(spans_[i][1]-spans_[i][0] for i in saved)*width*height*0.16)
    return summary,source,folder,text,rows,spans_,fps,width,height


def xml_sequence(path, clips, fps, width, height):
    def tag(parent,name,value=None,**attrs):
        el=ET.SubElement(parent,name,attrs)
        if value is not None:
            el.text=str(value)
        return el

    def rate(parent):
        node=tag(parent,"rate")
        tag(node,"timebase",round(fps))
        tag(node,"ntsc","TRUE" if fps.denominator==1001 else "FALSE")

    root=ET.Element("xmeml",version="5")
    seq=tag(root,"sequence",id="yanami")
    tag(seq,"name",path.parent.name)
    tag(seq,"duration",clips[-1][1])
    rate(seq)
    video=tag(tag(seq,"media"),"video")
    fmt=tag(tag(video,"format"),"samplecharacteristics")
    rate(fmt)
    tag(fmt,"width",width)
    tag(fmt,"height",height)
    tag(fmt,"pixelaspectratio","square")
    track=tag(video,"track")
    for i,(a,b,file) in enumerate(clips):
        item=tag(track,"clipitem",id=f"clip-{i}")
        tag(item,"name",file.name)
        tag(item,"duration",b-a)
        rate(item)
        for key,value in (("start",a),("end",b),("in",0),("out",b-a),("alphatype","straight")):
            tag(item,key,value)
        src=tag(item,"file",id=f"file-{i}")
        tag(src,"name",file.name)
        tag(src,"pathurl",file.as_uri().replace("file:///","file://localhost/"))
        rate(src)
        tag(src,"duration",b-a)
        tag(tag(src,"media"),"video")
    ET.ElementTree(root).write(path,encoding="utf-8",xml_declaration=True)


def snapshot(folder):
    if folder.is_symlink() or folder.resolve() != folder:
        raise ValueError("changed")
    files = {}
    for file in folder.iterdir():
        if file.name not in ("captions.srt", "overlay.xml") and file.suffix.lower() != ".mov":
            continue
        if file.is_symlink() or not file.is_file():
            raise ValueError("changed")
        stat = file.stat()
        if file.suffix.lower() == ".mov":
            files[file.name] = (stat.st_size, stat.st_mtime_ns, stat.st_ino)
        else:
            if stat.st_size > 64 * 1024**2:
                raise ValueError("changed")
            files[file.name] = hashlib.sha256(file.read_bytes()).digest()
    return files


def export(studio, data):
    info,source,folder,text,rows,groups,fps,w,h = plan(studio,data)
    if data.get("digest") != info["digest"]:
        raise ValueError("changed")
    studio.check(folder,info["need"])
    target = folder / (source.stem[:70]+"-PR-"+uuid4().hex[:8])
    with tempfile.TemporaryDirectory(dir=folder,prefix=".yanami-pr-") as staging:
        work=Path(staging)
        out=work/target.name
        out.mkdir()
        plain=[r for r in rows if r[3]]
        if plain:
            (out/"captions.srt").write_text(srt(plain),encoding="utf-8-sig")
        elif not groups:
            raise ValueError("format")
        if data.get("split") is True:
            tracks=defaultdict(list)
            for row in plain:
                tracks[row[2]].append(row)
            if len(tracks)>1000:
                raise ValueError("segments")
            for i,(name,items) in enumerate(tracks.items(),1):
                studio.check(folder)
                safe=re.sub(r'[^\w .-]',"_",name)[:48].strip(". ")
                (out/f"{i:03}-{safe}.srt").write_text(srt(items),encoding="utf-8-sig")
        sub="sub"+source.suffix.lower()
        preset = data.get("style","source")
        if preset != "source":
            from .pr_styles import style_sheet
            text = style_sheet(rows, preset, fps)
            sub = "sub.ass"
            (out / f"Yanami-{preset}.ass").write_text(text, encoding="utf-8-sig")
        (work/sub).write_text(text,encoding="utf-8")
        cache = folder/info["cache"] if "cache" in info else None
        if cache:
            cache.mkdir(exist_ok=True)
            if cache.resolve() != cache:
                raise ValueError("changed")
        clips=[]
        for i,(a,b) in enumerate(groups):
            movie=out/f"overlay-{i+1:04}.mov"
            with studio.lock:
                studio.state.update(part=i+1,parts=len(groups),progress=0)
            if cache:
                studio.check(folder)
                part, mark = cache/f"{i}.mov", cache/f"{i}.sha256"
                if part.exists() or mark.exists():
                    if (part.resolve()!=part or mark.resolve()!=mark or not part.is_file()
                            or not mark.is_file() or mark.stat().st_size!=64):
                        raise ValueError("cache")
                    with part.open("rb") as stream:
                        if hashlib.file_digest(stream,"sha256").hexdigest()!=mark.read_text():
                            raise ValueError("cache")
                    clips.append((a,b,target/movie.name))
                    continue
            # Shift PTS before libass evaluates animation tags, reset it for each output file.
            render="ass" if sub.endswith(".ass") else "subtitles"
            studio.run([studio.tools()[0],"-nostdin","-n","-loglevel","error","-progress","pipe:1",
                        "-f","lavfi","-i",f"color=c=black@0:s={w}x{h}:r={fps},format=rgba",
                        "-vf",f"setpts=PTS+{a},{render}={sub}:alpha=1,setpts=PTS-STARTPTS,unpremultiply=inplace=1,format=yuva444p10le",
                        "-r",str(fps),"-fps_mode","cfr","-frames:v",str(b-a),"-an","-c:v","prores_ks","-profile:v","4","-alpha_bits","16",str(movie)],
                       work,float((b-a)/fps))
            if cache:
                with movie.open("rb") as stream:
                    digest = hashlib.file_digest(stream,"sha256").hexdigest()
                movie.rename(part)
                with mark.open("x",encoding="ascii") as stream:
                    stream.write(digest)
            clips.append((a,b,target/movie.name))
        if clips and str(fps) in RATES:
            xml_sequence(out/"overlay.xml",clips,fps,w,h)
        studio.check(folder)
        if cache:
            for i,(_,_,path) in enumerate(clips):
                (cache/f"{i}.mov").rename(out/path.name)
                (cache/f"{i}.sha256").unlink()
            try:
                cache.rmdir()
            except OSError:
                pass
        out.rename(target)
    return target
