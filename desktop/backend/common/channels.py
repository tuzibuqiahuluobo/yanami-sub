"""Local caption subscriptions. Never store signed track URLs or media."""
from __future__ import annotations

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


class CaptionSubscriptions:
    def __init__(self, root, request):
        self.path = root / "caption-subscriptions.json"
        self.request = request
        self.lock = threading.Lock()

    def run(self, action, account="", automatic=False, *, directory=None, language=""):
        if not self.lock.acquire(blocking=False):
            raise ValueError("正在检查订阅，请稍后再试 / Subscription check in progress")
        try:
            data = json.loads(self.path.read_text("utf-8")) if self.path.exists() else {}
            def snapshot():
                return {"accounts": list(data), "downloads": {
                    k: v["download"] for k, v in data.items() if v.get("download")}}

            if action == "list":
                return snapshot()
            key = channel_url(account)
            result = {}
            if action == "add":
                data.setdefault(key, {"seen": {}, "cursor": 0})
            elif action == "remove":
                data.pop(key, None)
            elif action == "download" and key in data:
                if directory and not re.fullmatch(r"[a-zA-Z0-9_-]{1,40}", language):
                    raise ValueError("请输入语言代码，例如 ja / Enter a language code")
                data[key]["download"] = {"path": str(directory), "language": language} if directory else None
            elif action == "check" and key in data:
                result = self._check(key, data[key], automatic is True)
            else:
                raise ValueError("Unknown subscription")
            write_atomic(self.path, json.dumps(data, ensure_ascii=False))
            return {**snapshot(), **result}
        finally:
            self.lock.release()

    def _check(self, key, state, automatic):
        # Recheck the newest upload plus a rotating slice, including old uploads
        # with zero tracks. A failed inspection is never recorded as empty.
        def page(offset):
            return self.request({"action": "channel", "account": key, "offset": offset})

        head = page(0)
        cursor = state["cursor"]
        block = cursor // 30 * 30
        current = page(block) if block else head
        rows = current["videos"]
        start = cursor % 30
        batch = rows[start:start + 3]
        end = start + len(batch)
        state["cursor"] = block + end if end < len(rows) else current["next"] or 0
        updates, errors = [], []
        for vid, row in {r["id"]: r for r in head["videos"][:1] + batch}.items():
            try:
                media = self.request({"action": "inspect", "captions": True,
                                      "url": "https://www.youtube.com/watch?v=" + vid})
            except (ValueError, OSError) as exc:
                errors.append(str(exc)[:300])
                continue
            tracks = {("auto:" if t["automatic"] else "manual:") + t["language"]
                      for t in media["tracks"] if automatic or not t["automatic"]}
            previous = set(state["seen"].get(vid, []))
            if tracks - previous:
                updates.append(row)
            state["seen"][vid] = sorted(previous | tracks)
            config = state.get("download")
            if config:
                from desktop.backend.common.link_names import link_subtitle_stem

                lang = config["language"]
                kind = next((k for k in ("manual:", "auto:") if k + lang in tracks), None)
                saved = state.setdefault("saved", [])
                if not kind or [vid, kind + lang] in saved:
                    continue
                name = f"{link_subtitle_stem(row['title'])}.{vid}.{kind[:-1]}.{lang}.srt"
                destination = Path(config["path"]) / name
                try:
                    if not destination.exists():
                        self.request({"action": "save", "url": "https://www.youtube.com/watch?v=" + vid,
                                      "language": lang, "automatic": kind == "auto:", "extension": "srt",
                                      "destination": str(destination)})
                    saved.append([vid, kind + lang])
                except (ValueError, OSError) as exc:
                    errors.append(str(exc)[:300])
        return {"updates": updates, "errors": errors, "cursor": state["cursor"]}
