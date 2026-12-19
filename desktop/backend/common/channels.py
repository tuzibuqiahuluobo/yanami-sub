"""Local caption subscriptions. Never store signed track URLs or media."""
from __future__ import annotations

import hashlib
import time
import uuid
import json
import re
import threading
from pathlib import Path
from urllib.parse import unquote, urlsplit

from finesub_bootstrap.fsops import write_atomic


def channel_url(account: str) -> str:
    if not isinstance(account, str) or len(account) > 512:
        raise ValueError("Invalid YouTube account")
    value = account.strip()
    if re.match(r"^(?:https?://)?(?:(?:www|m)\.)?youtube\.com/", value, re.I):
        value = unquote(urlsplit(value if "://" in value else "https://" + value).path).strip("/")
        value = value.removesuffix("/videos")
    elif re.fullmatch(r"UC[\w-]{22}", value, re.ASCII):
        value = "channel/" + value
    elif not value.startswith("@"):
        value = "@" + value
    if not re.fullmatch(r"(?:@|channel/|user/|c/)[\w.-]{1,100}", value) or value.split("/")[-1] in (".", ".."):
        raise ValueError("请输入 YouTube @账号或频道链接 / Enter a YouTube handle or channel URL")
    return "https://www.youtube.com/" + value + "/videos"


DAY = 86400


def video(row):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", row["id"]):
        raise ValueError("Invalid video ID")
    return {"id": row["id"], "title": str(row["title"])[:250]}


def interval(age, favorite):
    if favorite or age < DAY:
        return 1800
    if age < 3 * DAY:
        return 7200
    if age < 7 * DAY:
        return 21600
    return DAY if age < 30 * DAY else 7 * DAY


def retry(item, message, now):
    item["error"] = str(message)[:240]
    item["tries"] = item.get("tries", 0) + 1
    item["due"] = now + (300, 900, 3600)[min(2, item["tries"] - 1)]


def normalize(lang):
    lang = lang.lower().removesuffix("-orig").replace("_", "-")
    return {"zh": "zh-hans", "zh-cn": "zh-hans", "zh-tw": "zh-hant"}.get(lang, lang)


def choose(tracks, config):
    choices = []
    for lang in config["languages"]:
        candidates = [k for k in tracks if normalize(k.split(":", 1)[1]) == normalize(lang)]
        if candidates:
            choices.append(min(candidates, key=lambda k: (k.startswith("auto:"), k.endswith("-orig"), k)))
            if not config["all"]:
                break
    return list(dict.fromkeys(choices))


def languages(values):
    if not isinstance(values, list) or not 1 <= len(values) <= 12 or not all(
            isinstance(v, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,40}", v) for v in values):
        raise ValueError("请选择字幕语言 / Choose languages")
    return values


def record(row, now, fresh=False):
    return {**video(row), "created": now, "fresh": fresh, "due": 0, "tracks": {}, "known": {}}


def channel(account, cid=""):
    return {"url": account, "cid": cid, "videos": {}, "due": 0, "index": 0, "todo": [],
            "paused": False, "last": 0, "download": None}


class CaptionSubscriptions:
    """Single writer. Release the lock during slow network calls, never during checkpoints."""
    def __init__(self, root, request, clock=time.time):
        self.path = root / "caption-watch-v2.json"
        self.request = request
        self.clock = clock
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.thread = None
        self.data = None
        self.active = ""
        self.fault = ""
        self.turn = 0
        self.slot = 0

    def _load(self):
        if self.data is not None:
            return
        if self.path.exists():
            self.data = json.loads(self.path.read_text("utf-8"))
            return
        data = {"channels": {}, "news": [], "jobs": [], "history": [], "refresh": True, "automatic": False}
        old = self.path.with_name("caption-subscriptions.json")
        if old.exists():
            for url, src in json.loads(old.read_text("utf-8")).items():
                ch = data["channels"].setdefault(channel_url(url), channel(channel_url(url)))
                for vid, tracks in src["seen"].items():
                    row = record({"id": vid, "title": vid}, self.clock())
                    row.update(known=dict.fromkeys(tracks, ""), checked=True)
                    ch["videos"][vid] = row
                cfg = src.get("download")
                if cfg:
                    ch["download"] = {"path": cfg["path"], "languages": [cfg["language"]],
                                      "all": False, "since": 0}
                ch["legacy"] = src.get("saved", [])
        self.data = data

    def _save(self):
        write_atomic(self.path, json.dumps(self.data, ensure_ascii=False, separators=(",", ":")))

    def _snapshot(self):
        accounts, favorites = [], []
        for ch in self.data["channels"].values():
            rows = ch["videos"].values()
            accounts.append({k: v for k, v in ch.items() if k not in ("videos", "legacy", "todo")} |
                            {"pending": len(ch["todo"]), "total": len(rows),
                             "failures": sum(bool(v.get("error")) for v in rows),
                             "checked": sum(bool(v.get("checked")) for v in rows)})
            favorites.extend({**video(r), "account": ch["url"]} for r in rows if r.get("watch"))
        return {"accounts": accounts, "favorites": favorites, "news": self.data["news"],
                "jobs": self.data["jobs"], "history": self.data["history"][:200],
                "active": self.active, "fault": self.fault}

    def _find(self, url, cid=None):
        return next((c for c in self.data["channels"].values()
                     if (cid and c["cid"] == cid) or c["url"] == url or
                     ("/@" in url and url.casefold() == c["url"].casefold())), None)

    def run(self, action, payload=None, directory=None, *, start=False):
        p = payload or {}
        with self.lock:
            self._load()
            db = self.data
            if action == "settings":
                if db["automatic"] != bool(p["automatic"]):
                    for ch in db["channels"].values():
                        for row in ch["videos"].values():
                            if any(k.startswith("auto:") for k in row["tracks"]):
                                row["due"] = 0
                db.update(refresh=p["refresh"] is True, automatic=p["automatic"] is True)
            elif action == "read":
                keys = set(p["keys"])
                for event in db["news"]:
                    if event["key"] in keys:
                        event["read"] = True
            elif action == "export":
                path = Path(directory) / f"caption-history-{uuid.uuid4().hex[:8]}.json"
                with path.open("x", encoding="utf-8") as output:
                    json.dump([{k: v for k, v in r.items() if k != "folder"} for r in db["history"]],
                              output, ensure_ascii=False)
            elif action == "import":
                path = Path(directory)
                if path.stat().st_size > 16 * 1024 * 1024:
                    raise ValueError("Backup too large")
                rows = json.loads(path.read_text("utf-8-sig"))
                if not isinstance(rows, list):
                    raise ValueError("Invalid history")
                known = {(r["id"], r["track"], r["digest"]) for r in db["history"]}
                imported = []
                for row in rows:
                    identity = (row["id"], row["track"], row["digest"])
                    if identity not in known:
                        imported.append({**video(row), "track": str(row["track"])[:80],
                                         "time": int(row["time"]), "file": str(row["file"])[:250],
                                         "digest": str(row["digest"])[:64]})
                        known.add(identity)
                db["history"] = imported + db["history"]
            elif action == "batch":
                if directory:
                    videos = [video(row) for row in p["videos"][:500]]
                    cfg = {"languages": languages(p["languages"]), "all": bool(p["all"]), "path": directory,
                           "force": bool(p.get("force"))}
                    for row in videos:
                        self._enqueue(row, "", "", cfg)
            elif action in ("cancelJob", "retryJob"):
                for job in db["jobs"][:]:
                    if job["key"] == p["key"]:
                        if action == "cancelJob":
                            db["jobs"].remove(job)
                        else:
                            job.update(due=0, tries=0, error="")
            elif action != "list":
                self._command(action, p, directory)
            if action != "list":
                self._save()
                self.wake.set()
            if start and self.thread is None:
                self.thread = threading.Thread(target=self._loop, daemon=True, name="caption-watch")
                self.thread.start()
            return self._snapshot()

    def _command(self, action, p, directory):
        db = self.data
        url = channel_url(p["account"])
        cid = p.get("cid", "")
        if cid and not re.fullmatch(r"UC[A-Za-z0-9_-]{22}", cid):
            raise ValueError("Invalid channel ID")
        ch = self._find(url, cid)
        if action == "add":
            initial = [video(r) for r in p.get("initial", [])[:30]]
            if not ch:
                ch = db["channels"][url] = channel(url, cid)
            if cid and not ch["cid"]:
                ch["cid"] = cid
            for row in initial:
                ch["videos"].setdefault(row["id"], record(row, self.clock()))
            if p.get("initial") and not ch.get("anchor"):
                ch["anchor"] = p["initial"][0]["id"]
            ch["due"] = 0
            return
        if not ch:
            raise ValueError("请先订阅频道 / Subscribe first")
        url = ch["url"]
        if action == "download":
            languages(p["languages"])
        if action in ("download", "remove", "stop"):
            db["jobs"] = [j for j in db["jobs"] if j["account"] != url]
            ch["download"] = None
            if action == "remove":
                del db["channels"][url]
            elif action == "download" and directory:
                ch.pop("legacy", None)
                since = 0 if p["fill"] else self.clock()
                ch["download"] = {"path": directory, "languages": languages(p["languages"]),
                                  "all": bool(p["all"]), "since": since}
                if not since:
                    for row in ch["videos"].values():
                        self._auto(ch, row, set(row["tracks"]))
        elif action == "watch":
            v = video(p["video"])
            row = ch["videos"].setdefault(v["id"], record(v, self.clock()))
            row.update(watch=bool(p["watch"]), due=0)
        elif action in ("pause", "resume", "cancel"):
            ch["paused"] = action == "pause"
            if action == "cancel":
                ch.update(todo=[], scan=None, manual=None, index=None)
        elif action in ("full", "latest", "retry", "missing"):
            ch.update(paused=False, due=0)
            if action == "full":
                ch.update(index=0, scan="full", indexError="")
            selected = [v for v, r in ch["videos"].items()
                        if action == "full" or (action == "retry" and r.get("error"))
                        or (action == "missing" and not self._visible(r))]
            ch["todo"] = list(dict.fromkeys(selected + ch["todo"]))
            ch["manual"] = action
            if action == "retry":
                if selected and not ch.get("error"):
                    ch.update(manual=None, due=self.clock() + 900)
            if action == "retry":
                for j in db["jobs"]:
                    if j["account"] == url:
                        j.update(due=0, tries=0, error="")
        else:
            raise ValueError("Unknown subscription action")

    def _visible(self, row):
        return {k for k in row["tracks"] if self.data["automatic"] or k.startswith("manual:")}

    def _enqueue(self, row, account, track, config):
        jobs = self.data["jobs"]
        if not any(j["id"] == row["id"] and j["track"] == track and j["config"] == config for j in jobs):
            jobs.append({**video(row), "config": config, "track": track, "account": account,
                         "key": uuid.uuid4().hex, "due": 0})

    def _auto(self, ch, row, changes):
        cfg = ch["download"]
        if cfg:
            for track in choose(self._visible(row), cfg):
                if not cfg["since"] or track in changes:
                    self._enqueue(row, ch["url"], track, cfg)

    def _loop(self):
        while True:
            try:
                worked = self.step()
                self.fault = ""
            except Exception as exc:
                self.fault = str(exc)[:250]
                worked = False
            self.wake.wait(6 if worked else 45)
            self.wake.clear()

    def _remote(self, payload):
        self.lock.release()
        try:
            return self.request(payload)
        finally:
            self.lock.acquire()

    def step(self):
        """One network unit per turn, rotating accounts and reserving download slots."""
        with self.lock:
            self._load()
            now = self.clock()
            db = self.data
            channels = list(db["channels"].values())
            job = next((j for j in db["jobs"] if j["due"] <= now and j.get("tries", 0) < 4), None)
            self.slot += 1
            try:
                if channels and (not job or self.slot % 2):
                    for _ in channels:
                        ch = channels[self.turn % len(channels)]
                        self.turn += 1
                        if ch["paused"]:
                            continue
                        self.active = ch["url"]
                        manual = ch.get("manual")
                        if (db["refresh"] or manual) and ch["due"] <= now:
                            self._page(ch, now, True)
                            break
                        rows = ch["videos"]
                        urgent = [v for v, r in rows.items() if r["due"] <= now and
                                  (r.get("watch") or r.get("error") or r.get("fresh")
                                   or (r.get("checked") and now - r.get("published", 0) < DAY))] if db["refresh"] else []
                        urgent.sort(key=lambda v: (not rows[v].get("fresh"), not rows[v].get("watch"), rows[v]["due"]))
                        targets = list(dict.fromkeys(urgent[:2] + ch["todo"][:3]))[:3]
                        if not targets and (ch.get("scan") or db["refresh"]) and ch["index"] is not None and (
                                (ch.get("scan") and not ch.get("indexError")) or ch.get("indexDue", 0) <= now):
                            self._page(ch, now, False)
                            break
                        if not targets and db["refresh"]:
                            pending = [r for r in rows.values() if r["due"] <= now]
                            pending.sort(key=lambda r: (not r.get("watch"), not r.get("fresh"),
                                                       not r.get("error"), r["due"] or r["created"]))
                            targets = [r["id"] for r in pending[:3]]
                            # Reserve capacity for aging captions during a long initial crawl.
                            overdue = [r for r in pending if r.get("checked") and r["id"] not in targets]
                            if overdue and targets and not rows[targets[-1]].get("checked"):
                                targets[-1] = min(overdue, key=lambda r: r["due"])["id"]
                        if targets:
                            self._inspect(ch, targets, now)
                            break
                    else:
                        if not job:
                            return False
                        self._download(job, now)
                elif job:
                    self._download(job, now)
                else:
                    return False
                self._save()
                return True
            finally:
                self.active = ""

    def _page(self, ch, now, head):
        manual = ch.pop("manual", None) if head else None
        offset = ch.get("continuation", 0) if head else ch["index"]
        scan = ch.get("scan")
        try:
            data = self._remote({"action": "channel", "account": ch["url"], "offset": offset,
                                 "size": 30 if head else 150})
        except Exception as exc:
            if head:
                retry(ch, exc, now)
            else:
                ch.update(indexDue=now + 300, indexError=str(exc)[:240])
            return
        if self._find(ch["url"]) is not ch or (not head and (scan != ch.get("scan") or ch["index"] is None)):
            return
        cid = data.get("channelId") or ""
        if re.fullmatch(r"UC[A-Za-z0-9_-]{22}", cid):
            other = next((x for x in self.data["channels"].values() if x is not ch and x["cid"] == cid), None)
            if other:
                for vid, row in ch["videos"].items():
                    other["videos"].setdefault(vid, row)
                other["download"] = other["download"] or ch["download"]
                del self.data["channels"][ch["url"]]
                return
            ch["cid"] = cid
        rows = ch["videos"]
        entries = data["videos"]
        boundary = ch.get("anchor")
        before = bool(boundary)
        new = []
        for v in entries:
            vid = v["id"]
            if vid == boundary or vid in ch.get("markers", []):
                before = False
            if vid not in rows:
                fresh = head and before
                rows[vid] = record(v, now, fresh)
                if fresh or ch.get("scan") or (not boundary and head):
                    new.append(vid)
            rows[vid]["title"] = v["title"]
        if head:
            ch.update(last=now, error="", tries=0, due=now + 900)
            if entries and not offset:
                ch["pendingAnchor"] = entries[0]["id"]
                ch["pendingMarkers"] = [v["id"] for v in entries[:10]]
            if before and data["next"] is not None:
                ch.update(continuation=data["next"], due=0)
                if manual:
                    ch["manual"] = manual
            else:
                ch["anchor"] = ch.pop("pendingAnchor", boundary)
                ch["markers"] = ch.pop("pendingMarkers", [])
                ch["continuation"] = 0
            if manual == "latest":
                new.extend(v["id"] for v in entries[:10])
            if manual == "missing":
                new.extend(v["id"] for v in entries if not self._visible(rows[v["id"]]))
            if not ch.get("initialized"):
                ch["initialized"] = True
                new.extend(v["id"] for v in entries[:3])
        else:
            ch.update(index=data["next"], indexDue=now + 300, indexError="")
            if data["next"] is None:
                ch["scan"] = None
        ch["todo"] = list(dict.fromkeys(new + ch["todo"]))

    def _inspect(self, ch, targets, now):
        rows = ch["videos"]
        items = []
        for vid in targets:
            row = rows[vid]
            recent = now - row.get("published", row["created"]) < 7 * DAY
            cfg = ch.get("download") or {"languages": ["ja", "zh", "en"]}
            items.append({"id": vid, "revision": recent or bool(row.get("watch")),
                          "languages": cfg["languages"], "cycle": row.get("cycle", 0)})
        try:
            results = self._remote({"action": "scan", "items": items})
        except Exception as exc:
            results = {v: {"error": str(exc)} for v in targets}
        if self._find(ch["url"]) is not ch:
            return
        for vid in targets:
            if vid in ch["todo"]:
                ch["todo"].remove(vid)
            row = rows[vid]
            info = results.get(vid, {"error": "No response"})
            if info.get("error"):
                retry(row, info["error"], now)
                continue
            published = info.get("published") or row["created"]
            known = row["known"]
            row["tracks"] = info["tracks"]
            changes, revisions = set(), []
            for key in self._visible(row):
                digest = row["tracks"][key]
                revised = digest and known.get(key) and digest != known[key]
                if revised:
                    revisions.append(key)
                if revised or (key not in known and (row.get("checked") or row["fresh"])):
                    changes.add(key)
                known[key] = digest or known.get(key, "")
            if changes and self._find(ch["url"]) is ch:
                event = {**video(row), "account": ch["url"], "key": uuid.uuid4().hex, "time": now,
                         "tracks": sorted(changes), "revisions": revisions, "read": False}
                self.data["news"].insert(0, event)
            row.update(checked=True, fresh=False, cycle=row.get("cycle", 0)+1, published=published, error="", tries=0,
                       due=now + interval(now - published, row.get("watch")))
            self._auto(ch, row, changes)

    def _download(self, job, now):
        from desktop.backend.common.link_names import link_subtitle_stem

        self.active = job["title"]
        db = self.data
        cfg = job["config"]
        vid = job["id"]
        try:
            if not job["track"]:
                info = self._remote({"action": "scan", "items": [{"id": vid, "revision": []}]})[vid]
                if info.get("error"):
                    raise ValueError(info["error"])
                selected = choose(self._visible(info), cfg)
                if not selected:
                    raise ValueError("没有匹配语言的字幕 / No matching track")
                if job not in db["jobs"]:
                    return
                for key in selected:
                    self._enqueue(job, "", key, cfg)
            else:
                kind, lang = job["track"].split(":", 1)
                if not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", lang):
                    raise ValueError("Invalid track")
                if kind == "auto" and not db["automatic"]:
                    db["jobs"].remove(job)
                    return
                folder = Path(cfg["path"])
                stem = f"{link_subtitle_stem(job['title'])}.{vid}.{kind}.{lang}"
                path = folder / (stem + ".srt")
                def matches(r):
                    return (r["id"], r["track"], r.get("folder")) == (vid, job["track"], str(folder))

                last = next((r for r in db["history"] if matches(r)), None)
                legacy = db["channels"].get(job["account"], {}).get("legacy", [])
                if not last and [vid, job["track"]] in legacy and path.is_file() and path.stat().st_size:
                    db["jobs"].remove(job)
                    return
                if last and not cfg.get("force"):
                    existing = folder / last["file"]
                    if existing.is_file() and existing.stat().st_size <= 12 * 1024 * 1024 and (
                            hashlib.sha256(existing.read_bytes()).hexdigest() == last["digest"]):
                        db["jobs"].remove(job)
                        return
                if path.exists():
                    path = folder / f"{stem}.{job['key'][:10]}.srt"
                self._remote({"action": "save", "url": "https://www.youtube.com/watch?v=" + vid,
                              "language": lang, "automatic": kind == "auto:", "extension": "srt",
                              "destination": str(path)})
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                db["history"].insert(0, {**video(job), "track": job["track"], "time": now,
                                         "file": path.name, "digest": digest, "folder": str(folder)})
            if job in db["jobs"]:
                db["jobs"].remove(job)
        except Exception as exc:
            retry(job, exc, now)
