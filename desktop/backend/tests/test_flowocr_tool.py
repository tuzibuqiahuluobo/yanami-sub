import argparse
import hashlib
import json
import os
from types import SimpleNamespace

import pytest

from desktop.backend.launcher.bridge import DesktopBridge
from desktop.backend.settings.store import SettingsStore
from desktop.backend.worker.flowocr_schema import describe
from desktop.backend.worker import flowocr_tool
from desktop.backend.worker.flowocr_tool import EMPTY_CHOICE, FlowOcrTool, Operation, _args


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


def _tool_fixture(tmp_path, monkeypatch):
    paths = SimpleNamespace(runtime=tmp_path / "runtime", cache=tmp_path / "cache",
                            models=tmp_path / "models", tasks=tmp_path / "tasks", user_data=tmp_path / "user-data")
    py = paths.runtime / "python/Scripts/python.exe"
    runtime = SimpleNamespace(paths=paths, python_executable=py, app_source=tmp_path,
                              uv_executable=lambda: tmp_path / "uv.exe")
    tool = FlowOcrTool(SimpleNamespace(runtime=runtime, tool_directory=lambda *_: None))

    def sync_start(label, work):
        root = paths.tasks / label
        root.mkdir(parents=True, exist_ok=True)
        op = Operation("test", label, root)
        work(op)
        op.state = "completed"
        return op.snapshot()

    monkeypatch.setattr(tool, "_start", sync_start)
    return tool, runtime


def _prepared(folder):
    scripts = folder / "Scripts"
    scripts.mkdir(parents=True)
    for entry in ["python", *(f"flowocr-{name}" for name in flowocr_tool.ENTRIES)]:
        (scripts / f"{entry}.exe").touch()
    (folder / "Lib/site-packages" / f"flowocr-{flowocr_tool.VERSION}.dist-info").mkdir(parents=True)
    return scripts / "python.exe"


@pytest.mark.parametrize("backend", ("cpu", "nvidia"))
@pytest.mark.parametrize("source", ("managed", "resources", "manual"))
def test_reuses_compatible_prepared_runtime_without_installing(tmp_path, monkeypatch, backend, source):
    tool, runtime = _tool_fixture(tmp_path, monkeypatch)
    folder = {"managed": tool._venv(backend), "resources": runtime.python_executable.parent.parent,
              "manual": tmp_path / "prepared outside app"}[source]
    interpreter = _prepared(folder)
    commands = []
    manifest = {entry: {} for entry in flowocr_tool.ENTRIES}

    def probe(cmd, **kwargs):
        commands.append(cmd)
        assert cmd[0] == str(interpreter)
        assert cmd[-1] == flowocr_tool.VERSION
        assert kwargs["timeout"] <= 25
        return SimpleNamespace(returncode=0, stderr="", stdout=json.dumps(manifest))

    monkeypatch.setattr(flowocr_tool.subprocess, "run", probe)
    monkeypatch.setattr(flowocr_tool, "download_asset", lambda *_args, **_kw: pytest.fail("download on reuse"))
    monkeypatch.setattr(runtime, "uv_executable", lambda: pytest.fail("uv started on reuse"))
    if source == "manual":
        assert tool.use_environment(backend, str(folder))["state"] == "completed"
    assert tool.status(backend)["runtime_path"] == str(interpreter)
    assert tool.install(backend)["step"] == "Use existing FlowOCR environment"
    assert tool.status(backend)["installed"] == [backend]
    assert len(commands) == 1
    assert not (folder / "cli-schema.json").exists()


def test_wrong_backend_does_not_save_or_download_prepared_runtime(tmp_path, monkeypatch):
    tool, _ = _tool_fixture(tmp_path, monkeypatch)
    folder = tmp_path / "cpu-folder"
    _prepared(folder)
    monkeypatch.setattr(flowocr_tool.subprocess, "run",
                        lambda *_a, **_k: SimpleNamespace(returncode=1, stderr="CPU/NVIDIA conflict", stdout=""))
    with pytest.raises(ValueError, match="CPU/NVIDIA conflict"):
        tool.use_environment("nvidia", str(folder))
    assert not tool._venv("nvidia").with_suffix(".path").exists()
    assert not tool.status("nvidia")["installed"]


@pytest.mark.parametrize(("backend", "source"), (("cpu", "active"), ("cpu", "path"), ("nvidia", "conda")))
def test_discovers_compatible_runtime_before_download(tmp_path, monkeypatch, backend, source):
    tool, runtime = _tool_fixture(tmp_path, monkeypatch)
    found = _prepared(tmp_path / "existing" / backend)
    home = tmp_path / "profile"
    monkeypatch.setattr(flowocr_tool.Path, "home", lambda: home)
    for name in ("VIRTUAL_ENV", "CONDA_PREFIX", "UV_TOOL_DIR", "APPDATA"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PATH", str(found.parent) if source == "path" else "")
    monkeypatch.setattr(flowocr_tool, "common_install_locations", lambda: [])
    probes = []
    if source == "active":
        monkeypatch.setenv("VIRTUAL_ENV", str(found.parent.parent))
    if source == "conda":
        wrong_backend = _prepared(tmp_path / "existing" / "cpu")
        monkeypatch.setenv("VIRTUAL_ENV", str(wrong_backend.parent.parent))
        registry = home / ".conda/environments.txt"
        registry.parent.mkdir(parents=True)
        registry.write_text(str(found.parent.parent) + "\n", encoding="utf-8")

    def probe(cmd, **kwargs):
        probes.append(cmd[0])
        assert cmd[-2] == backend
        assert 0 < kwargs["timeout"] <= 25
        if cmd[0] != str(found):
            return SimpleNamespace(returncode=1, stderr="Wrong backend", stdout="")
        return SimpleNamespace(returncode=0, stderr="", stdout=json.dumps({name: {} for name in flowocr_tool.ENTRIES}))

    monkeypatch.setattr(flowocr_tool.subprocess, "run", probe)
    monkeypatch.setattr(flowocr_tool, "download_asset", lambda *_a, **_kw: pytest.fail("download on reuse"))
    monkeypatch.setattr(runtime, "uv_executable", lambda: pytest.fail("uv started on reuse"))
    assert not tool.status(backend)["installed"]
    assert not probes
    # PATH also exercises install callers that did not run the UI preflight.
    if source != "path":
        assert tool.status(backend, discover=True)["runtime_path"] == str(found)
    assert tool.install(backend)["step"] == "Use existing FlowOCR environment"
    assert tool.status(backend)["runtime_path"] == str(found)
    assert tool._venv(backend).with_suffix(".path").read_text(encoding="utf-8") == str(found)
    assert probes == ([str(wrong_backend)] if source == "conda" else []) + [str(found)]


@pytest.mark.parametrize("fallback", ("none", "previous-cache", "online"))
def test_install_prefers_verified_download_and_offline_packages(tmp_path, monkeypatch, fallback):
    tool, runtime = _tool_fixture(tmp_path, monkeypatch)
    runtime.python_executable.parent.mkdir(parents=True)
    runtime.python_executable.touch()
    downloads = runtime.paths.cache / "downloads"
    downloads.mkdir(parents=True)
    old_cache = runtime.paths.cache / "flowocr/uv"
    old_cache.mkdir(parents=True)
    wheel = downloads / flowocr_tool.WHEEL_NAME
    data = b"pre-downloaded verified artifact"
    wheel.write_bytes(data)
    monkeypatch.setattr(flowocr_tool, "WHEEL",
                        flowocr_tool.WHEEL.model_copy(update={"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}))
    monkeypatch.setattr(flowocr_tool, "download_asset", lambda *_args, **_kw: pytest.fail("wheel redownloaded"))
    monkeypatch.setattr(tool, "_ready", lambda *_args, **_kw: None)
    monkeypatch.setattr(tool, "_inspect", lambda *_args, **_kw: {"ocr": {}})
    calls = []

    def run(_op, step, args, env):
        calls.append((step, args, env["UV_CACHE_DIR"]))
        if step == "Install from local packages" and (fallback == "online" or (
                fallback == "previous-cache" and env["UV_CACHE_DIR"] != str(old_cache))):
            raise ValueError("A dependency was not in this cache")

    monkeypatch.setattr(tool, "_run", run)
    assert tool.install("cpu")["state"] == "completed"
    assert calls[1][0] == "Install from local packages"
    assert calls[1][2] == str(runtime.paths.cache / "uv")
    assert calls[1][1][-1] == "--offline"
    assert f"{wheel}[cpu,learned]" in calls[1][1]
    assert calls[-1][0] == ("Install missing dependencies" if fallback == "online" else "Install from local packages")
    if fallback == "previous-cache":
        assert calls[-1][2] == str(old_cache)


@pytest.mark.parametrize("case", ("ready", "missing", "fallback", "offline", "cancelled", "custom", "korean"))
def test_prepare_ocr_models_only_downloads_or_repairs_when_needed(tmp_path, monkeypatch, case):
    tool, runtime = _tool_fixture(tmp_path, monkeypatch)
    python = runtime.python_executable
    env = tool._env()
    values = {"--rec-onnx": "own.onnx", "--det-onnx": "own-det.onnx"} if case == "custom" else {}
    if case == "korean":
        values["--ocr-lang"] = "ko"
    op = Operation("test", "quick", tmp_path)
    calls = []

    def run(_op, _step, args, passed_env, **kwargs):
        assert passed_env is env
        if kwargs.get("missing_models_ok"):
            names = ["det"] if case == "korean" else ["det", "rec"]
            assert args[-len(names):] == names
            calls.append("check")
            return 0 if case == "ready" else 3
        calls.append(args[1])
        if case == "offline":
            raise ValueError("Hugging Face timed out")
        return 0

    def download(asset, destination, progress, should_pause):
        calls.append("download")
        assert asset is flowocr_tool.MODEL_PACK
        assert destination == runtime.paths.cache / "downloads" / flowocr_tool.MODEL_PACK_NAME
        assert not should_pause()
        if case == "cancelled":
            op.stopped = True
            assert should_pause()
            raise RuntimeError("download cancelled")
        if case in ("fallback", "offline"):
            raise TimeoutError("GitHub timed out")
        progress(SimpleNamespace(downloaded=asset.size))
        assert "100%" in op.step
        return destination

    monkeypatch.setattr(tool, "_run", run)
    monkeypatch.setattr(flowocr_tool, "download_asset", download)
    if case == "offline":
        with pytest.raises(ValueError, match=flowocr_tool.MODEL_PACK_NAME):
            tool._prepare_ocr_models(op, python, values, env)
    elif case == "cancelled":
        with pytest.raises(RuntimeError, match="cancelled"):
            tool._prepare_ocr_models(op, python, values, env)
    else:
        tool._prepare_ocr_models(op, python, values, env)
    assert calls == {
        "ready": ["check"], "missing": ["check", "download", "install"],
        "fallback": ["check", "download", "fetch"], "offline": ["check", "download", "fetch"],
        "cancelled": ["check", "download"], "custom": [], "korean": ["check", "download", "install"],
    }[case]
