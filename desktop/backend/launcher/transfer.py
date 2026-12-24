"""Upload only. UPOS protocol follows biliup v1.5.1 line/upos.rs."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid
from urllib.parse import urlsplit

import httpx
from . import biliup


def alive(record):
    if record.get("posting") != "uploading":
        return False
    import ctypes

    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenProcess.restype = ctypes.c_void_p
    handle = kernel.OpenProcess(0x100000, False, record["pid"])
    if not handle:
        return False
    try:
        return kernel.WaitForSingleObject(ctypes.c_void_p(handle), 0) == 258
    finally:
        kernel.CloseHandle(ctypes.c_void_p(handle))


def start(store, row, login):
    nonce = uuid.uuid4().hex
    path = biliup.vault().with_name(nonce + ".job")
    env = dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1")
    child = subprocess.Popen(
        [sys.executable, "--transfer", nonce],
        env=env,
        creationflags=subprocess.CREATE_NO_WINDOW,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    row.update(
        posting="uploading",
        pid=child.pid,
        nonce=nonce,
        issue="",
        phase="queued",
        speed=0,
    )
    try:
        store._save(row)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(
            biliup.protect(json.dumps([row["id"], login, time.time()])), encoding="utf8"
        )
        tmp.replace(path)
    except Exception:
        child.kill()
        raise
    return {"posting": "uploading", "owner": row["uid"]}


def run(nonce):
    if not re.fullmatch("[0-9a-f]{32}", nonce):
        return 1
    path = biliup.vault().with_name(nonce + ".job")
    store = biliup.Biliup(None)
    for _ in range(300):
        if path.exists():
            break
        time.sleep(0.1)
    try:
        identifier, login, created = json.loads(biliup.restore(path.read_text("utf8")))
        row = store._load(identifier)
        if (
            time.time() - created > 60
            or row["nonce"] != nonce
            or row["pid"] != os.getpid()
        ):
            return 1
        path.unlink()
        try:
            import msvcrt

            # Serialize background transfers even across desktop restarts.
            with path.with_name("queue.lock").open("a+b") as lock:
                while True:
                    try:
                        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except OSError as exc:
                        if exc.errno not in (11, 13):
                            raise
                        if path.with_suffix(".cancel").exists():
                            raise ValueError("cancelled")
                        if path.with_suffix(".pause").exists():
                            path.with_suffix(".pause").unlink(missing_ok=True)
                            raise ValueError("paused")
                        time.sleep(0.5)
                with httpx.Client(timeout=90) as client:
                    upload(store, row, json.loads(login), client)
        except Exception as exc:
            if row.get("phase") == "merging" and str(exc) != "expired":
                exc = ValueError("merge")
            if str(exc) == "cancelled":
                row.pop("checkpoint", None)
                row["sent"] = 0
            row.update(
                posting="ready",
                phase="",
                speed=0,
                issue=str(exc)
                if str(exc)
                in ("paused", "cancelled", "merge", "expired", "changed", "duplicate")
                else "transfer",
            )
        store._save(row)
        for suffix in (".cancel", ".pause"):
            path.with_suffix(suffix).unlink(missing_ok=True)
        return 0
    except Exception:
        return 1


def upload(store, row, login, client):
    from .video_studio import package_snapshot

    video = Path(row["video"])
    stop = biliup.vault().with_name(row["nonce"] + ".pause")

    def check():
        if stop.with_suffix(".cancel").exists():
            raise ValueError("cancelled")
        if stop.exists():
            stop.unlink(missing_ok=True)
            raise ValueError("paused")
        if package_snapshot(video.parent) != {
            k: tuple(v) for k, v in row["files"].items()
        }:
            raise ValueError("changed")

    check()
    if str(login["token_info"]["mid"]) != row["uid"]:
        raise ValueError("account")
    row.update(phase="checking", speed=0)
    store._save(row)
    with video.open("rb") as file:
        sha = hashlib.sha256()
        while data := file.read(4 * 1024 * 1024):
            check()
            sha.update(data)
        digest = sha.hexdigest()
        if row.get("digest", digest) != digest:
            raise ValueError("changed")
        total = video.stat().st_size
        row.update(digest=digest, total=total)
        store._save(row)
        for other in store._history("bili_history", {})["posts"]:
            if other["id"] == row["id"] or other["uid"] != row["uid"]:
                continue
            old = store._load(other["id"])
            if not old or old.get("digest") != digest:
                continue
            if old["posting"] == "uploaded":
                row.update(
                    manifest=old["manifest"],
                    ticket=uuid.uuid4().hex,
                    posting="uploaded",
                    phase="",
                    sent=total,
                )
                return
            if old["posting"] in ("submitted", "uncertain", "uploading"):
                raise ValueError("duplicate")
        check()
        cp = row.get("checkpoint")
        if not cp:
            params = dict(
                zone="cs",
                upcdn="bldsa",
                probe_version=20221109,
                name=video.name,
                r="upos",
                profile="ugcupos/bup",
                ssl=0,
                version="2.14.0",
                build=2140000,
                size=total,
            )
            cookies = {c["name"]: c["value"] for c in login["cookie_info"]["cookies"]}
            bucket = (
                client.get(
                    "https://member.bilibili.com/preupload",
                    params=params,
                    headers={
                        "Cookie": "; ".join(f"{k}={v}" for k, v in cookies.items())
                    },
                )
                .raise_for_status()
                .json()
            )
            url = (
                "https:"
                + bucket["endpoint"]
                + "/"
                + bucket["upos_uri"].removeprefix("upos://")
            )
            if not (urlsplit(url).hostname or "").endswith(
                (".bilivideo.com", ".bilivideo.cn", ".bilibili.com")
            ):
                raise ValueError("endpoint")
            upload_id = (
                client.post(
                    url + "?uploads&output=json",
                    headers={"X-Upos-Auth": bucket["auth"]},
                )
                .raise_for_status()
                .json()["upload_id"]
            )
            cp = dict(url=url, upload_id=upload_id, bucket=bucket)
            row.update(checkpoint=cp, sent=0)
            store._save(row)
        bucket = cp["bucket"]
        headers = {"X-Upos-Auth": bucket["auth"]}
        size = int(bucket["chunk_size"])
        if not 0 < size <= 128 * 1024 * 1024 or not total:
            raise ValueError("chunk")
        count = (total + size - 1) // size
        row.update(phase="sending", speed=0)
        store._save(row)
        file.seek(row["sent"])
        started = time.monotonic()
        initial = row["sent"]
        while row["sent"] < total:
            start = row["sent"]
            chunk = start // size
            data = file.read(min(size, total - start))
            if not data:
                raise ValueError("changed")
            end = start + len(data)
            params = dict(
                uploadId=cp["upload_id"],
                chunks=count,
                total=total,
                chunk=chunk,
                size=len(data),
                partNumber=chunk + 1,
                start=start,
                end=end,
            )
            for attempt in range(4):
                check()
                try:
                    response = client.put(
                        cp["url"], headers=headers, params=params, content=data
                    )
                    if response.status_code in (401, 403, 404, 410):
                        raise ValueError("expired")
                    response.raise_for_status()
                    break
                except httpx.HTTPError:
                    if attempt == 3:
                        raise
                    time.sleep(2**attempt)
            row.update(
                sent=end,
                speed=int((end - initial) / max(0.01, time.monotonic() - started)),
                updated=time.time(),
            )
            store._save(row)
        check()
        params = dict(
            name=video.name,
            uploadId=cp["upload_id"],
            biz_id=bucket["biz_id"],
            output="json",
            profile="ugcupos/bup",
        )
        row.update(phase="merging", speed=0)
        store._save(row)
        result = client.post(
            cp["url"],
            headers=headers,
            params=params,
            json={
                "parts": [{"partNumber": i + 1, "eTag": "etag"} for i in range(count)]
            },
        )
        if result.status_code in (401, 403, 404, 410):
            raise ValueError("expired")
        try:
            if result.raise_for_status().json().get("OK") != 1:
                raise ValueError
        except (ValueError, AttributeError, httpx.HTTPError):
            raise ValueError("merge") from None
        # Once the server has committed, preserve the receipt even if pause raced the response.
        manifest = dict(
            account_mid=int(row["uid"]),
            videos=[
                dict(
                    filename=Path(bucket["upos_uri"]).stem,
                    title=None,
                    desc="",
                    cid=None,
                )
            ],
        )
        row.pop("checkpoint")
        row.update(
            manifest=manifest, ticket=uuid.uuid4().hex, posting="uploaded", phase=""
        )
