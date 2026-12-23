"""Visible Edge only. No cookie export, remote debugging port, or submit action."""

import os
import time
from pathlib import Path
from threading import Lock, Thread
from queue import Queue, Empty
from concurrent.futures import Future
from urllib.parse import urlsplit

CREATOR = "https://member.bilibili.com/platform/upload/video/frame"


def login_status(context):
    """Only the isolated context makes the request. Never return account data."""
    try:
        response = context.request.get(
            "https://api.bilibili.com/x/web-interface/nav",
            timeout=4000,
            max_redirects=0,
            headers={"Referer": CREATOR},
        )
        try:
            if response.status != 200:
                return "unknown"
            body = response.json()
            if body.get("code") == -101:
                return "out"
            if body.get("code") == 0:
                state = body["data"]["isLogin"]
                if isinstance(state, bool):
                    return "in" if state else "out"
        finally:
            response.dispose()
    except Exception:
        pass
    return "unknown"


def upload_frame(frame):
    # The site can move the embedded uploader independently of the outer URL.
    if trusted(frame):
        return True
    url = urlsplit(frame.url)
    return (
        url.scheme == "https"
        and url.netloc == "member.bilibili.com"
        and frame.parent_frame is not None
        and trusted(frame.parent_frame)
    )


def video_input(page):
    # The upload page may host the picker in a same-origin child document.
    deadline = time.monotonic() + 6
    while True:
        if not trusted(page):
            raise ValueError("login")
        candidates = []
        for frame in page.frames:
            if not upload_frame(frame):
                continue
            selector = "input[type=file]:not([webkitdirectory])"
            for node in frame.locator(selector).element_handles():
                accept = (node.get_attribute("accept") or "").lower()
                if not any(
                    ext in accept
                    for ext in ("video/", ".mp4", "mp4", ".mkv", ".mov", ".flv")
                ):
                    if accept or not node.evaluate(
                        "el => !!el.closest('.webuploader-container,.upload-wrp,.upload-btn,.upload-area,.video-upload')"
                    ):
                        continue
                if node.is_enabled():
                    candidates.append((frame, node))
        if len(candidates) == 1:
            return candidates[0]
        if time.monotonic() >= deadline:
            raise ValueError("picker")
        page.wait_for_timeout(250)


def trusted(page):
    url = urlsplit(page.url)
    return (
        url.scheme == "https"
        and url.netloc == "member.bilibili.com"
        and (
            url.path == "/platform/upload/video"
            or url.path.startswith("/platform/upload/video/")
        )
    )


def fill_text(page, fields):
    # Never press Enter, click an option, or overwrite user edits. The site
    # can replace its form after upload; leave unmatched fields to the user.
    filled = []
    title = 'input[placeholder*="标题"], .video-title input, .title-input input'
    try:
        page.locator(title).first.wait_for(state="visible", timeout=6000)
    except Exception:
        return filled
    for key, selector in (
        ("title", title),
        (
            "description",
            'textarea[placeholder*="简介"], .video-desc [contenteditable="true"], .desc-editor [contenteditable="true"], .ql-editor[contenteditable="true"]',
        ),
        ("source", 'input[placeholder*="转载来源"], input[placeholder*="原视频链接"]'),
    ):
        if not fields.get(key) or not upload_frame(page):
            continue
        try:
            control = page.locator(selector).filter(visible=True)
            if control.count() != 1:
                continue
            node = control.element_handle(timeout=1000)
            value = node.evaluate("el => el.value ?? el.textContent")
            if value.strip() and not (
                key == "title" and value.strip() in ("video", "video.mp4", "video.mkv")
            ):
                continue
            if upload_frame(page):
                node.fill(fields[key], timeout=1500)
                filled.append(key)
        except Exception:
            continue
    return filled


def handoff(page, studio, identifier):
    if not trusted(page):
        raise ValueError("login")
    frame, node = video_input(page)
    if node.evaluate("el => el.files.length !== 0"):
        raise ValueError("duplicate")
    if not trusted(page) or not upload_frame(frame):
        raise ValueError("picker")
    video, fields = studio.claim_handoff(identifier)
    # Once attempted, never automatically retry: the site may have received it.
    try:
        node.set_input_files(str(video), timeout=8000)
        filled = fill_text(frame, fields)
        if (
            not filled
            and not frame.locator(
                ".upload-progress,.video-upload-progress,.uploading,.file-item,.upload-status"
            ).count()
        ):
            return {"handoff": "uncertain", "filled": []}
        return {"handoff": "sent", "filled": filled}
    except Exception:
        return {"handoff": "uncertain", "filled": []}


class CreatorBrowser:
    """One owner thread for Playwright's synchronous API. No pending upload queue."""

    def __init__(self, studio):
        self.studio = studio
        self.lock = Lock()
        self.requests = Queue()
        self.thread = None
        self.page = None
        self.context = None
        self.remember = False
        self.used = False

    def request(self, action, data):
        if action == "edge_status" and (not self.thread or not self.thread.is_alive()):
            return {"login": "closed", "active": False}
        if not self.lock.acquire(
            timeout=5 if action in ("edge_open", "edge_send") else 0
        ):
            raise ValueError("busy")
        try:
            if not self.thread or not self.thread.is_alive():
                if action != "edge_open":
                    raise ValueError("login")
                self.thread = Thread(target=self._loop, daemon=True)
                self.thread.start()
            reply = Future()
            self.requests.put((action, data, reply))
            return reply.result()
        finally:
            self.lock.release()

    def shutdown(self):
        if self.thread and self.thread.is_alive():
            self.requests.put(None)
            self.thread.join(timeout=3)

    def _loop(self):
        driver = None
        try:
            while True:
                try:
                    task = self.requests.get(timeout=0.35)
                except Empty:
                    if self.page:
                        try:
                            self.page.wait_for_timeout(10)
                        except Exception:
                            self.page = None
                    continue
                if task is None:
                    break
                action, data, reply = task
                try:
                    if not driver:
                        from playwright.sync_api import sync_playwright

                        driver = sync_playwright().start()
                    result = self._run(driver, action, data)
                except ValueError as exc:
                    code = str(exc)
                    reply.set_exception(
                        ValueError(
                            code
                            if code
                            in {
                                "login",
                                "changed",
                                "review",
                                "duplicate",
                                "busy",
                                "picker",
                                "offline",
                                "unknown",
                            }
                            else "edge"
                        )
                    )
                except Exception:
                    reply.set_exception(ValueError("edge"))
                else:
                    reply.set_result(result)
        finally:
            if driver:
                try:
                    if self.context:
                        self.context.close()
                finally:
                    driver.stop()

    def _run(self, driver, action, data):
        if action == "edge_status":
            if not self.page or self.page.is_closed():
                return {"login": "closed", "active": False}
            return {
                "login": login_status(self.context),
                "active": True,
                "remember": self.remember,
                "used": self.used,
            }
        if action == "edge_open":
            remember = data.get("remember") is True
            if (
                self.page
                and not self.page.is_closed()
                and not self.used
                and trusted(self.page)
            ):
                self.page.bring_to_front()
                return {"remember": self.remember, "active": True, "used": self.used}
            if self.context and self.context.pages:
                # Keep previous uploads intact, including temporary login sessions.
                self.page = self.context.new_page()
                self.page.goto(CREATOR, wait_until="commit", timeout=15000)
                self.used = False
                return {"remember": self.remember, "active": True, "used": False}
            if self.context:
                try:
                    self.context.close()
                except Exception:
                    pass
            directory = ""
            if remember:
                root = Path(os.environ["LOCALAPPDATA"])
                if not root.is_absolute() or str(root).startswith("\\\\"):
                    raise ValueError("edge")
                directory = root / "YanamiSub-Bilibili-Edge"
                directory.mkdir(exist_ok=True)
                if directory.is_symlink() or directory.is_junction():
                    raise ValueError("edge")
            self.context = driver.chromium.launch_persistent_context(
                directory,
                channel="msedge",
                headless=False,
                chromium_sandbox=True,
                no_viewport=True,
                accept_downloads=False,
                timeout=20000,
                args=[
                    "--disable-sync",
                    "--disable-extensions",
                    "--disable-background-mode",
                ],
            )
            self.remember = remember
            self.used = False
            self.page = (
                self.context.pages[0] if self.context.pages else self.context.new_page()
            )
            self.page.goto(CREATOR, wait_until="commit", timeout=15000)
            return {"remember": remember, "active": True, "used": False}
        if (
            action != "edge_send"
            or data.get("confirm") is not True
            or not self.page
            or self.page.is_closed()
        ):
            raise ValueError("login")
        if self.used:
            raise ValueError("duplicate")
        state = login_status(self.context)
        if state != "in":
            raise ValueError("offline" if state == "out" else "unknown")
        if not trusted(self.page):
            # A successful sign-in sometimes lands on the creator dashboard.
            self.page = self.context.new_page()
            self.page.goto(CREATOR, wait_until="domcontentloaded", timeout=15000)
        self.page.bring_to_front()
        result = handoff(self.page, self.studio, data.get("id"))
        self.used = True
        return result
