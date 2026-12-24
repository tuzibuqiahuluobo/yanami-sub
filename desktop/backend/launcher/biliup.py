"""Pinned standalone CLI. No browser profile, raw CLI output or reusable publish approval."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import uuid

from finesub_bootstrap import secrets

EXE_HASH = "854f0c491c3d12bbbb6d9a5c18209364dc8148e7889d6ad6d8763314aefffc43"


def executable():
    path = (
        Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
        / "biliup"
        / "biliup.exe"
    )
    if (
        not path.is_file()
        or path.is_symlink()
        or hashlib.sha256(path.read_bytes()).hexdigest() != EXE_HASH
    ):
        raise ValueError("component")
    return path


def vault():
    root = Path(os.environ["LOCALAPPDATA"]) / "YanamiSub-Biliup"
    if not root.is_absolute() or str(root).startswith("\\\\"):
        raise ValueError("vault")
    root.mkdir(exist_ok=True)
    if root.is_symlink() or root.is_junction():
        raise ValueError("vault")
    return root / "session.dat"


def protect(raw):
    key = secrets.new_master()
    wrapped = secrets.wrap_master(key)
    if not secrets.account_bound(wrapped):
        raise ValueError("vault")
    return json.dumps([wrapped, secrets.seal(raw, key)])


def restore(token):
    wrapped, payload = json.loads(token)
    if not secrets.account_bound(wrapped):
        raise ValueError("vault")
    return secrets.open_(payload, secrets.unwrap_master(wrapped))


def metadata(fields, folder):
    tags = [
        x.strip() for x in fields["tags"].replace("，", ",").split(",") if x.strip()
    ]
    tid = fields["category"].strip()
    if (
        not tid.isascii()
        or not tid.isdecimal()
        or not 0 < int(tid) <= 65535
        or not tags
        or len(tags) > 12
        or any(len(x) > 20 for x in tags)
        or not 0 < len(fields["title"].strip()) <= 80
        or fields["rights"] not in ("original", "repost")
    ):
        raise ValueError("postmeta")
    cover = next(
        (
            str(p)
            for p in folder.glob("cover.*")
            if p.suffix.lower() in (".jpg", ".jpeg", ".png")
        ),
        "",
    )
    return dict(
        title=fields["title"].strip(),
        tag=",".join(tags),
        tid=int(tid),
        copyright=1 if fields["rights"] == "original" else 2,
        source=fields["source"] if fields["rights"] == "repost" else "",
        desc=fields["description"],
        cover=cover,
    )


class Biliup:
    def __init__(self, studio):
        self.studio = studio
        self.lock = threading.Lock()
        self.session = None
        self.process = None
        self.cancelled = threading.Event()
        self.action = None
        self.uploads = {}

    def shutdown(self):
        self.cancelled.set()
        process = self.process
        if process and process.poll() is None:
            process.terminate()

    def _cli(self, work, *args, interactive=False, timeout=25):
        if self.cancelled.is_set():
            raise ValueError("cancelled")
        env = {
            k: v
            for k, v in os.environ.items()
            if k.upper()
            in {
                "SYSTEMROOT",
                "WINDIR",
                "PATH",
                "LOCALAPPDATA",
                "APPDATA",
                "USERPROFILE",
                "HTTP_PROXY",
                "HTTPS_PROXY",
                "NO_PROXY",
                "ALL_PROXY",
                "COMSPEC",
                "PATHEXT",
            }
        }
        env.update(BILIUP_CONFIG_DIR=str(work), TEMP=str(work), TMP=str(work))
        cmd = [str(executable()), "-u", str(work / "session.json"), *args]
        opts = (
            {"creationflags": subprocess.CREATE_NEW_CONSOLE}
            if interactive
            else {
                "creationflags": subprocess.CREATE_NO_WINDOW,
                "stdin": subprocess.DEVNULL,
                "stdout": subprocess.PIPE,
                "stderr": subprocess.DEVNULL,
            }
        )
        if not interactive:
            cmd += ["--json", "--no-interactive"]
        with subprocess.Popen(cmd, cwd=work, env=env, **opts) as child:
            self.process = child
            try:
                if self.cancelled.is_set():
                    child.terminate()
                out, _ = child.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise ValueError("cli") from None
            finally:
                self.process = None
            if self.cancelled.is_set():
                raise ValueError("cancelled")
            if child.returncode:
                raise ValueError("cli")
        if interactive:
            return {}
        payload = json.loads(out)
        if payload.get("success") is not True or not isinstance(
            payload.get("data"), dict
        ):
            raise ValueError("cli")
        return payload["data"]

    def request(self, action, data):
        if action == "bili_cancel":
            if self.action in ("bili_login", "bili_upload"):
                self.shutdown()
            return {}
        if not self.lock.acquire(blocking=False):
            raise ValueError("busy")
        try:
            self.cancelled.clear()
            self.action = action
            return self._request(action, data)
        except Exception as exc:
            message = str(exc)
            if message not in (
                "busy",
                "changed",
                "review",
                "duplicate",
                "postmeta",
                "component",
                "vault",
                "offline",
                "unknown",
                "cancelled",
                "account",
                "confirm",
                "invalid",
            ):
                message = {
                    "bili_login": "scan",
                    "bili_status": "unknown",
                    "bili_upload": "transfer",
                    "bili_publish": "uncertain",
                }.get(action, "vault")
            raise ValueError(message) from None
        finally:
            self.action = None
            self.lock.release()

    def _request(self, action, data):
        path = vault()
        if action == "bili_logout":
            path.unlink(missing_ok=True)
            self.session = None
            return {"login": "out"}
        if action not in ("bili_login", "bili_status", "bili_upload", "bili_publish"):
            raise ValueError("invalid")
        if action != "bili_login" and not self.session and not path.exists():
            if action == "bili_status":
                return {"login": "out"}
            raise ValueError("offline")
        with tempfile.TemporaryDirectory(dir=path.parent, prefix="job-") as tmp:
            work = Path(tmp)
            cookie = work / "session.json"
            if action == "bili_login":
                self._cli(
                    work,
                    "auth",
                    "login",
                    "--method",
                    "qrcode",
                    "--yes",
                    interactive=True,
                    timeout=180,
                )
                if not cookie.is_file():
                    raise ValueError("scan")
            else:
                cookie.write_text(
                    restore(self.session or path.read_text("utf-8")), encoding="utf-8"
                )
            info = self._cli(work, "auth", "status", timeout=15)
            uid = str(info.get("uid") or "")
            if not (
                info.get("logged_in") is True
                and info.get("online_verified") is True
                and uid.isdecimal()
                and int(uid) > 0
            ):
                state = (
                    "out"
                    if info.get("status") in ("expired", "missing", "invalid")
                    else "unknown"
                )
                if action == "bili_status":
                    return {"login": state}
                raise ValueError("offline" if state == "out" else "unknown")
            if action == "bili_login":
                token = protect(cookie.read_text("utf-8"))
                if data.get("remember") is True:
                    pending = work / "encrypted"
                    pending.write_text(token, encoding="utf-8")
                    pending.replace(path)
                else:
                    path.unlink(missing_ok=True)
                self.session = token
            if action in ("bili_status", "bili_login"):
                return {"login": "in", "uid": uid, "remember": path.exists()}
            if data.get("uid") != uid:
                raise ValueError("account")
            return self._post(work, action, data, uid)

    def _post(self, work, action, data, uid):
        identifier = data.get("id")
        if data.get("confirm") is not True:
            raise ValueError("confirm")
        video, fields = self.studio.reviewed_package(identifier)
        config = metadata(fields, video.parent)
        record = self.uploads.get(identifier)
        if action == "bili_upload":
            if record:
                raise ValueError("duplicate")
            manifest = self._cli(
                work, "video", "upload-file", str(video), "--yes", timeout=21600
            )
            items = manifest.get("videos")
            if (
                str(manifest.get("account_mid")) != uid
                or not isinstance(items, list)
                or len(items) != 1
                or not items[0].get("filename")
            ):
                raise ValueError("transfer")
            self.studio.reviewed_package(identifier)
            ticket = uuid.uuid4().hex
            self.uploads[identifier] = {
                "manifest": manifest,
                "uid": uid,
                "ticket": ticket,
            }
            return {"posting": "uploaded", "ticket": ticket, "owner": uid}
        if action != "bili_publish" or not record or record["uid"] != uid:
            raise ValueError("account")
        if not record["ticket"] or data.get("ticket") != record["ticket"]:
            raise ValueError("duplicate")
        (work / "videos.json").write_text(
            json.dumps(record["manifest"]), encoding="utf-8"
        )
        (work / "post.json").write_text(json.dumps(config), encoding="utf-8")
        args = [
            "video",
            "publish",
            "--videos-json",
            "videos.json",
            "--config",
            "post.json",
        ]
        try:
            preview = self._cli(work, *args, "--dry-run")
            if (
                preview.get("dry_run") is not True
                or not preview["preview"]["precheck"]["valid"]
            ):
                raise ValueError
        except Exception:
            raise ValueError("postmeta") from None
        self.studio.reviewed_package(identifier)
        record["ticket"] = None
        try:
            result = self._cli(work, *args, "--yes", timeout=180)
            if (
                result.get("submitted") is True
                and result.get("response", {}).get("code") == 0
            ):
                return {
                    "posting": "submitted",
                    "ticket": "",
                    "bvid": str(result.get("bvid") or "")[:32],
                }
        except Exception:
            pass
        return {"posting": "uncertain", "ticket": ""}
