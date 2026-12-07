import argparse
import os
from types import SimpleNamespace

import pytest

from desktop.backend.launcher.bridge import DesktopBridge
from desktop.backend.settings.store import SettingsStore
from desktop.backend.worker.flowocr_schema import describe
from desktop.backend.worker.flowocr_tool import EMPTY_CHOICE, FlowOcrTool, _args


def command(parser):
    fields, subcommands = describe(parser)
    return {"fields": fields, "subcommands": subcommands}


def test_parser_options_keep_defaults_toggles_empty_and_repeat_values(tmp_path):
    parser = argparse.ArgumentParser()
    parser.add_argument("video")
    parser.add_argument("--out", required=True)
    parser.add_argument("--warm", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--hwaccel", choices=("cuda", ""), default="cuda")
    parser.add_argument("--region", action="append")
    parser.add_argument("--range", nargs=2, type=float)
    video = tmp_path / "中文 & space.mp4"
    video.touch()
    job = tmp_path / "job"
    spec = command(parser)
    args = _args("ocr", "", spec, {"video": str(video), "--warm": "--no-warm", "--hwaccel": EMPTY_CHOICE,
                                    "--region": "a b\nc=d", "--range": "-2\n4.0"}, job, False)
    result = parser.parse_args(args)
    assert result.video == str(video.resolve())
    assert result.out == str(job / "observation.jsonl")
    assert result.warm is False and result.hwaccel == ""
    assert result.region == ["a b", "c=d"]
    assert result.range == [-2, 4]


def test_output_cannot_escape_and_extension_needs_positive_confirmation(tmp_path):
    p = argparse.ArgumentParser()
    p.add_argument("--out")
    p.add_argument("--matcher")
    schema = command(p)
    with pytest.raises(ValueError, match="Output must stay"):
        _args("match", "", schema, {"--out": "../original.json"}, tmp_path, False)
    with pytest.raises(ValueError, match="trusted"):
        _args("match", "", schema, {"--matcher": "custom.py"}, tmp_path, False)
    with pytest.raises(ValueError, match="Unknown option"):
        _args("match", "", schema, {"--other": "arbitrary"}, tmp_path, False)
    assert "--matcher=custom.py" in _args("match", "", schema, {"--matcher": "custom.py"}, tmp_path, True)


def test_subcommand_without_optional_names_uses_upstream_default(tmp_path):
    p = argparse.ArgumentParser()
    fetch = p.add_subparsers(dest="sub").add_parser("fetch")
    fetch.add_argument("names", nargs="*")
    args = _args("models", "fetch", command(p), {}, tmp_path, False)
    assert p.parse_args(args).names == []


def test_environment_does_not_inherit_finesub_packages_or_keys(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONPATH", "not-isolated")
    monkeypatch.setenv("FINESUB_KEY_GEMINI", "do-not-inherit")
    monkeypatch.setenv("FLOWOCR_DATA_ROOT", "external")
    paths = SimpleNamespace(cache=tmp_path / "cache", models=tmp_path / "models")
    tool = FlowOcrTool(SimpleNamespace(runtime=SimpleNamespace(paths=paths), tool_directory=lambda *_: tmp_path / "bin"))
    env = tool._env()
    assert "PYTHONPATH" not in env and "FINESUB_KEY_GEMINI" not in env
    assert env["FLOWOCR_DATA_ROOT"] == str(paths.models / "flowocr")
    assert env["PATH"].split(os.pathsep)[0] == str(tmp_path / "bin")


def test_installs_require_explicit_yes(tmp_path):
    bridge = DesktopBridge(jobs=object(), resources=object(), settings=SettingsStore(tmp_path))
    assert not bridge.install_flowocr("cpu", 1)["ok"]
    assert not bridge.install_agent_cli("LOCAL_CODEBUDDY", "yes")["ok"]
    assert not bridge.install_agent_cli("another-agent", True)["ok"]
    assert not bridge.core_tool("thaw_quota", "test")["ok"]
