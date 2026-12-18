from contextlib import nullcontext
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


def test_caption_history_filters_retries_and_saves_once(tmp_path):
    videos = [{"id": str(i).zfill(11), "title": str(i)} for i in range(4)]
    tracks, saved = {}, []

    def request(payload):
        if payload["action"] == "channel":
            return {"videos": videos, "next": None}
        if payload["action"] == "save":
            saved.append(payload)
            return {}
        index = int(payload["url"].split("=")[1])
        if index == 1 and index not in tracks:
            raise ValueError("offline")
        return {"tracks": tracks.get(index, [])}

    store = CaptionSubscriptions(tmp_path, request)
    key = store.run("add", "@Genshin_JP")["accounts"][0]
    tracks[0] = [{"language": "ja", "automatic": True}]
    first = store.run("check", key)
    assert first["errors"] == ["offline"] and first["updates"] == []
    tracks[1] = tracks[2] = [{"language": "ja", "automatic": False}]
    assert store.run("check", key)["updates"] == []
    assert store.run("check", key)["updates"] == videos[1:3]
    assert not saved
    store = CaptionSubscriptions(tmp_path, request)
    store.run("download", key, directory=tmp_path, language="ja")
    assert store.run("check", key, True)["updates"] == videos[:1]
    assert store.run("check", key, True)["updates"] == []
    assert store.run("check", key, True)["updates"] == []
    assert len(saved) == 3
    assert store.run("remove", key)["accounts"] == []
