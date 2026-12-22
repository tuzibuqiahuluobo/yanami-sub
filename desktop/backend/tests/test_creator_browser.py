from types import SimpleNamespace
import pytest
from desktop.backend.launcher.creator_browser import (
    CREATOR,
    trusted,
    handoff,
    CreatorBrowser,
)
from desktop.backend.launcher.video_studio import VideoStudio, Export


@pytest.mark.parametrize(
    "url",
    [
        "http://member.bilibili.com/platform/upload/video/frame",
        "https://member.bilibili.com.attacker.invalid/platform/upload/video/frame",
        "https://member.bilibili.com@invalid.example/platform/upload/video/frame",
        "https://passport.bilibili.com/login",
        "https://member.bilibili.com/platform/home",
    ],
)
def test_no_file_outside_creator(url):
    page = SimpleNamespace(url=url)
    assert not trusted(page)
    with pytest.raises(ValueError, match="login"):
        handoff(page, None, "test")


def test_requires_explicit_action_and_disallows_stale_calls():
    browser = CreatorBrowser(None)
    with pytest.raises(ValueError, match="login"):
        browser._run(None, "edge_send", {"id": "x"})
    with pytest.raises(ValueError, match="login"):
        browser._run(None, "submit", {"confirm": True})


def test_next_video_keeps_previous_tab_and_session():
    browser = CreatorBrowser(None)
    previous = SimpleNamespace(is_closed=lambda: False)
    targets = []
    next_tab = SimpleNamespace(goto=lambda url, **kwargs: targets.append(url))
    browser.context = SimpleNamespace(pages=[previous], new_page=lambda: next_tab)
    browser.page = previous
    browser.used = True
    opened = browser._run(None, "edge_open", {"remember": True})
    assert not opened["remember"] and not opened["used"]
    assert targets == [CREATOR] and browser.page is next_tab


def test_local_form(tmp_path, monkeypatch):
    pw = pytest.importorskip("playwright.sync_api")
    studio = VideoStudio(None)
    (tmp_path / "video.mp4").write_bytes(b"local test clip")
    monkeypatch.setattr(studio, "export", lambda action, spec: tmp_path)
    studio.state = {"status": "running", "id": "sample"}
    studio._execute(
        "package",
        Export(video="x", title="测试", description="説明", rights="original"),
    )
    with pw.sync_playwright() as driver:
        try:
            browser = driver.chromium.launch(channel="msedge", headless=True)
        except pw.Error:
            pytest.skip("Edge not installed")
        page = browser.new_page(service_workers="block")

        def offline(route):
            if route.request.url == CREATOR:
                route.fulfill(
                    content_type="text/html; charset=utf-8",
                    body="""
                <form onsubmit="window.submitted=true;return false">
                <input type=file accept=".mp4"><input placeholder="标题" value="video">
                <textarea placeholder="简介"></textarea><input placeholder="转载来源" value="user edit">
                <button>投稿</button></form>""",
                )
            else:
                route.abort()

        page.route("**/*", offline)
        page.goto(CREATOR)
        with pytest.raises(ValueError, match="review"):
            handoff(page, studio, "sample")
        studio.review("sample", confirm=True)
        result = handoff(page, studio, "sample")
        assert result == {"handoff": "sent", "filled": ["title", "description"]}
        assert (
            page.locator("input[type=file]").evaluate("el=>el.files[0].name")
            == "video.mp4"
        )
        assert page.get_by_placeholder("标题").input_value() == "测试"
        assert page.get_by_placeholder("简介").input_value() == "説明"
        assert not page.evaluate("!!window.submitted")
        with pytest.raises(ValueError, match="duplicate"):
            studio.claim_handoff("sample")
        browser.close()
