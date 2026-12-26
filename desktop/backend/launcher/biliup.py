"""Pinned standalone CLI. No browser profile, raw CLI output or reusable publish approval."""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import uuid
import shutil
import zipfile
import httpx

from finesub_bootstrap import secrets

EXE_HASH = "854f0c491c3d12bbbb6d9a5c18209364dc8148e7889d6ad6d8763314aefffc43"


ARCHIVE = "biliupR-v1.5.1-x86_64-windows"
ZIP_HASH = "e6dd348029d8144aea2f4bc72133f9496a9c3feda31cd269822efd0157256ed0"


def verified(path):
    if not path.is_file() or path.is_symlink():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == EXE_HASH


def executable():
    pointer = vault().with_name("component-path.txt")
    folders = [Path(getattr(sys,"_MEIPASS",Path(sys.executable).parent)) / "biliup", vault().parent / ARCHIVE]
    if pointer.is_file() and not pointer.is_symlink():
        raw = pointer.read_text(encoding="utf-8")
        if Path(raw).is_absolute() and not raw.startswith(("\\\\","//")):
            folders.append(Path(raw) / ARCHIVE)
    for folder in folders:
        if verified(folder / "biliup.exe"):
            return folder / "biliup.exe"
    raise ValueError("component")


def install_component(cancel, directory):
    try:
        executable()
        return
    except ValueError:
        pass
    if not directory:
        raise ValueError("cancelled")
    from .video_studio import local
    root = local(directory)
    target = root / ARCHIVE
    pointer = vault().with_name("component-path.txt")
    if verified(target/"biliup.exe"):
        pointer.write_text(str(root), encoding="utf-8")
        return
    if shutil.disk_usage(root).free < 200*1024**2:
        raise ValueError("space")
    with tempfile.TemporaryDirectory(dir=root) as temp:
        archive = Path(temp) / "biliup.zip"
        url = "https://github.com/biliup/biliup/releases/download/v1.5.1/" + ARCHIVE + ".zip"
        digest = hashlib.sha256()
        with httpx.stream("GET", url, follow_redirects=True, timeout=35) as response, archive.open("wb") as out:
            response.raise_for_status()
            for part in response.iter_bytes(256*1024):
                if cancel.is_set():
                    raise ValueError("cancelled")
                if out.tell()+len(part) > 128*1024**2:
                    raise ValueError("component")
                digest.update(part)
                out.write(part)
        if digest.hexdigest() != ZIP_HASH:
            raise ValueError("component")
        files = ["THIRD-PARTY-NOTICES.txt", "biliup.exe"]
        with zipfile.ZipFile(archive) as z:
            for name in files:
                with z.open(ARCHIVE + "/" + name) as src, (Path(temp)/name).open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        if not verified(Path(temp)/"biliup.exe"):
            raise ValueError("component")
        target.mkdir(exist_ok=True)
        if target.is_symlink() or target.is_junction():
            raise ValueError("component")
        for name in files:
            (Path(temp)/name).replace(target/name)
        pointer.write_text(str(root), encoding="utf-8")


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
        desc=(
            ("原作者：" + fields["author"].strip() + "\n")
            if fields["rights"] == "repost"
            else ""
        )
        + fields["description"],
        cover=cover,
    )


class Biliup:
    def __init__(self, studio):
        self.studio = studio
        self.lock = threading.Lock()
        self.session = None
        self.process = None
        self.cancelled = threading.Event()
        self.cache = {}
        self.action = None

    def _path(self, identifier):
        if not isinstance(identifier, str) or not re.fullmatch(
            r"[a-zA-Z0-9_-]{1,80}", identifier
        ):
            raise ValueError("invalid")
        return vault().with_name("post-" + identifier + ".dat")

    def _load(self, identifier):
        path = self._path(identifier)
        if not path.exists():
            return None
        try:
            record = json.loads(restore(path.read_text("utf8")))
            if record["id"] != identifier:
                raise ValueError
            if record["posting"] == "uploading":
                from .transfer import alive

                if not alive(record):
                    record.update(posting="ready", issue="transfer")
            return record
        except Exception:
            raise ValueError("vault") from None

    def _save(self, record):
        path = self._path(record["id"])
        try:
            with tempfile.TemporaryDirectory(dir=path.parent) as directory:
                tmp = Path(directory) / "record"
                tmp.write_text(protect(json.dumps(record)), encoding="utf8")
                tmp.replace(path)
        except Exception:
            raise ValueError("vault") from None

    def _history(self, action, data):
        if action == "bili_history":
            rows = []
            skipped = 0
            for path in vault().parent.glob("post-*.dat"):
                try:
                    stat = path.stat()
                    stamp = (stat.st_ino, stat.st_size, stat.st_mtime_ns)
                    cached = self.cache.get(path)
                    if (
                        cached
                        and cached[0] == stamp
                        and cached[1]["posting"] != "uploading"
                    ):
                        rows.append(cached[1])
                        continue
                    item = self._load(path.stem[5:])
                    rows.append(
                        {
                            k: item.get(k)
                            for k in (
                                "id",
                                "uid",
                                "posting",
                                "phase",
                                "speed",
                                "updated",
                                "auditCode",
                                "sent",
                                "total",
                                "issue",
                                "bvid",
                                "audit",
                                "reason",
                                "checked",
                                "created",
                                "title",
                            )
                        }
                    )
                    self.cache[path] = (stamp, rows[-1])
                except (ValueError, AttributeError, OSError, TypeError):
                    skipped += 1
            return {
                "posts": sorted(rows, key=lambda r: r["created"], reverse=True),
                "skipped": skipped,
            }
        identifier = data.get("id")
        record = self._load(identifier)
        if not record:
            raise ValueError("changed")
        if action in ("bili_pause", "bili_stop"):
            if record["posting"] == "uploading":
                vault().with_name(
                    record["nonce"]
                    + (".pause" if action == "bili_pause" else ".cancel")
                ).touch()
            return {}
        if record["posting"] == "uploading":
            raise ValueError("busy")
        if action == "bili_forget":
            if data.get("confirm") is not True or record["posting"] == "uncertain":
                raise ValueError("confirm")
            self._path(identifier).unlink()
            with self.studio.lock:
                self.studio.reviews.pop(identifier, None)
            return {}
        if record["posting"] not in ("ready", "uploaded"):
            raise ValueError("duplicate")
        from .video_studio import package_snapshot

        video = Path(record["video"])
        files = {k: tuple(v) for k, v in record["files"].items()}
        if files != package_snapshot(video.parent):
            raise ValueError("changed")
        if action == "bili_edit":
            if record["posting"] != "uploaded":
                raise ValueError("invalid")
            if record["uid"] != data.get("uid") or data.get("ticket") != record.get(
                "ticket"
            ):
                raise ValueError("account")
            from .video_studio import DRAFT_FIELDS
            fields = {key:record["fields"].get(key,"") for key in DRAFT_FIELDS}
            for key in fields:
                value = data["fields"].get(key, fields[key])
                if not isinstance(value, str) or len(value) > 4000:
                    raise ValueError("postmeta")
                fields[key] = value
            if fields["rights"] == "repost" and not (
                fields["source"].strip() and fields["author"].strip()
            ):
                raise ValueError("postmeta")
            config = metadata(fields, video.parent)
            record.update(fields=fields, title=config["title"])
            if record.get("ticket"):
                record["ticket"] = uuid.uuid4().hex
            self._save(record)
        with self.studio.lock:
            self.studio.outputs[identifier] = video.parent
            self.studio.reviews[identifier] = dict(
                files=files,
                video=video.name,
                fields=record["fields"],
                valid=True,
                reviewed=True,
            )
        return dict(
            id=identifier,
            path=str(video.parent),
            video=video.name,
            draft=record["fields"],
            owner=record["uid"],
            ticket=record.get("ticket"),
            reviewed=True,
            valid=True,
            status="done",
            posting="uploaded" if record["posting"] == "uploaded" else None,
        )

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
        if action == "bili_history":
            try:
                return self._history(action, data)
            except Exception:
                raise ValueError("vault") from None
        if action in ("bili_pause", "bili_stop"):
            return self._history(action, data)
        if action == "bili_cancel":
            if self.action in ("bili_login", "bili_install", "bili_upload", "bili_restart"):
                self.shutdown()
            return {}
        if not self.lock.acquire(blocking=False):
            raise ValueError("busy")
        try:
            self.cancelled.clear()
            self.action = action
            if action == "bili_install":
                install_component(self.cancelled, data.get("directory"))
                return {"ready": True}
            return self._request(action, data)
        except Exception as exc:
            message = str(exc)
            if message not in (
                "expired",
                "busy",
                "changed",
                "review",
                "duplicate",
                "postmeta",
                "component",
                "space",
                "vault",
                "offline",
                "unknown",
                "cancelled",
                "account",
                "confirm",
                "invalid",
            ):
                message = {
                    "bili_install": "component",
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
        # Discard orphaned credential files, never user videos or post records.
        for pattern in ("job-*/session.json", "*.job", "*.tmp", "*.pause", "*.cancel"):
            for stale in path.parent.glob(pattern):
                try:
                    if (
                        not stale.parent.is_junction()
                        and not stale.parent.is_symlink()
                        and time.time() - stale.stat().st_mtime
                        > (86400 if pattern in ("*.pause", "*.cancel") else 300)
                    ):
                        stale.unlink(missing_ok=True)
                except OSError:
                    pass
        if action == "bili_stage":
            uid = data.get("uid")
            if (
                not isinstance(uid, str)
                or not uid.isdecimal()
                or data.get("confirm") is not True
            ):
                raise ValueError("confirm")
            self._stage(data.get("id"), uid)
            return {}
        if action in (
            "bili_history",
            "bili_restore",
            "bili_forget",
            "bili_edit",
            "bili_pause",
        ):
            return self._history(action, data)
        if action in ("bili_login", "bili_logout") and any(
            p["posting"] == "uploading"
            for p in self._history("bili_history", {})["posts"]
        ):
            raise ValueError("busy")
        if action == "bili_logout":
            path.unlink(missing_ok=True)
            self.session = None
            return {"login": "out"}
        if action not in (
            "bili_login",
            "bili_status",
            "bili_upload",
            "bili_publish",
            "bili_bind",
            "bili_restart",
            "bili_audit",
        ):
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
            if action in ("bili_bind", "bili_audit"):
                record = self._load(data.get("id"))
                if not record or record["uid"] != uid:
                    raise ValueError("account")
                binding = action == "bili_bind"
                if binding and (
                    record["posting"] != "uncertain" or data.get("confirm") is not True
                ):
                    raise ValueError("confirm")
                vid = data.get("bvid", "") if binding else record.get("bvid", "")
                if not re.fullmatch(r"BV[a-zA-Z0-9]{10}|av[0-9]+", vid):
                    raise ValueError("invalid")
                try:
                    if binding:
                        listing = self._cli(work, "video", "list", "--max-pages", "5")
                        match = next(
                            (
                                a
                                for a in listing["archives"]
                                if vid in (a.get("bvid"), "av" + str(a.get("aid")))
                                and a["title"].strip() == record["title"]
                            ),
                            None,
                        )
                        if not match:
                            raise ValueError
                    answer = self._cli(work, "video", "status", vid)
                    if vid not in (answer.get("bvid"), "av" + str(answer.get("aid"))):
                        raise ValueError
                    audit = answer.get("state_desc") or (
                        str(answer.get("state") or "") or "—"
                    )
                    record.update(
                        auditCode=answer.get("state"),
                        audit=str(audit)[:120],
                        reason=str(answer.get("reject_reason") or "")[:500],
                        checked=int(time.time()),
                    )
                except Exception:
                    raise ValueError("unknown") from None
                if binding:
                    record.update(posting="submitted", bvid=vid)
                    record.pop("manifest", None)
                self._save(record)
                return {"audit": record["audit"]}
            return self._post(work, action, data, uid)

    def _stage(self, identifier, uid):
        from .video_studio import package_snapshot

        record = self._load(identifier)
        if record:
            if record["uid"] != uid:
                raise ValueError("account")
            return
        video, fields = self.studio.reviewed_package(identifier)
        config = metadata(fields, video.parent)
        files = package_snapshot(video.parent)
        self.studio.reviewed_package(identifier)
        self._save(
            dict(
                id=identifier,
                uid=uid,
                title=config["title"],
                fields=fields,
                video=str(video),
                files=files,
                posting="ready",
                created=int(time.time()),
            )
        )

    def _post(self, work, action, data, uid):
        identifier = data.get("id")
        if data.get("confirm") is not True:
            raise ValueError("confirm")
        video, fields = self.studio.reviewed_package(identifier)
        config = metadata(fields, video.parent)
        record = self._load(identifier)
        if record and record["uid"] != uid:
            raise ValueError("account")
        if action in ("bili_upload", "bili_restart"):
            if record and record["posting"] == "uploaded":
                return {"posting": "uploaded", "ticket": record["ticket"], "owner": uid}
            if record and record["posting"] != "ready":
                raise ValueError("duplicate")
            if not record:
                self._stage(identifier, uid)
                record = self._load(identifier)
            if getattr(sys, "frozen", False):
                from .transfer import start

                if action == "bili_restart":
                    record.pop("checkpoint", None)
                    record["sent"] = 0
                elif record.get("issue") == "expired":
                    raise ValueError("expired")
                return start(self, record, (work / "session.json").read_text("utf8"))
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
            record.update(manifest=manifest, ticket=ticket, posting="uploaded")
            self._save(record)
            return {"posting": "uploaded", "ticket": ticket, "owner": uid}
        if action != "bili_publish" or not record or record["uid"] != uid:
            raise ValueError("account")
        if (
            record["posting"] != "uploaded"
            or not record.get("ticket")
            or data.get("ticket") != record["ticket"]
        ):
            raise ValueError("duplicate")
        if record.get("digest"):
            for post in self._history("bili_history", {})["posts"]:
                if post["uid"] == uid and post["posting"] in ("submitted", "uncertain"):
                    if (self._load(post["id"]) or {}).get("digest") == record["digest"]:
                        raise ValueError("duplicate")
            with video.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != record["digest"]:
                    raise ValueError("changed")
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
        record["posting"] = "uncertain"
        self._save(record)
        try:
            result = self._cli(work, *args, "--yes", timeout=180)
            if (
                result.get("submitted") is True
                and result.get("response", {}).get("code") == 0
            ):
                vid = result.get("bvid")
                if not vid or vid == "-":
                    vid = "av" + str(result["aid"]) if result.get("aid") else ""
                record.update(posting="submitted", bvid=str(vid)[:32])
                record.pop("manifest", None)
                self._save(record)
                return {"posting": "submitted", "ticket": "", "bvid": record["bvid"]}
        except Exception:
            pass
        return {"posting": "uncertain", "ticket": ""}
