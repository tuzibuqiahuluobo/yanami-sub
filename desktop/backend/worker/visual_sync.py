"""Local visual side-track matching; no network or model calls."""
import json
import base64
from pathlib import Path
import subprocess
import sys

import numpy as np

HZ = 3
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def local_video(path):
    file = Path(path)
    if not file.is_file() or file.suffix.lower() not in {
        ".mp4", ".mkv", ".webm", ".mov", ".avi", ".flv", ".ts", ".m4v", ".mpeg", ".mpg", ".m2ts", ".wmv"
    }:
        raise ValueError("请选择本地视频 / Select a local video")
    return str(file.resolve())


def frames(path, region=None, survey=False):
    from finesub.media.ffmpeg import resolve_ffmpeg
    file = Path(local_video(path))
    w, h = (96, 54) if survey else (16, 9)
    filters = ["setpts=PTS-STARTPTS", f"fps={1 if survey else HZ}"]
    if region:
        x, y, width, height = region
        filters.append(f"crop=iw*{width}:ih*{height}:iw*{x}:ih*{y}")
    filters.append(f"scale={w}:{h}:flags=area,format=gray")
    limit = (21600 if survey else HZ * 21600)
    result = subprocess.run([
        resolve_ffmpeg(), "-nostdin", "-v", "error", "-protocol_whitelist", "file",
        "-i", str(file.resolve()), "-map", "0:V:0", "-an", "-vf", ",".join(filters),
        "-frames:v", str(limit + 1), "-f", "rawvideo", "pipe:1",
    ], capture_output=True, creationflags=FLAGS, timeout=2700)
    data = np.frombuffer(result.stdout, np.uint8).reshape(-1, h, w)
    if result.returncode or len(data) < (4 if survey else 12) or len(data) > limit:
        raise ValueError("视频解码失败或时长不在 4 秒至 6 小时内 / Check video and FFmpeg")
    return data


def features(images):
    # Downweight overlay-heavy edges and ignore nearly featureless frames.
    a = images.astype(np.float32)
    a -= a.mean(axis=(-2, -1), keepdims=True)
    a[..., -2:, :] *= .45
    a[..., :, [0, -1]] *= .65
    a = a.reshape(len(a), -1)
    return a / np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 65)


def find_region(survey, original):
    """Search relative rectangles over a sparse sample, then refine the winner."""
    sample = survey[np.linspace(0, len(survey)-1, min(16, len(survey)), dtype=int)]
    bank = features(original[::max(1, len(original)//480)])
    integral = np.pad(sample.astype(np.int32).cumsum(1).cumsum(2), ((0,0),(1,0),(1,0)))
    def score(boxes):
        best = (-1, None)
        for start in range(0, len(boxes), 64):
            chunk = np.asarray(boxes[start:start+64])
            x, y, w, h = chunk.T
            cols = np.rint(x[:,None]+np.arange(17)*w[:,None]/16).astype(int)
            rows = np.rint(y[:,None]+np.arange(10)*h[:,None]/9).astype(int)
            sums = integral[:, rows[:, :, None], cols[:, None, :]]
            crops = np.diff(np.diff(sums, axis=2),axis=3) / (np.diff(cols)[:,None,:]*np.diff(rows)[:,:,None])
            sims = (features(crops.reshape(-1, 9, 16)) @ bank.T).max(1).reshape(len(sample), -1)
            scores = np.sort(sims, axis=0)[-max(3, len(sample)//2):].mean(0)
            scores += .015 * (w*h / (96*54))
            i = scores.argmax()
            if scores[i] > best[0]:
                best = (scores[i], chunk[i])
        return best[1]
    rough = [(x,y,w,h) for w in range(24,97,8) for h in [round(w*9/16)]
             for x in sorted(set(range(0,97-w,5)) | {96-w})
             for y in sorted(set(range(0,55-h,3)) | {54-h})]
    left, top, width, height = score(rough)
    fine = [(x,y,w,h) for x in range(left-3,left+4) for y in range(top-2,top+3)
            for w in range(width-4,width+5,2) for h in range(height-3,height+4)
            if x>=0 and y>=0 and x+w<=96 and y+h<=54]
    return (score(fine) / np.array([96,54,96,54])).tolist()

def match(original, recording):
    """Vote for local time offsets at several speeds; allow backward jumps."""
    ref, query = features(original), features(recording)
    # Bound the candidate matrix for long streams. Recheck at full sampling rate.
    stride = max(1, (len(ref)+11999)//12000)
    bank = ref[::stride]
    hits = []
    for start in range(0, len(query), 128):
        sims = query[start:start+128] @ bank.T
        idx = np.argpartition(sims, -5, axis=1)[:, -5:] * stride
        hits.append(idx)
    candidates = np.concatenate(hits)
    # Check neighbouring frames, never infer a moving timeline from a paused shot.
    motion = np.abs(np.diff(recording.astype(np.float32), axis=0)).mean((1,2))
    moving = np.r_[False, motion > 1.2] | np.r_[motion > 1.2, False]
    best = np.zeros(len(query))
    position = np.zeros(len(query))
    ambiguous = np.zeros(len(query), dtype=bool)

    for start in range(0, len(query), 512):
        t = np.arange(start, min(start+512, len(query)))
        options = (candidates[t,:,None] + np.arange(-(stride//2), stride//2+1)).reshape(len(t), -1)
        for speed in (1., 2., .5, 1.5, 3., 4., 1.25, .75):
            total = np.zeros_like(options, dtype=float)
            count = np.zeros(len(t))
            for delta in (-4,-2,-1,0,1,2,4):
                u = t+delta
                v = options+round(delta*speed)
                valid = (u>=0)&(u<len(query))
                u = u.clip(0,len(query)-1)
                weight = valid * moving[u] * (2 if delta==0 else 1)
                corr = np.einsum("ij,ikj->ik",query[u],ref[v.clip(0,len(ref)-1)])
                total += weight[:,None] * np.where((v>=0)&(v<len(ref)),corr,0)
                count += weight
            score = total / np.maximum(count[:,None],1)
            win = score.argmax(1)
            values = score[np.arange(len(t)),win]
            take = (values>best[t]) & moving[t] & (count>=4)
            far = np.abs(options-options[np.arange(len(t)),win,None]) > HZ*2
            tied = (far & (score >= values[:,None]-.003)).any(1)
            ambiguous[t[take]] = tied[take]
            best[t[take]] = values[take]
            position[t[take]] = options[np.arange(len(t)),win][take]


    segments = []
    i = 0
    while i < len(query):
        if best[i] < .80:
            i += 1
            continue
        stop = i+1
        while stop < len(query) and best[stop]>=.80 and -1 <= position[stop]-position[stop-1] <= 5:
            if stop-i>=6:
                predicted = position[i]+(position[stop-1]-position[i])*(stop-i)/(stop-1-i)
                if abs(position[stop]-predicted)>1.5:
                    break
            stop += 1
        if stop-i >= 5:
            times = np.arange(i,stop)+.5
            slope, offset = np.polyfit(times,position[i:stop]+.5,1)
            error = np.abs(times*slope+offset-position[i:stop]-.5)
            if .35 <= slope <= 4.3 and np.median(error)<1.3:
                segments.append(dict(start=i/HZ,end=stop/HZ,source=max(0.,float((i*slope+offset)/HZ)),
                                     speed=float(slope),score=float(best[i:stop].mean()), ambiguous=bool(ambiguous[i:stop].mean()>.25)))
        i = stop
    return segments


def analyse(body):
    if "frame" in body:
        from finesub.media.ffmpeg import resolve_ffmpeg
        raw = subprocess.run([resolve_ffmpeg(), "-nostdin", "-v", "error", "-ss",
                              str(max(0, min(21600, float(body["seconds"])))), "-protocol_whitelist", "file",
                              "-i", local_video(body["frame"]), "-map", "0:V:0", "-frames:v", "1",
                              "-vf", "scale=720:-2", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1"],
                             capture_output=True, creationflags=FLAGS, timeout=30)
        if not raw.stdout:
            raise ValueError("无法读取画面，请调整预览时间 / Frame unavailable")
        return {"image":"data:image/jpeg;base64," + base64.b64encode(raw.stdout).decode()}
    original = frames(body["original"])
    path = body["recording"]
    region = body.get("region","auto")
    if region == "auto":
        region = find_region(frames(path, survey=True), original)
    else:
        region = [float(v)/100 for v in region.split(",")]
        x,y,w,h = region
        if not (0<=x and 0<=y and .05<=w<=1-x+1e-6 and .05<=h<=1-y+1e-6):
            raise ValueError("画面区域超出范围 / Invalid crop")
    recording = frames(path, region)
    segments = match(original, recording)
    if not segments:
        raise ValueError("未找到连续匹配画面，请检查视频或调整区域 / No reliable match")
    return dict(segments=segments, duration=len(recording)/HZ, region=region)


if __name__ == "__main__":
    try:
        print(json.dumps({"ok":True,"data":analyse(json.loads(sys.stdin.readline()))}))
    except Exception as error:
        print(json.dumps({"ok":False,"error":{"message":str(error)}}))
