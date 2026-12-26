import hashlib
import json
import threading
import pytest

from desktop.backend.launcher import biliup
from desktop.backend.updates.service import stage_runner


def test_staging_restores_only_verified_files(tmp_path):
    root = tmp_path / "install"
    lib = root / "_internal" / "python312.dll"
    lib.parent.mkdir(parents=True)
    lib.write_bytes(b"runtime")
    updater = root / "updater"
    updater.mkdir()
    manifest = {"_internal/python312.dll": hashlib.sha256(lib.read_bytes()).hexdigest().upper()}
    (updater / "shared.json").write_text(json.dumps(manifest), encoding="utf-8-sig")
    runner = tmp_path / "runner"
    stage_runner(updater, runner)
    assert (runner / "_internal/python312.dll").read_bytes() == b"runtime"
    lib.write_bytes(b"changed")
    with pytest.raises(ValueError, match="changed"):
        stage_runner(updater, tmp_path/"another")


def test_preinstalled_optional_component(monkeypatch, tmp_path):
    monkeypatch.setattr(biliup, "vault", lambda: tmp_path/"session.dat")
    path = tmp_path/"tools"/biliup.ARCHIVE/"biliup.exe"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"fixture")
    monkeypatch.setattr(biliup, "EXE_HASH", hashlib.sha256(path.read_bytes()).hexdigest())
    biliup.install_component(threading.Event(), str(path.parent.parent))
    assert biliup.executable() == path
    path.write_bytes(b"changed")
    with pytest.raises(ValueError, match="component"):
        biliup.executable()
