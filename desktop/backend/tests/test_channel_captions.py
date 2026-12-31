from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import pytest

from desktop.backend.common.channels import CaptionSubscriptions, channel_url
from desktop.backend.worker import media_tools


@pytest.mark.parametrize("invalid", ["https://youtube.com.evil.com/@x", "https://youtu.be/a",
                                     "https://www.youtube.com/watch?v=x", "file:///a", "@x%2f..", ""])
def test_channel_rejects_other_sources(invalid):
    with pytest.raises(ValueError):
        channel_url(invalid)


def test_flat_paging(monkeypatch):
    options = {}
    rows = [{"id": str(i).zfill(11), "title": str(i)} for i in range(31)]

    def fake(**kwargs):
        options.update(kwargs)
        return nullcontext(SimpleNamespace(extract_info=lambda url, download: {"entries": rows}))

    monkeypatch.setattr(media_tools, "downloader", fake)
    result = media_tools.channel_page("@ZZZ_JP", 30)
    assert result["account"] == "https://www.youtube.com/@ZZZ_JP/videos"
    assert len(result["videos"]) == 30 and result["next"] == 60
    assert options["playliststart"] == 31 and options["playlistend"] == 61
    assert options["skip_download"] and options["extract_flat"]


def video(i):
    return {"id": str(i).zfill(11), "title": str(i)}


class Source:
    def __init__(self, tmp_path, n=4):
        self.now = 1800000000
        self.videos = [video(i) for i in range(n)]
        self.tracks = {}
        self.failed = set()
        self.calls = []
        self.root = tmp_path
        self.restart()
        self.run("add", initial=self.videos[:30])

    def restart(self):
        self.store = CaptionSubscriptions(self.root, self.request, lambda: self.now)

    def run(self, action="list", **p):
        return self.store.run(action, {"account": "@test", **p}, str(self.root))

    def tick(self, delta=0, count=1):
        self.now += delta
        for _ in range(count):
            self.store.step()
        return self.run()

    def request(self, p):
        self.calls.append(p)
        if p["action"] == "channel":
            i = p["offset"]
            end = i + p["size"]
            return {"videos": self.videos[i:end], "next": end if end < len(self.videos) else None}
        if p["action"] == "scan":
            return {v["id"]: ({"error": "offline"} if int(v["id"]) in self.failed else
                              {"tracks": self.tracks.get(int(v["id"]), {})}) for v in p["items"]}
        assert p["action"] == "save"
        with Path(p["destination"]).open("xb") as file:
            file.write(b"captions")


def test_burst_baseline_and_1000_old_video(tmp_path):
    s = Source(tmp_path, 1000)
    s.tracks[0] = {"manual:ja": "v1"}
    assert not s.tick(count=4)["news"]
    s.videos[:0] = [video(1000), video(1001)]
    s.tracks[1000] = s.tracks[1001] = {"manual:ja": ""}
    assert len(s.tick(900, 3)["news"]) == 2
    s.tracks[1] = {"manual:ja": ""}
    news = s.tick(900, 7)["news"]
    assert len(news) == 3 and news[0]["title"] == "1"
    s.restart()
    assert s.run()["news"] == news
    s.run("read", keys=[news[0]["key"]])
    assert s.run()["news"][0]["read"]


def test_retry_and_revisions(tmp_path):
    s = Source(tmp_path)
    s.failed.add(1)
    s.tracks[0] = {"manual:ja": "a"}
    assert s.tick(count=4)["accounts"][0]["failures"] == 1
    s.failed.clear()
    s.run("retry")
    assert not s.tick()["accounts"][0]["failures"]
    s.run("watch", video=video(0), watch=True)
    s.tracks[0] = {"manual:ja": "b"}
    assert s.tick()["news"][0]["revisions"] == ["manual:ja"]
    assert len(s.tick(1800, 4)["news"]) == 1


def test_paths_and_automatic_filter(tmp_path):
    s = Source(tmp_path, 1)
    s.tracks[0] = {"auto:ja-orig": "", "manual:zh": ""}
    s.tick(count=4)
    s.run("download", languages=["ja","zh-Hans"], fill=True, all=True)
    assert len(s.tick(count=2)["history"]) == 1
    s.run("settings", automatic=True, refresh=True)
    assert len(s.tick(count=5)["history"]) == 2
    s.run("full")
    assert len(s.tick(count=6)["history"]) == 2
    old = next(tmp_path.glob("*.srt"))
    old.write_bytes(b"edited")
    assert len(s.tick(1800, 6)["history"]) == 3
    assert old.read_bytes() == b"edited"
    other = tmp_path / "another"
    other.mkdir()
    s.store.run("download", dict(account="@test",languages=["ja"],fill=True,all=False),str(other))
    assert len(s.tick(count=2)["history"]) == 4
    assert len(list(other.glob("*.srt"))) == 1


def test_pause_restart_cancel_and_alias(tmp_path):
    s = Source(tmp_path)
    s.run("add", account="@Test", cid="UC" + "x"*22)
    assert len(s.run("add", account="@another", cid="UC" + "x"*22)["accounts"]) == 1
    s.run("full")
    s.tick()
    s.run("pause")
    s.restart()
    assert s.tick()["accounts"][0]["pending"] == 4
    s.run("resume")
    assert s.tick()["accounts"][0]["checked"] == 3
    assert not s.run("cancel")["accounts"][0]["pending"]
    assert not s.run("remove")["accounts"]


def test_retry_deadline_and_no_false_baseline(tmp_path):
    s = Source(tmp_path, 2)
    s.failed.add(1)
    s.tick(count=4)
    assert not s.store.step()
    assert s.tick(299)["accounts"][0]["failures"] == 1
    s.failed.clear()
    s.tracks[1] = {"manual:en": ""}
    assert not s.tick(1)["news"]
    assert not s.run()["accounts"][0]["failures"]


def test_cross_page_burst_and_removed_anchor(tmp_path):
    s = Source(tmp_path, 10)
    s.tick(count=6)
    s.videos.pop(0)
    s.videos[:0] = [video(i) for i in range(100, 135)]
    for i in range(100, 135):
        s.tracks[i] = {"manual:en": ""}
    assert len(s.tick(900, 25)["news"]) == 35
    assert len(s.tick(1800, 25)["news"]) == 35


def test_batch_queue_backup_and_restart(tmp_path):
    s = Source(tmp_path, 2)
    s.run("settings", automatic=False, refresh=False)
    s.tracks[0] = {"manual:ja": "", "manual:en": ""}
    s.run("batch", videos=[video(0)], languages=["ja", "en"], all=True)
    assert len(s.tick()["jobs"]) == 2
    s.restart()
    assert len(s.tick(count=2)["history"]) == 2
    s.run("export")
    backup = next(tmp_path.glob("caption-history-*.json"))
    other = tmp_path / "other"
    other.mkdir()
    target = Source(other)
    assert len(target.store.run("import", directory=backup)["history"]) == 2
    assert not target.run()["jobs"]


def test_migrate_legacy(tmp_path):
    import json
    path = tmp_path / "caption-subscriptions.json"
    old = {"https://www.youtube.com/@test/videos": {"seen": {video(0)["id"]: []}, "saved": [],
           "download": {"path": str(tmp_path), "language": "ja"}}}
    path.write_text(json.dumps(old))
    s = Source(tmp_path, 1)
    s.tracks[0] = {"manual:ja": ""}
    assert s.tick(count=4)["news"]
    assert len(s.run()["history"]) == 1
    assert json.loads(path.read_text()) == old


def test_auto_batch_and_login_retry(tmp_path):
    s = Source(tmp_path, 2)
    s.run("settings", automatic=True, refresh=False)
    s.tracks[0] = {"auto:ja": ""}
    args = dict(videos=[video(0)], languages=["ja"], all=True)
    s.store.request = lambda p: {video(0)["id"]: {"error": "Sign in to confirm you're not a bot"}}
    s.run("batch", **args)
    s.tick()
    assert s.store.data["jobs"][0]["tries"] == 4
    s.store.request = s.request
    s.run("batch", **args)
    assert not s.tick(count=2)["jobs"]
    assert next(p for p in s.calls if p["action"] == "save")["automatic"] is True


def test_caption_session_domains(tmp_path):
    from desktop.backend.common.channel_rules import youtube_session
    source = tmp_path / "cookies.txt"
    source.write_text("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\ta\tvalid\n"
                      ".notyoutube.com\tTRUE\t/\tTRUE\t0\tb\tother\n", encoding="utf-8")
    result = youtube_session(source)
    assert "valid" in result and "other" not in result
    assert "other" in source.read_text()
