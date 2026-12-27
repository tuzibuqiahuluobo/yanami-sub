from __future__ import annotations

import json
import hashlib
import os
from pathlib import Path
import subprocess
import sys

import pytest

from finesub_bootstrap import model_caches
from finesub_bootstrap import download_routes
from finesub_bootstrap.http_client import NetworkRoute
from finesub_bootstrap.paths import AppPaths
from finesub_bootstrap.models import ResourceStatus
from desktop.backend.common.models import TaskRequest
from desktop.backend.resources.model_prefetch import ModelPrefetchFailed
from desktop.backend.resources import python_interpreter
from desktop.backend.resources.desktop_service import (
    DesktopResourceService,
    SOCKSIO_WHEEL,
    capability_requirements,
)
from finesub_bootstrap.system_tools import SystemTool
from finesub_bootstrap.environment import WorkerContext


class FakeBootstrap:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.installed: list[str] = []
        self.states = {
            resource_id: ResourceStatus(
                id=resource_id, version="1.0", state="missing"
            )
            for resource_id in ("uv", "ffmpeg", "git", "yt-dlp", "tokcount")
        }

    def status(self, resource_id: str) -> ResourceStatus:
        return self.states[resource_id]

    def active_version(self, resource_id: str) -> str | None:
        state = self.states[resource_id]
        return state.version if state.state == "ready" else None

    def active_path(self, resource_id: str) -> Path | None:
        return self.root / resource_id if self.active_version(resource_id) else None

    def cache_path(self, resource_id: str) -> Path:
        return self.root / "cache" / resource_id

    def install(self, resource_id: str, progress, **_kwargs) -> ResourceStatus:
        self.installed.append(resource_id)
        self.states[resource_id] = self.states[resource_id].model_copy(
            update={"state": "ready"}
        )
        return self.states[resource_id]

    # Mirrors runtime-manifest.json: the required file's path inside the
    # archive is what decides which directory ends up on PATH, so flattening it
    # here would let a wrong parent computation pass.
    LAYOUT = {
        "ffmpeg": Path("bin/ffmpeg.exe"),
        "git": Path("cmd/git.exe"),
        "yt-dlp": Path("yt_dlp/__init__.py"),
        "tokcount": Path("tokcount.exe"),
    }

    def active_file(self, resource_id: str, filename: str) -> Path | None:
        if self.states[resource_id].state != "ready":
            return None
        relative = self.LAYOUT.get(resource_id, Path(filename))
        if relative.name.casefold() != filename.casefold():
            return None
        target = self.root / resource_id / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"binary")
        return target


class FakeRuntime:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.app_source = root / "app"
        self.paths = AppPaths.for_root(root)
        self.ready = False
        self.installs = 0
        self.force_probes: list[bool] = []
        # Mirrors RuntimeEnvironment: the interpreter choice is read from these
        # two, so a fake without them would make `interpreter_choice` raise
        # instead of reporting "nothing chosen, discover one".
        self.development_python: Path | None = None
        self.python_version = "3.12"

    @property
    def runtime_root(self) -> Path:
        return self.paths.runtime / "python"

    @property
    def python_executable(self) -> Path:
        return self.root / "python.exe"

    def status(self, *, force_probe: bool = False) -> ResourceStatus:
        self.force_probes.append(force_probe)
        return ResourceStatus(
            id="uv",
            version="Python 3.12",
            state="ready" if self.ready else "missing",
        )

    def install(self, **_kwargs) -> ResourceStatus:
        self.installs += 1
        self.ready = True
        return self.status()

    def worker_context(
        self,
        *,
        ffmpeg_bin,
        extra_env,
        extra_path_dirs=(),
        extra_python_path=(),
    ) -> WorkerContext:
        return WorkerContext(
            python_executable=self.root / "python.exe",
            working_directory=self.root / "app",
            environment={
                **extra_env,
                "FFMPEG_BIN": str(ffmpeg_bin) if ffmpeg_bin else "",
                "PATH_DIRS": os.pathsep.join(str(p) for p in extra_path_dirs),
                "PYTHONPATH_EXTRA": os.pathsep.join(
                    str(p) for p in extra_python_path
                ),
            },
        )


def test_python_install_bootstraps_uv_before_activating_runtime(
    tmp_path: Path,
) -> None:
    bootstrap = FakeBootstrap(tmp_path)
    runtime = FakeRuntime(tmp_path)
    service = DesktopResourceService(
        bootstrap=bootstrap, runtime=runtime, system_tool_finders={}
    )

    result = service.install("uv", lambda event: None)

    assert result.state == "ready"
    assert bootstrap.installed == ["uv"]
    assert runtime.installs == 1


def test_runtime_status_does_not_probe_before_the_user_starts_setup(
    tmp_path: Path,
) -> None:
    runtime = FakeRuntime(tmp_path)
    prober = python_interpreter.make_prober(preferred=None, environ={})
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=runtime,
        system_tool_finders={},
        interpreter_prober=prober,
    )

    status = service.status("uv")
    all_statuses = service.check_all()

    assert status.state == "missing"
    assert "12 秒" in status.detail
    assert runtime.force_probes == []
    assert not prober.done
    assert any(item.id == "models" for item in all_statuses)


def test_python_install_reports_bounded_discovery_before_installing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    interpreter = tmp_path / "python-312"
    interpreter.write_bytes(b"MZ")
    seen_candidates: list[Path] = []

    def locate(**kwargs):
        kwargs["on_candidate"](interpreter)
        seen_candidates.append(interpreter)
        return python_interpreter.ProbeOutcome(
            True,
            path=interpreter.resolve(),
            version="3.12.6",
        )

    monkeypatch.setattr(python_interpreter, "locate_interpreter", locate)
    runtime = FakeRuntime(tmp_path)
    prober = python_interpreter.make_prober(preferred=None, environ={})
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=runtime,
        system_tool_finders={},
        interpreter_prober=prober,
    )
    stages: list[tuple[str, str]] = []
    logs: list[str] = []

    result = service.install(
        "uv",
        lambda _event: None,
        stage=lambda stage, message: stages.append((stage, message)),
        log=logs.append,
        should_pause=lambda: False,
    )

    assert result.state == "ready"
    assert stages[0][0] == "discovering_python"
    assert seen_candidates == [interpreter]
    assert str(interpreter) in logs[0]
    assert prober.done


def test_configured_interpreter_applies_without_restarting(
    tmp_path: Path,
) -> None:
    interpreter = tmp_path / "python-312"
    interpreter.write_bytes(b"MZ")
    runtime = FakeRuntime(tmp_path)
    runtime._system_python_checked = True
    runtime._system_python = tmp_path / "old-python"
    prober = python_interpreter.make_prober(preferred=None, environ={})
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=runtime,
        system_tool_finders={},
        interpreter_prober=prober,
    )

    chosen = service.configure_interpreter(interpreter)

    assert chosen == interpreter.resolve()
    assert python_interpreter.load_configured_interpreter(
        runtime.paths.user_data
    ) == interpreter.resolve()
    assert prober.preferred == interpreter.resolve()
    assert not prober.done
    assert runtime._system_python_checked is False
    assert runtime._system_python is None


def test_explicit_interpreter_check_refreshes_the_cached_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = tmp_path / "python-first"
    second = tmp_path / "python-second"
    for candidate in (first, second):
        candidate.write_bytes(b"MZ")
    outcomes = iter(
        (
            python_interpreter.ProbeOutcome(
                True, path=first.resolve(), version="3.12.6"
            ),
            python_interpreter.ProbeOutcome(
                True, path=second.resolve(), version="3.12.7"
            ),
        )
    )
    calls: list[None] = []

    def locate(**_kwargs):
        calls.append(None)
        return next(outcomes)

    monkeypatch.setattr(python_interpreter, "locate_interpreter", locate)
    prober = python_interpreter.make_prober(preferred=None, environ={})
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        interpreter_prober=prober,
    )

    original = service.interpreter_choice(refresh=True)
    refreshed = service.interpreter_choice(refresh=True)

    assert original["found"] == str(first.resolve())
    assert refreshed["found"] == str(second.resolve())
    assert len(calls) == 2


def test_storage_relocation_uses_the_core_shell_and_adopts_its_paths(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path / "bootstrap"),
        runtime=FakeRuntime(tmp_path / "app"),
        system_tool_finders={},
    )
    destination = tmp_path / "large-files"
    calls: list[tuple[str, list[str]]] = []

    class FakeShell:
        def __init__(self, *, paths, **_kwargs) -> None:
            self.paths = paths

        def relocate(self, arguments):
            calls.append(("relocate", list(arguments)))
            self.paths = self.paths.with_big_data(Path(arguments[0]))
            print("moved models, cache, tasks")
            return 0

    monkeypatch.setattr("finesub_bootstrap.shell.Shell", FakeShell)

    result = service.relocate_big_data(destination)

    assert calls == [("relocate", [str(destination)])]
    assert service.runtime.paths.big_data == destination.resolve()
    assert service.bootstrap.paths == service.runtime.paths
    assert result["storage"]["relocated"] is True
    assert "moved models" in result["message"]


def test_rebuildable_cleanup_calls_only_the_core_big_data_purge(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path / "bootstrap"),
        runtime=FakeRuntime(tmp_path / "app"),
        system_tool_finders={},
    )
    calls: list[list[str]] = []

    class FakeShell:
        def __init__(self, *, paths, **_kwargs) -> None:
            self.paths = paths

        def uninstall(self, arguments):
            calls.append(list(arguments))
            print("removed rebuildable data")
            return 0

    monkeypatch.setattr("finesub_bootstrap.shell.Shell", FakeShell)

    result = service.purge_rebuildable_data()

    assert calls == [["--purge-big-data"]]
    assert result["storage"]["tasks"].endswith("tasks")
    assert "removed rebuildable data" in result["message"]


def test_local_archive_search_runs_before_network_install(tmp_path: Path) -> None:
    bootstrap = FakeBootstrap(tmp_path)
    calls: list[str] = []

    class SpyReuse:
        def prepare(self, resource_id, **_kwargs):
            assert bootstrap.installed == []
            calls.append(resource_id)

    service = DesktopResourceService(
        bootstrap=bootstrap,
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        local_reuse=SpyReuse(),
    )

    service.install("ffmpeg", lambda _event: None)

    assert calls == ["ffmpeg"]
    assert bootstrap.installed == ["ffmpeg"]


def test_a_task_waits_only_for_its_required_managed_tools(tmp_path: Path) -> None:
    bootstrap = FakeBootstrap(tmp_path)
    runtime = FakeRuntime(tmp_path)
    service = DesktopResourceService(
        bootstrap=bootstrap, runtime=runtime, system_tool_finders={}
    )

    for resource_id in ("uv", "ffmpeg"):
        assert service.task_ready() is False
        service.install(resource_id, lambda event: None)
    assert service.task_ready() is True
    assert service.task_ready(TaskRequest(input="https://example.test/video")) is False
    service.install("yt-dlp", lambda event: None)
    # Git and tokcount are still missing here. Neither blocks an ordinary run;
    # yt-dlp is required only because this particular task uses a URL.
    assert service.status("git").usable is False
    assert service.status("tokcount").usable is False
    assert service.task_ready() is True
    assert service.task_ready(TaskRequest(input="https://example.test/video")) is True
    assert service.task_ready(TaskRequest(input="a.wav", stage="final-srt")) is True


def test_worker_context_uses_active_ffmpeg_and_user_settings(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.delenv("HF_HUB_DISABLE_SYMLINKS_WARNING", raising=False)
    bootstrap = FakeBootstrap(tmp_path)
    runtime = FakeRuntime(tmp_path)
    service = DesktopResourceService(
        bootstrap=bootstrap, runtime=runtime, system_tool_finders={}
    )
    service.install("uv", lambda event: None)
    service.install("ffmpeg", lambda event: None)

    context = service.worker_context({"GEMINI_FREE": "user-key"})

    assert context.environment["GEMINI_FREE"] == "user-key"
    assert context.environment["FFMPEG_BIN"] == str(tmp_path / "ffmpeg" / "bin")
    assert context.environment["HF_HUB_DISABLE_SYMLINKS_WARNING"] == "1"
    assert "HF_HUB_DISABLE_SYMLINKS" not in context.environment


def test_worker_context_keeps_numba_cache_outside_app_after_data_relocation(
    tmp_path: Path, monkeypatch,
) -> None:
    runtime = FakeRuntime(tmp_path / "Yanami Sub")
    runtime.paths = runtime.paths.with_big_data(tmp_path / "数据 Data")
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(runtime.root), runtime=runtime, system_tool_finders={},
    )
    inherited = str(runtime.app_source / "__pycache__")
    monkeypatch.setenv("NUMBA_CACHE_DIR", inherited)
    environment = {**os.environ, **service.worker_context({"NUMBA_CACHE_DIR": inherited}).environment}
    assert environment["NUMBA_CACHE_DIR"] == str(runtime.paths.cache / "numba")
    assert not Path(environment["NUMBA_CACHE_DIR"]).is_relative_to(runtime.app_source)
    # Context refreshes for subsequent single and batch jobs retain this path.
    assert service.worker_context({}).environment["NUMBA_CACHE_DIR"] == environment["NUMBA_CACHE_DIR"]


def test_worker_context_respects_explicit_hub_warning_preference(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("HF_HUB_DISABLE_SYMLINKS_WARNING", "0")
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
    )

    assert service.worker_context({}).environment[
        "HF_HUB_DISABLE_SYMLINKS_WARNING"
    ] == "0"


def test_worker_context_keeps_mixed_language_pipes_utf8(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("PYTHONIOENCODING", "cp1252")
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
    )
    environment = {
        **os.environ,
        **service.worker_context({"PYTHONIOENCODING": "cp936"}).environment,
    }
    messages = [
        "下载 Download café",
        "人声分离 Vocal 日本語",
        "语音识别 Speech recognition",
        "字幕稳定化 Stabilization",
        "原始字幕 Raw subtitles",
        "纠错翻译 Correction & translation",
        "最终字幕 Final subtitles ✅",
    ]
    completed = subprocess.run(
        [
            sys.executable,
            "-c",
            "import json, sys\n"
            "payload = json.loads(sys.stdin.readline())\n"
            "sys.stdout.write(json.dumps(payload, ensure_ascii=False) + '\\n')\n",
        ],
        input=json.dumps(messages, ensure_ascii=False) + "\n",
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=environment,
        check=True,
        timeout=10,
    )

    assert environment["PYTHONIOENCODING"] == "utf-8"
    assert json.loads(completed.stdout) == messages


def test_worker_context_pins_the_knowledge_base_to_user_data(
    tmp_path: Path, monkeypatch
) -> None:
    # Left to resolve itself, the knowledge root walks up from the worker's
    # source directory and lands in app/versions/<version>/knowledge -- which
    # the next app update replaces, silently taking the knowledge base with it.
    # The CLI already pins it; the desktop has to agree, or the two disagree
    # about where the same user's knowledge lives.
    monkeypatch.delenv("FINESUB_KNOWLEDGE_ROOT", raising=False)
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
    )

    context = service.worker_context({})

    assert context.environment["FINESUB_KNOWLEDGE_ROOT"] == str(
        AppPaths.for_root(tmp_path).user_data / "knowledge"
    )


def test_explicit_knowledge_root_beats_the_launcher_default(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("FINESUB_KNOWLEDGE_ROOT", "explicit")
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
    )

    assert "FINESUB_KNOWLEDGE_ROOT" not in service.worker_context({}).environment


def _service(tmp_path: Path, **finders):
    return DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders=finders,
    )


def test_a_capable_system_ffmpeg_makes_the_download_unnecessary(
    tmp_path: Path,
) -> None:
    found = SystemTool(path=Path("C:/tools/ffmpeg.exe"), version="ffmpeg 7.1")
    service = _service(tmp_path, ffmpeg=lambda: found)

    status = service.status("ffmpeg")
    service.install("ffmpeg", lambda event: None)

    assert status.state == "ready"
    assert "C:/tools/ffmpeg.exe" in status.detail.replace("\\", "/")
    # install() must be a no-op, not a 146MB second copy.
    assert service.bootstrap.installed == []


def test_the_system_probe_runs_once_per_resource(tmp_path: Path) -> None:
    calls: list[str] = []

    def finder():
        calls.append("ffmpeg")
        return None

    service = _service(tmp_path, ffmpeg=finder)
    for _ in range(4):
        service.status("ffmpeg")

    assert calls == ["ffmpeg"]


def test_yt_dlp_is_required_only_for_a_url_task(tmp_path: Path) -> None:
    service = _service(tmp_path)
    service.install("uv", lambda event: None)
    service.install("ffmpeg", lambda event: None)

    assert service.task_ready(TaskRequest(input="a.wav")) is True
    assert service.task_ready(TaskRequest(input="https://example.test/video")) is False
    service.install("yt-dlp", lambda event: None)
    assert service.task_ready(TaskRequest(input="https://example.test/video")) is True
    assert service.status("git").usable is False


def test_what_a_task_can_start_without_is_what_stays_optional(
    tmp_path: Path,
) -> None:
    # Two ways to be optional, and neither is about size. The weights a task
    # downloads for itself during the run; tokcount it never needs at all,
    # because the LLM layer counts tokens through the free countTokens endpoint
    # without it. URL and maintenance tools are installed only when requested.
    service = _service(tmp_path)

    required = [s.id for s in service.check_all() if not s.optional]
    optional = [s.id for s in service.check_all() if s.optional]

    assert required == ["uv", "ffmpeg"]
    assert optional == ["git", "yt-dlp", "tokcount", "models"]


def test_diagnostics_forces_runtime_probe_and_reports_only_real_blockers(
    tmp_path: Path,
) -> None:
    service = _service(tmp_path)

    report = service.diagnostics()

    assert service.runtime.force_probes[-1] is True
    assert report["healthy"] is False
    assert report["blocking_resources"] == ["uv", "ffmpeg"]
    assert report["paths"]["tasks"] == service.runtime.paths.tasks
    # Carried here rather than in `status("uv")`: that answer is polled by the
    # bridge and has to stay a filesystem check, while this one probes.
    assert "python_interpreter" in report
    # The managed `models/` directory is not necessarily where the weights are.
    assert report["model_locations"]["managed"] == str(
        service.runtime.paths.models / "huggingface"
    )
    assert report["model_locations"]["hf_home"]
    assert report["model_locations"]["separator"]


def test_the_model_locations_name_the_cache_the_pipeline_will_use(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """When the conventional cache already holds a repo, the pipeline reads
    from there and leaves the managed directory empty. Reporting only the
    managed path made "relocate big data" and "purge rebuildable data" look
    like they covered gigabytes that were never in it."""

    service = _service(tmp_path)
    conventional = tmp_path / "home" / ".cache" / "huggingface"
    (conventional / "hub" / model_caches.HF_REPO_DIRS[0]).mkdir(parents=True)
    monkeypatch.setattr(model_caches, "default_hf_home", lambda: conventional)

    locations = service._model_locations()

    assert locations["hf_home"] == str(conventional)
    assert locations["managed"] != str(conventional)


def test_the_model_locations_stay_managed_when_the_cache_is_empty(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = _service(tmp_path)
    monkeypatch.setattr(
        model_caches, "default_hf_home", lambda: tmp_path / "home" / ".cache" / "huggingface"
    )

    locations = service._model_locations()

    assert locations["hf_home"] == locations["managed"]


def test_the_interpreter_choice_reports_a_configured_path(
    tmp_path: Path,
) -> None:
    interpreter = tmp_path / "python-interpreter"
    interpreter.write_bytes(b"MZ")
    service = _service(tmp_path)
    service.runtime.development_python = interpreter
    # Answer the probe for the chosen path without running anything.
    real_probe = python_interpreter.probe_interpreter
    python_interpreter.probe_interpreter = lambda path, **kwargs: (
        python_interpreter.ProbeOutcome(True, path=path, version="3.12.6")
        if path == interpreter
        else real_probe(path, **kwargs)
    )
    try:
        choice = service.interpreter_choice()
    finally:
        python_interpreter.probe_interpreter = real_probe

    assert choice["configured"] == str(interpreter)
    assert choice["found"] == str(interpreter)
    assert choice["version"] == "3.12.6"
    assert choice["detail"] == ""


def test_the_shared_capability_rule_still_names_what_a_request_needs() -> None:
    # The desktop and CLI both apply this rule on demand; it is the only place
    # the mapping is written down.
    # The knowledge base is a SQLite store now: a knowledge update needs no git.
    assert capability_requirements(
        TaskRequest(input="a.wav", knowledge="update", stage="final-srt")
    ) == ()
    assert capability_requirements(
        TaskRequest(input="https://example.test/watch?v=1")
    ) == ("yt-dlp",)
    # knowledge defaults to "update" and stage to raw-srt; the update only runs
    # in the correction stage, so a default request needs neither.
    assert capability_requirements(TaskRequest(input="a.wav")) == ()


def test_a_url_task_is_refused_until_yt_dlp_is_there(tmp_path: Path) -> None:
    service = _service(tmp_path)
    service.install("uv", lambda event: None)
    service.install("ffmpeg", lambda event: None)
    service.install("git", lambda event: None)
    request = TaskRequest(input="https://example.test/watch?v=1")

    assert service.task_ready(request) is False

    service.install("yt-dlp", lambda event: None)
    assert service.task_ready(request) is True


def test_a_system_git_satisfies_the_requirement_without_downloading_one(
    tmp_path: Path,
) -> None:
    found = SystemTool(path=Path("C:/Program Files/Git/cmd/git.exe"), version="2.44")
    service = _service(tmp_path, git=lambda: found)
    service.install("uv", lambda event: None)
    service.install("ffmpeg", lambda event: None)
    service.install("yt-dlp", lambda event: None)

    assert (
        service.task_ready(
            TaskRequest(input="a.wav", knowledge="update", stage="final-srt")
        )
        is True
    )
    assert service.bootstrap.installed == ["uv", "ffmpeg", "yt-dlp"]


def test_git_goes_on_path_and_yt_dlp_goes_on_pythonpath(tmp_path: Path) -> None:
    # Different injection because they are found differently: git is executed,
    # yt-dlp is imported.
    service = _service(tmp_path)
    service.install("git", lambda event: None)
    service.install("yt-dlp", lambda event: None)

    environment = service.worker_context({}).environment

    assert environment["PATH_DIRS"] == str(tmp_path / "git" / "cmd")
    assert environment["PYTHONPATH_EXTRA"] == os.pathsep.join(
        (
            str(tmp_path / "yt-dlp"),
            str(tmp_path / "app" / "desktop" / "resources" / "wheels" / SOCKSIO_WHEEL),
        )
    )


def test_upgrade_with_real_resource_manager(tmp_path: Path) -> None:
    import finesub_bootstrap
    from desktop.backend.launcher.main import _load_resources

    service = _service(tmp_path)
    service.bootstrap = _load_resources(
        service.runtime.paths, Path(finesub_bootstrap.__file__).resolve().parents[2]
    )
    for name in ("ffmpeg", "git", "yt-dlp", "tokcount"):
        spec = service.bootstrap.resources[name]
        assert service.locations(name)[1] == service.runtime.paths.runtime / spec.directory / spec.version

    fallback = service.worker_context({}).environment["PYTHONPATH_EXTRA"]
    root = service.locations("yt-dlp")[1].parent
    old = root / "2025.01.01"
    (old / "yt_dlp").mkdir(parents=True)
    (root / "current.json").write_text(json.dumps({"current": old.name}))
    assert service.locations("yt-dlp")[1] == root / service.bootstrap.resources["yt-dlp"].version
    assert service.worker_context({}).environment["PYTHONPATH_EXTRA"] == fallback
    (old / "yt_dlp" / "__init__.py").touch()
    assert service.locations("yt-dlp")[1] == old
    assert service.worker_context({}).environment["PYTHONPATH_EXTRA"] == os.pathsep.join((str(old), fallback))


def test_an_uninstalled_yt_dlp_still_adds_socksio_to_pythonpath(tmp_path: Path) -> None:
    service = _service(tmp_path)

    assert service.worker_context({}).environment["PYTHONPATH_EXTRA"] == str(
        tmp_path / "app" / "desktop" / "resources" / "wheels" / SOCKSIO_WHEEL
    )


def test_pinned_socksio_wheel_supports_httpx_proxy_without_runtime_install() -> None:
    wheel = Path(__file__).resolve().parents[2] / "resources" / "wheels" / SOCKSIO_WHEEL
    assert hashlib.sha256(wheel.read_bytes()).hexdigest() == (
        "95dc1f15f9b34e8d7b16f06d74b8ccf48f609af32ab33c608d08761c5dcbb1f3"
    )
    environment = {**os.environ, "PYTHONPATH": str(wheel)}
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "import socksio, httpx; httpx.Client(proxy='socks5://127.0.0.1:1').close()",
        ],
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_an_installed_tokcount_is_named_for_the_llm_layer(
    tmp_path: Path, monkeypatch
) -> None:
    # Executed by name rather than found on PATH: the pipeline reads the
    # variable first, so pointing at it is what keeps token counting offline.
    monkeypatch.delenv("GEMINI_TOKEN_COUNTER_EXE", raising=False)
    service = _service(tmp_path)
    service.install("tokcount", lambda event: None)

    environment = service.worker_context({}).environment

    assert environment["GEMINI_TOKEN_COUNTER_EXE"] == str(
        tmp_path / "tokcount" / "tokcount.exe"
    )


def test_without_tokcount_the_worker_is_told_nothing_at_all(
    tmp_path: Path, monkeypatch
) -> None:
    # Not an empty string: that would override a counter the pipeline could
    # otherwise have found for itself, and turn "no local binary" into "look
    # for one here, where there is nothing".
    monkeypatch.delenv("GEMINI_TOKEN_COUNTER_EXE", raising=False)
    service = _service(tmp_path)

    assert "GEMINI_TOKEN_COUNTER_EXE" not in service.worker_context({}).environment


def test_a_configured_token_counter_beats_the_managed_one(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("GEMINI_TOKEN_COUNTER_EXE", "C:/mine/tokcount.exe")
    service = _service(tmp_path)
    service.install("tokcount", lambda event: None)

    assert "GEMINI_TOKEN_COUNTER_EXE" not in service.worker_context({}).environment


def test_a_system_token_counter_makes_the_download_unnecessary(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.delenv("GEMINI_TOKEN_COUNTER_EXE", raising=False)
    found = SystemTool(path=Path("C:/tools/tokcount.exe"), version="unknown")
    service = _service(tmp_path, tokcount=lambda: found)

    assert service.status("tokcount").state == "ready"
    assert service.worker_context({}).environment[
        "GEMINI_TOKEN_COUNTER_EXE"
    ] == str(found.path)
    assert service.bootstrap.installed == []


def test_tokcount_is_offered_but_never_required(tmp_path: Path) -> None:
    service = _service(tmp_path)

    rows = {status.id: status for status in service.check_all()}

    assert rows["tokcount"].optional is True
    assert rows["yt-dlp"].optional is True


def _isolate_shared_caches(monkeypatch, root: Path) -> tuple[Path, Path]:
    """Point the conventional caches somewhere empty.

    Without this the model row's answer depends on whether the machine running
    the test happens to have downloaded these weights for something else.
    """

    hf = root / "conventional-hf"
    separator = root / "conventional-separator"
    monkeypatch.delenv("HF_HOME", raising=False)
    monkeypatch.delenv("HF_HUB_CACHE", raising=False)
    monkeypatch.setattr(model_caches, "default_hf_home", lambda: hf)
    monkeypatch.setattr(model_caches, "default_separator_dir", lambda: separator)
    return hf, separator


_CACHE_DIR_BY_MODEL = {
    "whisper": model_caches.WHISPER_CACHE_DIR,
    "qwen-referee": model_caches.QWEN_REFEREE_CACHE_DIR,
}


def test_whisper_cache_name_is_derived_from_the_prefetched_repository() -> None:
    assert TaskRequest.model_fields["model_name"].default == "large-v3-turbo"
    assert model_caches.WHISPER_REPO_ID == (
        "mobiuslabsgmbh/faster-whisper-large-v3-turbo"
    )
    assert model_caches.WHISPER_CACHE_DIR == (
        "models--mobiuslabsgmbh--faster-whisper-large-v3-turbo"
    )


def _install_managed_weights(models_root: Path, *model_ids: str) -> None:
    managed_hf, managed_separator = model_caches.managed_model_dirs(models_root)
    for model_id in model_ids:
        if model_id == "separator":
            managed_separator.mkdir(parents=True, exist_ok=True)
            (managed_separator / model_caches.SEPARATOR_CHECKPOINT).write_bytes(
                b"weights"
            )
        else:
            # A finished snapshot_download: a revision directory under
            # `snapshots/` and no blob left marked `.incomplete`.
            directory = _CACHE_DIR_BY_MODEL[model_id]
            revision = managed_hf / "hub" / directory / "snapshots" / "abc123"
            revision.mkdir(parents=True, exist_ok=True)
            (revision / "config.json").write_text("{}", encoding="utf-8")


def test_the_model_row_reports_how_many_weights_are_still_missing(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    service = _service(tmp_path)
    service.install("uv", lambda event: None)
    models_root = service.runtime.paths.models

    assert service.status("models").state == "missing"
    assert "3" in service.status("models").detail

    _install_managed_weights(models_root, "separator", "whisper")
    assert service.status("models").detail.startswith("还需下载 1/3")

    _install_managed_weights(models_root, "qwen-referee")
    assert service.status("models").state == "ready"


def test_weights_the_machine_already_has_elsewhere_count_as_present(
    tmp_path: Path, monkeypatch
) -> None:
    # The launcher points the pipeline at a shared cache when it already holds
    # these weights, so offering to download them again would be a lie.
    _, conventional_separator = _isolate_shared_caches(monkeypatch, tmp_path)
    service = _service(tmp_path)
    service.install("uv", lambda event: None)
    _install_managed_weights(
        service.runtime.paths.models, "whisper", "qwen-referee"
    )
    conventional_separator.mkdir(parents=True, exist_ok=True)
    (conventional_separator / model_caches.SEPARATOR_CHECKPOINT).write_bytes(
        b"weights"
    )

    assert service.status("models").state == "ready"


def test_models_cannot_be_fetched_before_the_managed_interpreter(
    tmp_path: Path, monkeypatch
) -> None:
    # There would be no interpreter to run the prefetch with.
    _isolate_shared_caches(monkeypatch, tmp_path)
    calls: list[tuple[str, ...]] = []
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=lambda ids, **kwargs: calls.append(tuple(ids)),
    )

    status = service.status("models")

    assert status.state == "missing"
    assert status.blocked_by == "uv"
    with pytest.raises(RuntimeError):
        service.install("models", lambda event: None)
    assert calls == []


def test_installing_models_only_fetches_the_missing_ones(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    calls: list[tuple[str, ...]] = []

    def prefetch(model_ids, **kwargs):
        calls.append(tuple(model_ids))
        _install_managed_weights(
            service.runtime.paths.models, *model_ids
        )

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator")

    result = service.install("models", lambda event: None)

    # One process per model: the download endpoint is read at import time, so
    # falling back to the official source means starting again -- and a batch
    # would re-download whatever had already finished.
    assert calls == [("whisper",), ("qwen-referee",)]
    assert result.state == "ready"


@pytest.mark.parametrize("user_xet", [None, "0", "1"])
def test_the_fallback_attempt_does_not_carry_the_mirror_back_in(
    tmp_path: Path, monkeypatch, user_xet
) -> None:
    """`worker_context` fills in the configured endpoint for an ordinary run.

    Applied to the fallback attempt as well, it would put the mirror back into
    the very attempt that exists to avoid it -- so a "retry against the
    official source" would silently retry the host that just failed. The unit
    test for `fetch_with_fallback` cannot see this: it never builds a context.
    """

    _isolate_shared_caches(monkeypatch, tmp_path)
    table = tmp_path / "sources.json"
    table.write_text(
        json.dumps({"hfEndpoint": "https://mirror.example"}), encoding="utf-8"
    )
    monkeypatch.setenv("FINESUB_DOWNLOAD_SOURCES", str(table))
    monkeypatch.setenv("FINESUB_DOWNLOAD_REGION", "cn")
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    if user_xet is None:
        monkeypatch.delenv("HF_HUB_DISABLE_XET", raising=False)
    else:
        monkeypatch.setenv("HF_HUB_DISABLE_XET", user_xet)

    class InjectingRuntime(FakeRuntime):
        """Applies the endpoint the way the real worker_context does."""

        def worker_context(self, *, ffmpeg_bin, extra_env, **kwargs):
            context = super().worker_context(
                ffmpeg_bin=ffmpeg_bin, extra_env=extra_env, **kwargs
            )
            from finesub_bootstrap import model_fetch

            model_fetch.apply_hf_endpoint(
                context.environment, data_root=self.paths.data_root, region="cn"
            )
            return context

    endpoints: list[str] = []
    xet_settings: list[str | None] = []

    def prefetch(model_ids, **kwargs):
        endpoints.append(kwargs["context"].environment.get("HF_ENDPOINT", ""))
        environment = {**os.environ, **kwargs["context"].environment}
        xet_settings.append(environment.get("HF_HUB_DISABLE_XET"))
        if len(endpoints) == 1:
            # The shape run_model_prefetch really raises: the download happens
            # in a subprocess, so what reaches us is its output tail wrapped in
            # ModelPrefetchFailed, never the original exception.
            raise ModelPrefetchFailed("模型下载失败：Connection reset by peer")
        _install_managed_weights(service.runtime.paths.models, *model_ids)

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=InjectingRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    service.install("models", lambda event: None)

    assert endpoints == ["https://mirror.example", ""]
    assert xet_settings == (["1", None] if user_xet is None else [user_xet, user_xet])


def test_refused_proxy_retries_direct_before_changing_model_source(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    table = tmp_path / "sources.json"
    table.write_text(
        json.dumps({"hfEndpoint": "https://mirror.example"}), encoding="utf-8"
    )
    monkeypatch.setenv("FINESUB_DOWNLOAD_SOURCES", str(table))
    monkeypatch.setenv("FINESUB_DOWNLOAD_REGION", "cn")
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    monkeypatch.setattr(
        "desktop.backend.resources.desktop_service.network_routes",
        lambda: [
            NetworkRoute("代理", "socks5://127.0.0.1:7890"),
            NetworkRoute("直连", None),
        ],
    )
    attempts: list[tuple[str, str | None]] = []
    logs: list[str] = []

    def prefetch(model_ids, **kwargs):
        attempts.append(
            (kwargs["context"].environment.get("HF_ENDPOINT", ""), kwargs["route"].proxy)
        )
        if len(attempts) == 1:
            raise ModelPrefetchFailed("httpx.ConnectError: [WinError 10061]")
        _install_managed_weights(service.runtime.paths.models, *model_ids)

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    result = service.install("models", lambda event: None, log=logs.append)

    assert result.state == "ready"
    assert attempts == [
        ("https://mirror.example", "socks5://127.0.0.1:7890"),
        ("https://mirror.example", None),
    ]
    assert download_routes.failures(service.runtime.paths.data_root, "huggingface") == 0
    assert any("改用下一连接方式" in line for line in logs)


def test_model_source_changes_only_after_direct_transport_fails(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    table = tmp_path / "sources.json"
    table.write_text(
        json.dumps({"hfEndpoint": "https://mirror.example"}), encoding="utf-8"
    )
    monkeypatch.setenv("FINESUB_DOWNLOAD_SOURCES", str(table))
    monkeypatch.setenv("FINESUB_DOWNLOAD_REGION", "cn")
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    monkeypatch.setattr(
        "desktop.backend.resources.desktop_service.network_routes",
        lambda: [
            NetworkRoute("代理", "socks5://127.0.0.1:7890"),
            NetworkRoute("直连", None),
        ],
    )
    attempts: list[tuple[str, str | None]] = []

    def prefetch(model_ids, **kwargs):
        attempts.append(
            (kwargs["context"].environment.get("HF_ENDPOINT", ""), kwargs["route"].proxy)
        )
        if len(attempts) < 3:
            raise ModelPrefetchFailed("httpx.ConnectError: [WinError 10061]")
        _install_managed_weights(service.runtime.paths.models, *model_ids)

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    assert service.install("models", lambda event: None).state == "ready"
    assert attempts == [
        ("https://mirror.example", "socks5://127.0.0.1:7890"),
        ("https://mirror.example", None),
        ("", "socks5://127.0.0.1:7890"),
    ]


@pytest.mark.parametrize("user_xet", [None, "0", "1"])
def test_cached_overseas_route_can_recover_through_configured_mirror(
    tmp_path: Path, monkeypatch, user_xet
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    table = tmp_path / "sources.json"
    table.write_text(
        json.dumps({"hfEndpoint": "https://mirror.example"}), encoding="utf-8"
    )
    monkeypatch.setenv("FINESUB_DOWNLOAD_SOURCES", str(table))
    monkeypatch.delenv("FINESUB_HF_ENDPOINT", raising=False)
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    if user_xet is None:
        monkeypatch.delenv("HF_HUB_DISABLE_XET", raising=False)
    else:
        monkeypatch.setenv("HF_HUB_DISABLE_XET", user_xet)
    monkeypatch.setattr(
        download_routes,
        "resolve_region",
        lambda _root: download_routes.RouteDecision("global", "cached"),
    )
    monkeypatch.setattr(
        "desktop.backend.resources.desktop_service.network_routes",
        lambda: [NetworkRoute("直连", None)],
    )
    endpoints: list[str] = []
    xet_settings: list[str | None] = []

    def prefetch(model_ids, **kwargs):
        endpoints.append(kwargs["context"].environment.get("HF_ENDPOINT", ""))
        environment = {**os.environ, **kwargs["context"].environment}
        xet_settings.append(environment.get("HF_HUB_DISABLE_XET"))
        if len(endpoints) == 1:
            raise ModelPrefetchFailed("httpx.ConnectError: official unreachable")
        _install_managed_weights(service.runtime.paths.models, *model_ids)

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    assert service.install("models", lambda event: None).state == "ready"
    assert endpoints == ["", "https://mirror.example"]
    assert xet_settings == ([None, "1"] if user_xet is None else [user_xet, user_xet])


def test_forced_official_model_source_is_not_overridden_after_failure(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    monkeypatch.setattr(
        download_routes,
        "resolve_region",
        lambda _root: download_routes.RouteDecision("global", "forced"),
    )
    monkeypatch.setattr(
        "desktop.backend.resources.desktop_service.network_routes",
        lambda: [NetworkRoute("直连", None)],
    )
    calls: list[str] = []

    def prefetch(_model_ids, **kwargs):
        calls.append(kwargs["context"].environment.get("HF_ENDPOINT", ""))
        raise ModelPrefetchFailed("httpx.ConnectError: official unreachable")

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    with pytest.raises(ModelPrefetchFailed):
        service.install("models", lambda event: None)
    assert calls == [""]


def test_offline_transport_does_not_permanently_disable_backup_mirror(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    table = tmp_path / "sources.json"
    table.write_text(
        json.dumps({"hfEndpoint": "https://mirror.example"}), encoding="utf-8"
    )
    monkeypatch.setenv("FINESUB_DOWNLOAD_SOURCES", str(table))
    monkeypatch.delenv("FINESUB_HF_ENDPOINT", raising=False)
    monkeypatch.delenv("HF_ENDPOINT", raising=False)
    monkeypatch.setattr(
        download_routes,
        "resolve_region",
        lambda _root: download_routes.RouteDecision("global", "cached"),
    )
    monkeypatch.setattr(
        "desktop.backend.resources.desktop_service.network_routes",
        lambda: [NetworkRoute("直连", None)],
    )

    def prefetch(_model_ids, **_kwargs):
        raise ModelPrefetchFailed("httpx.ConnectError: offline")

    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=prefetch,
    )
    service.install("uv", lambda event: None)
    _install_managed_weights(service.runtime.paths.models, "separator", "qwen-referee")

    for _ in range(3):
        with pytest.raises(ModelPrefetchFailed):
            service.install("models", lambda event: None)
    assert download_routes.failures(service.runtime.paths.data_root, "huggingface") == 0


def test_a_successful_prefetch_must_also_pass_the_final_cache_check(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    service = DesktopResourceService(
        bootstrap=FakeBootstrap(tmp_path),
        runtime=FakeRuntime(tmp_path),
        system_tool_finders={},
        model_prefetch=lambda _ids, **_kwargs: None,
    )
    service.install("uv", lambda event: None)

    with pytest.raises(RuntimeError, match="完整性检查"):
        service.install("models", lambda event: None)


def test_an_outdated_tool_does_not_stop_a_task(tmp_path: Path) -> None:
    # The whole reason the state exists: yt-dlp needs regular bumps, and a bump
    # must offer an upgrade, not wall off everyone who already has a copy.
    service = _service(tmp_path)
    for resource_id in ("uv", "ffmpeg", "git", "yt-dlp"):
        service.install(resource_id, lambda event: None)
    service.bootstrap.states["yt-dlp"] = ResourceStatus(
        id="yt-dlp",
        version="2026.08.01",
        installed_version="2026.05.02",
        state="outdated",
    )

    assert service.status("yt-dlp").state == "outdated"
    assert service.task_ready() is True
    assert service.ensure(("yt-dlp",)) == []


def test_an_interrupted_download_does_not_count_as_installed(
    tmp_path: Path, monkeypatch
) -> None:
    # snapshot_download leaves the repository directory behind when it is cut
    # short. Reading that as "installed" told the user the weights were ready
    # while their first task quietly fetched the rest.
    _isolate_shared_caches(monkeypatch, tmp_path)
    service = _service(tmp_path)
    service.install("uv", lambda event: None)
    models_root = service.runtime.paths.models
    _install_managed_weights(models_root, "separator", "whisper", "qwen-referee")
    managed_hf, _ = model_caches.managed_model_dirs(models_root)
    blobs = managed_hf / "hub" / _CACHE_DIR_BY_MODEL["qwen-referee"] / "blobs"
    blobs.mkdir(parents=True, exist_ok=True)
    (blobs / "deadbeef.incomplete").write_bytes(b"half a tensor")

    assert model_caches.missing_pipeline_models(models_root) == ("qwen-referee",)
    assert service.status("models").state == "missing"


def test_a_repository_directory_without_a_snapshot_is_not_installed(
    tmp_path: Path, monkeypatch
) -> None:
    _isolate_shared_caches(monkeypatch, tmp_path)
    service = _service(tmp_path)
    models_root = service.runtime.paths.models
    _install_managed_weights(models_root, "separator", "qwen-referee")
    managed_hf, _ = model_caches.managed_model_dirs(models_root)
    (managed_hf / "hub" / _CACHE_DIR_BY_MODEL["whisper"]).mkdir(parents=True)

    assert model_caches.missing_pipeline_models(models_root) == ("whisper",)


def test_an_empty_snapshot_revision_is_not_installed(
    tmp_path: Path, monkeypatch
) -> None:
    # snapshot_download creates the revision directory before linking files
    # into it, and no blob is marked .incomplete yet inside that window.
    _isolate_shared_caches(monkeypatch, tmp_path)
    service = _service(tmp_path)
    models_root = service.runtime.paths.models
    _install_managed_weights(models_root, "separator", "whisper")
    managed_hf, _ = model_caches.managed_model_dirs(models_root)
    empty = (
        managed_hf / "hub" / _CACHE_DIR_BY_MODEL["qwen-referee"] / "snapshots" / "abc"
    )
    empty.mkdir(parents=True)

    assert model_caches.missing_pipeline_models(models_root) == ("qwen-referee",)
