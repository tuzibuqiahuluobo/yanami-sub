import sys

import pytest

from desktop.backend.launcher import tool_store
from desktop.scripts.tool_assets import payload


def test_only_requested_verified_components_can_run(tmp_path, monkeypatch):
    fetched = []
    def fetch(key):
        fetched.append(key)
        return payload(key)

    monkeypatch.setattr(tool_store, "download", fetch)
    store = tool_store.ToolStore(tmp_path, None, None)
    assert store.status() == {"catalog": {}, "installed": []}
    with pytest.raises(ValueError):
        store.install("encode")
    assert not fetched
    assert store.install("catalog")["installed"] == []
    assert fetched == ["catalog"]
    for key in ("premiere", "package", "../catalog"):
        with pytest.raises(ValueError):
            store.install(key)
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    for key in ("captions", "encode", "flowocr"):
        with pytest.raises(ValueError):
            store.get(key)
        assert key in store.install(key)["installed"]
        store.install(key)
        assert store.get(key) is store.get(key)
    assert fetched == ["catalog", "captions", "encode", "flowocr"]
    reopened = tool_store.ToolStore(tmp_path, None, None)
    for key in tool_store.PINS:
        reopened.install(key)
    assert set(reopened.status()["installed"]) == {"captions", "encode", "flowocr"}
    assert fetched == ["catalog", "captions", "encode", "flowocr"]
    assert store.get("encode").creator is None
    assert store.get("captions").run("list")["accounts"] == []
    store.path("encode").write_bytes(b"raise AssertionError()")
    restarted = tool_store.ToolStore(tmp_path, None, None)
    assert "encode" not in restarted.status()["installed"]
    with pytest.raises(ValueError):
        restarted.get("encode")
    monkeypatch.setattr(tool_store, "download", lambda key: b"invalid")
    with pytest.raises(ValueError):
        restarted.install("encode")
