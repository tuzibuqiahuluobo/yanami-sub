"""Desktop discovery and command overrides for FineSub local-agent CLIs.

FineSub deliberately resolves native commands without a shell. That is the
right execution policy, but a Windows desktop process often inherits an old
PATH and some supported tools are installed as Node entry scripts or source
checkouts rather than native executables. This module finds those concrete
interpreter/script pairs without running them, then feeds the same command to
both the readiness probe and isolated task workers.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
import ctypes
from dataclasses import replace
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time

from desktop.backend.common.core_compat import unified_llm_contract

COMMANDS_ENV = "YANAMI_SUB_LOCAL_AGENT_COMMANDS"
LOCAL_AGENT_TIERS = (
    "LOCAL_OPENCODE", "LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH",
    "LOCAL_CODEBUDDY" if unified_llm_contract() else "LOCAL_WORKBUDDY",
)
_PATCH_MARKER = "_yanami_sub_command_overrides"
_ERROR_MODE_LOCK = threading.Lock()
LOGGER = logging.getLogger(__name__)
_PROBE_CONTEXT = ContextVar("yanami_agent_probe", default=None)


class _ProbeSubprocess:
    """Adapt only FineSub's CLI probes, never the shared subprocess module."""

    def __getattr__(self, name):
        return getattr(subprocess, name)

    def run(self, *args, **kwargs):
        context = _PROBE_CONTEXT.get()
        if context is not None:
            deadline, cancel = context
            remaining = deadline - time.monotonic()
            if remaining <= 0 or (cancel is not None and cancel.is_set()):
                raise subprocess.TimeoutExpired(args[0], 0)
            kwargs["timeout"] = min(kwargs.get("timeout") or 15, 15, remaining)
            kwargs.setdefault("stdin", subprocess.DEVNULL)
            if os.name == "nt":
                kwargs["creationflags"] = kwargs.get("creationflags", 0) | subprocess.CREATE_NO_WINDOW
        return subprocess.run(*args, **kwargs)


@contextmanager
def bounded_agent_probe(deadline: float, cancel: threading.Event | None = None):
    # The pinned core has no probe-process injection seam. A module-local
    # facade plus thread-local context leaves task and interactive calls alone.
    from finesub.llm.agent import local_agent

    if not isinstance(local_agent.subprocess, _ProbeSubprocess):
        local_agent.subprocess = _ProbeSubprocess()
    token = _PROBE_CONTEXT.set((deadline, cancel))
    try:
        with suppress_windows_child_error_dialogs():
            yield
    finally:
        _PROBE_CONTEXT.reset(token)


def _split_path(value: str) -> Iterator[Path]:
    for raw in value.split(os.pathsep):
        item = raw.strip().strip('"')
        if item:
            yield Path(os.path.expandvars(item)).expanduser()


def refresh_windows_path(environ: dict[str, str] | None = None) -> str:
    """Merge fresh user/machine PATH values into this long-running process."""

    target = environ if environ is not None else os.environ
    if os.name != "nt":
        return target.get("PATH", "")
    values = [target.get("PATH", "")]
    try:
        import winreg

        locations = (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, r"Environment"),
        )
        for hive, subkey in locations:
            try:
                with winreg.OpenKey(hive, subkey) as key:
                    value, _ = winreg.QueryValueEx(key, "Path")
                if isinstance(value, str):
                    values.append(os.path.expandvars(value))
            except OSError:
                continue
    except ImportError:  # pragma: no cover - Windows-only module
        pass

    seen: set[str] = set()
    merged: list[str] = []
    for value in values:
        for path in _split_path(value):
            normalized = os.path.normcase(os.path.abspath(path))
            if normalized in seen:
                continue
            seen.add(normalized)
            merged.append(str(path))
    target["PATH"] = os.pathsep.join(merged)
    return target["PATH"]


def _native_command(
    name: str, environ: Mapping[str, str] | None = None
) -> Path | None:
    search_path = None if environ is None else environ.get("PATH", "")
    for spelling in (f"{name}.exe", name):
        found = shutil.which(spelling, path=search_path)
        if found and Path(found).suffix.lower() == ".exe":
            return Path(found).resolve()
    return None


def _newest(paths: Iterable[Path]) -> Path | None:
    candidates: list[tuple[float, Path]] = []
    for path in paths:
        try:
            if path.is_file():
                candidates.append((path.stat().st_mtime, path))
        except OSError:
            continue
    if not candidates:
        return None
    return max(candidates, key=lambda item: item[0])[1].resolve()


def _node(environ: Mapping[str, str]) -> Path | None:
    return _native_command("node", environ)


_NPM_INSTALLERS = {
    "LOCAL_OPENCODE": "opencode-ai",
    "LOCAL_CODEX": "@openai/codex",
    "LOCAL_CODEBUDDY": "@tencent-ai/codebuddy-code",
}
_POWERSHELL_INSTALLERS = {
    "LOCAL_AGY": "https://antigravity.google/cli/install.ps1",
    "LOCAL_CLAUDE": "https://claude.ai/install.ps1",
    "LOCAL_DSH": (
        "https://raw.githubusercontent.com/peiyuwang54/deepseek-harness-cli/"
        "4acd0f7cc7714d31645e16de50802c796b5d36d5/apps/cli/install/install.ps1"
    ),
}
_INSTALL_ENVIRONMENT = {
    "ALLUSERSPROFILE", "APPDATA", "COMSPEC", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA",
    "OS", "PATH", "PATHEXT", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)",
    "PROCESSOR_ARCHITECTURE", "PROCESSOR_ARCHITEW6432", "SYSTEMDRIVE", "SYSTEMROOT",
    "TEMP", "TMP", "USERNAME", "USERPROFILE", "WINDIR",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
}


def install_agent_cli(tier: str, cwd: Path) -> dict[str, bool]:
    """Accept a known tier only. No caller-supplied command, URL or path."""
    if tier not in _NPM_INSTALLERS and tier not in _POWERSHELL_INSTALLERS:
        raise ValueError("不支持此 CLI 的一键安装。 / No installer for this CLI.")
    refresh_windows_path()
    if tier in _NPM_INSTALLERS:
        node = _node(os.environ)
        npm = node.parent / "node_modules/npm/bin/npm-cli.js" if node else None
        if not node or not npm or not npm.is_file():
            raise ValueError("未找到 Node.js 和 npm，请先安装 Node.js LTS。 / Install Node.js LTS with npm first.")
        command = [str(node), str(npm), "install", "-g", _NPM_INSTALLERS[tier],
                   "--registry=https://registry.npmjs.org/", "--no-audit", "--no-fund"]
        timeout = 300
    else:
        root = os.environ.get("SystemRoot")
        powershell = Path(root) / "System32/WindowsPowerShell/v1.0/powershell.exe" if root else None
        if not powershell or not powershell.is_file():
            raise ValueError("未找到 Windows PowerShell，请手动安装。 / Windows PowerShell is unavailable.")
        # The selected URL is a code constant; never run a command from the webview.
        script = (
            "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; "
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; "
            f"& ([scriptblock]::Create((Invoke-RestMethod -Uri '{_POWERSHELL_INSTALLERS[tier]}')))"
        )
        command = [str(powershell), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script]
        timeout = 960 if tier == "LOCAL_DSH" else 600
    try:
        result = subprocess.run(
            command,
            env={key: value for key, value in os.environ.items() if key.upper() in _INSTALL_ENVIRONMENT},
            cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=timeout,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError("安装未完成。请检查网络，再试一次或复制命令到 PowerShell。 / Installation did not finish. Check the network or run the command manually.") from error
    if result.returncode:
        raise ValueError(f"安装失败（退出码 {result.returncode}）。请在 PowerShell 运行安装命令查看详情。 / Installation failed. Run the command in PowerShell to see details.")
    refresh_windows_path()
    return {"installed": True}


def _path_directories(environ: Mapping[str, str]) -> list[Path]:
    return list(_split_path(environ.get("PATH", "")))


def _npm_entry(
    path_directories: Iterable[Path],
    package: tuple[str, ...],
    relative: tuple[str, ...],
) -> Path | None:
    for directory in path_directories:
        candidate = directory.joinpath("node_modules", *package, *relative)
        try:
            if candidate.is_file():
                return candidate.resolve()
        except OSError:
            continue
    return None


def _npm_codex(path_directories: Iterable[Path]) -> Path | None:
    candidates: list[Path] = []
    for directory in path_directories:
        scope = directory / "node_modules/@openai"
        for package_root in (scope, scope / "codex/node_modules/@openai"):
            candidates.extend(package_root.glob("codex-win32-*/vendor/*/bin/codex.exe"))
            candidates.extend(package_root.glob("codex-win32-*/vendor/*/codex/codex.exe"))
    return _newest(candidates)


def _workbuddy_command(
    environ: Mapping[str, str],
    path_directories: Iterable[Path],
    fallback_node: Path | None,
) -> tuple[str, ...] | None:
    entry: Path | None = None
    for directory in path_directories:
        shim = directory / "codebuddy"
        if not shim.is_file():
            continue
        try:
            text = shim.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for quoted in re.findall(r'"([^"]+)"', text):
            candidate = Path(quoted)
            if candidate.name.lower().startswith("codebuddy") and candidate.is_file():
                entry = candidate.resolve()
                break
        if entry is not None:
            break
    if entry is None:
        local_app_data = environ.get("LOCALAPPDATA", "").strip()
        if local_app_data:
            candidate = (
                Path(local_app_data)
                / "Programs"
                / "WorkBuddy"
                / "resources"
                / "app.asar.unpacked"
                / "cli"
                / "bin"
                / "codebuddy"
            )
            if candidate.is_file():
                entry = candidate.resolve()
    if entry is None:
        return None

    home = Path(environ.get("USERPROFILE") or Path.home())
    versions = home / ".workbuddy" / "binaries" / "node" / "versions"
    try:
        current = (versions / "current").read_text(encoding="utf-8").strip()
    except OSError:
        current = ""
    bundled_node = versions / current / "node.exe" if current else None
    node = (
        bundled_node.resolve()
        if bundled_node is not None and bundled_node.is_file()
        else fallback_node
    )
    return (str(node), str(entry)) if node is not None else None


def _source_roots(environ: Mapping[str, str]) -> list[Path]:
    r"""Safe source checkout discovery limited to user directories.

    RC6.13+: Removed drive-root scanning (X:\deepseek-harness) to prevent
    security issue where arbitrary bin.js at drive roots could be executed.
    Only checks user-controlled directories now.
    """
    home = Path(environ.get("USERPROFILE") or Path.home())
    roots: list[Path] = []
    for parent in (home, home / "Documents", home / "source" / "repos"):
        roots.append(parent / "deepseek-harness")
    # RC6.13+: Removed _windows_drive_roots() scan for security.
    # Drive roots (C:\, D:\, etc.) are writable by other users and network
    # shares, allowing code execution via planted bin.js files.
    # Users with non-standard install locations should use Settings to
    # specify the path explicitly.
    return roots


def validated_dsh_path(value: str, environ: Mapping[str, str] | None = None) -> tuple[str, tuple[str, ...]]:
    """Validate a user-selected DSH CLI without running arbitrary candidates."""

    if not value or not value.strip():
        raise ValueError("请选择 DSH 安装目录或 dsh.exe。")
    try:
        selected = Path(value.strip().strip('"')).expanduser().resolve(strict=True)
        if selected.is_dir():
            binary = _newest(selected / directory / name
                for directory in ("", "bin") for name in ("deepseek-harness-cli.exe", "dsh.exe"))
            if binary is not None:
                return str(selected), (str(binary),)
            entry = selected / "apps" / "cli" / "lib" / "bin.js"
        elif selected.name.lower() in {"dsh.exe", "deepseek-harness-cli.exe"}:
            if not selected.is_file():
                raise ValueError("DSH 可执行文件不存在。")
            return str(selected), (str(selected),)
        elif tuple(part.lower() for part in selected.parts[-4:]) == ("apps", "cli", "lib", "bin.js"):
            entry = selected
        elif tuple(part.lower() for part in selected.parts[-5:]) == ("node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"):
            entry = selected
        else:
            raise ValueError("请选择 DeepSeek Harness CLI 安装目录、deepseek-harness-cli.exe 或受支持的 CLI 入口。")
        if not entry.is_file():
            raise ValueError("该目录缺少受支持的 DSH CLI 脚本。")
        node = _node(environ or os.environ)
        if node is None:
            raise ValueError("已找到 DSH，但未找到 node.exe；请安装 Node.js 并重试。")
        return str(selected), (str(node), str(entry.resolve()))
    except OSError as error:
        raise ValueError(f"无法访问所选 DSH 路径：{error}") from error


def validated_agent_path(
    tier: str, value: str, environ: Mapping[str, str] | None = None,
) -> tuple[str, tuple[str, ...]]:
    """Resolve an explicitly selected supported CLI without invoking a shell."""

    if tier not in LOCAL_AGENT_TIERS:
        raise ValueError("不支持的本地 Agent。")
    if tier == "LOCAL_DSH":
        return validated_dsh_path(value, environ)
    if not value.strip():
        raise ValueError("请选择 Agent 安装目录或可执行文件。")
    names = {
        "LOCAL_AGY": ("agy.exe",),
        "LOCAL_CLAUDE": ("claude.exe", "cli.js"),
        "LOCAL_CODEX": ("codex.exe",),
        "LOCAL_OPENCODE": ("opencode.exe",),
        "LOCAL_WORKBUDDY": ("codebuddy.exe", "codebuddy"),
        "LOCAL_CODEBUDDY": ("codebuddy.exe", "codebuddy"),
    }[tier]
    try:
        selected = Path(value.strip().strip('"')).expanduser().resolve(strict=True)
        if selected.is_dir():
            candidates = [selected / name for name in names]
            candidates += [selected / "bin" / name for name in names]
            if tier == "LOCAL_CLAUDE":
                candidates.append(selected / "node_modules" / "@anthropic-ai" / "claude-code" / "cli.js")
            if tier == "LOCAL_WORKBUDDY":
                candidates.append(selected / "resources" / "app.asar.unpacked" / "cli" / "bin" / "codebuddy")
            if tier == "LOCAL_CODEBUDDY":
                candidates.append(selected / "node_modules" / "@tencent-ai" / "codebuddy-code" / "bin" / "codebuddy")
            entry = next((candidate for candidate in candidates if candidate.is_file()), None)
        else:
            entry = selected if selected.is_file() and selected.name.lower() in names else None
        if entry is None:
            raise ValueError(f"所选路径中未找到 {tier.removeprefix('LOCAL_')} 的受支持 CLI。")
        entry = entry.resolve(strict=True)
        if entry.suffix.lower() == ".exe":
            return str(selected), (str(entry),)
        if tier == "LOCAL_CODEBUDDY":
            try:
                package = json.loads((entry.parent.parent / "package.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                package = {}
            if not isinstance(package, dict) or entry.parent.name != "bin" or package.get("name") != "@tencent-ai/codebuddy-code":
                raise ValueError(
                    "请选择独立安装的 @tencent-ai/codebuddy-code CLI，不支持复用 WorkBuddy 桌面内置 CLI。"
                )
        node = _node(environ or os.environ)
        if node is None:
            raise ValueError("已找到 Agent CLI，但未找到 node.exe；请安装 Node.js 并重试。")
        return str(selected), (str(node), str(entry))
    except OSError as error:
        raise ValueError(f"无法访问所选 Agent 路径：{error}") from error


def discover_local_agent_commands(
    *,
    environ: dict[str, str] | None = None,
    source_roots: Iterable[Path] | None = None,
    preferred_dsh_path: str = "",
    preferred_paths: Mapping[str, str] | None = None,
) -> dict[str, tuple[str, ...]]:
    """Resolve supported agents to shell-free commands without launching any."""

    target = environ if environ is not None else os.environ
    refresh_windows_path(target)
    path_directories = _path_directories(target)
    npm_home = Path(target["APPDATA"]) / "npm" if target.get("APPDATA") else None
    npm_directories = [*path_directories, *([npm_home] if npm_home else [])]
    home = Path(target["USERPROFILE"]) if target.get("USERPROFILE") else None
    node = _node(target)
    commands: dict[str, tuple[str, ...]] = {}

    local_app_data_value = target.get("LOCALAPPDATA", "").strip()
    local_app_data = Path(local_app_data_value) if local_app_data_value else None
    opencode = _native_command("opencode", target) or _newest(
        root / prefix / "opencode-windows-x64/bin/opencode.exe"
        for root in npm_directories
        for prefix in ("node_modules", "node_modules/opencode-ai/node_modules")
    )
    if opencode:
        commands["LOCAL_OPENCODE"] = (str(opencode),)
    codex = _native_command("codex", target)
    if codex is None and local_app_data is not None:
        codex = _newest(
            (local_app_data / "OpenAI" / "Codex" / "bin").glob("*/codex.exe")
        )
    if codex is None:
        codex = _npm_codex(npm_directories)
    if codex is not None:
        commands["LOCAL_CODEX"] = (str(codex),)

    claude = _native_command("claude", target)
    if claude is None and home is not None:
        claude = _newest([home / ".local/bin/claude.exe"])
    if claude is not None:
        commands["LOCAL_CLAUDE"] = (str(claude),)
    elif node is not None:
        claude_entry = _npm_entry(
            npm_directories,
            ("@anthropic-ai", "claude-code"),
            ("cli.js",),
        )
        if claude_entry is not None:
            commands["LOCAL_CLAUDE"] = (str(node), str(claude_entry))

    dsh = _native_command("dsh", target) or _native_command("deepseek-harness-cli", target)
    if dsh is None and home is not None:
        dsh = _newest([home / ".deepseek-harness-cli/bin/deepseek-harness-cli.exe"])
    if dsh is not None:
        commands["LOCAL_DSH"] = (str(dsh),)
    elif node is not None:
        dsh_entry = _npm_entry(
            path_directories,
            ("@deepseek-ai", "dsh"),
            ("lib", "bin.js"),
        )
        if dsh_entry is None:
            for root in source_roots or _source_roots(target):
                candidate = root / "apps" / "cli" / "lib" / "bin.js"
                try:
                    if candidate.is_file():
                        dsh_entry = candidate.resolve()
                        break
                except OSError:
                    continue
        if dsh_entry is not None:
            commands["LOCAL_DSH"] = (str(node), str(dsh_entry))

    if preferred_dsh_path:
        try:
            _, commands["LOCAL_DSH"] = validated_dsh_path(preferred_dsh_path, target)
        except ValueError as error:
            LOGGER.warning("saved DSH path is unavailable; using automatic discovery: %s", error)

    agy = _native_command("agy", target)
    if agy is None and local_app_data is not None:
        agy = _newest([local_app_data / "agy/bin/agy.exe"])
    if agy is not None:
        commands["LOCAL_AGY"] = (str(agy),)

    codebuddy = _native_command("codebuddy", target)
    if unified_llm_contract():
        if codebuddy is not None:
            commands["LOCAL_CODEBUDDY"] = (str(codebuddy),)
        elif node is not None:
            entry = _npm_entry(npm_directories,
                               ("@tencent-ai", "codebuddy-code"), ("bin", "codebuddy"))
            if entry is not None:
                try:
                    _, commands["LOCAL_CODEBUDDY"] = validated_agent_path("LOCAL_CODEBUDDY", str(entry), target)
                except ValueError as error:
                    LOGGER.warning("independent CodeBuddy CLI path is unavailable: %s", error)
    elif codebuddy is not None:
        commands["LOCAL_WORKBUDDY"] = (str(codebuddy),)
    else:
        workbuddy_command = _workbuddy_command(target, path_directories, node)
        if workbuddy_command is not None:
            commands["LOCAL_WORKBUDDY"] = workbuddy_command
    for tier, path in (preferred_paths or {}).items():
        if tier not in LOCAL_AGENT_TIERS or not isinstance(path, str) or not path.strip():
            continue
        try:
            _, commands[tier] = validated_agent_path(tier, path, target)
        except ValueError as error:
            LOGGER.warning("saved %s path is unavailable; using automatic discovery: %s", tier, error)
    return commands


def _commands_from_environment() -> dict[str, tuple[str, ...]]:
    try:
        document = json.loads(os.environ.get(COMMANDS_ENV, "{}"))
    except (TypeError, ValueError):
        return {}
    if not isinstance(document, dict):
        return {}
    commands: dict[str, tuple[str, ...]] = {}
    for tier, raw in document.items():
        if not isinstance(tier, str) or not isinstance(raw, list):
            continue
        command = tuple(str(part) for part in raw if isinstance(part, str) and part)
        if command:
            commands[tier.strip().upper()] = command
    return commands


def install_local_agent_command_overrides() -> dict[str, tuple[str, ...]]:
    """Install one process-local adapter over FineSub's driver config seam."""

    from finesub.llm.routing import execution_policy

    commands = _commands_from_environment()
    if getattr(execution_policy.ExecutionSettings, _PATCH_MARKER, False):
        return commands
    original = execution_policy.ExecutionSettings.driver_config_for

    def driver_config_for(self, *, provider_tier: str, model: str):
        config = original(self, provider_tier=provider_tier, model=model)
        command = _commands_from_environment().get(provider_tier.strip().upper())
        return replace(config, command=command) if command else config

    execution_policy.ExecutionSettings.driver_config_for = driver_config_for
    setattr(execution_policy.ExecutionSettings, _PATCH_MARKER, True)
    return commands


def configure_local_agents(user_data: Path | None = None) -> dict[str, tuple[str, ...]]:
    preferred_dsh_path = ""
    preferred_paths: dict[str, str] = {}
    if user_data is not None:
        from desktop.backend.settings.preferences import PreferencesStore

        ui = PreferencesStore(user_data).load().ui
        saved = ui.get("dshPath")
        if isinstance(saved, str):
            preferred_dsh_path = saved
        raw_paths = ui.get("agentPaths")
        if isinstance(raw_paths, dict):
            preferred_paths = {
                tier: path for tier, path in raw_paths.items()
                if tier in LOCAL_AGENT_TIERS and isinstance(path, str)
            }
    try:
        options = {}
        if preferred_dsh_path:
            options["preferred_dsh_path"] = preferred_dsh_path
        if preferred_paths:
            options["preferred_paths"] = preferred_paths
        commands = discover_local_agent_commands(**options)
    except OSError:
        # Optional Agent discovery must not prevent the desktop from opening.
        commands = {}
    os.environ[COMMANDS_ENV] = json.dumps(commands, ensure_ascii=False)
    install_local_agent_command_overrides()
    return commands


@contextmanager
def suppress_windows_child_error_dialogs():
    """Keep a broken optional CLI from opening a modal system error box."""

    if os.name != "nt":
        yield
        return
    # These are inherited by child processes. The probe still receives the
    # actual non-zero exit/error and reports it in the readiness row.
    flags = 0x0001 | 0x0002 | 0x8000  # FAILCRITICAL | NOGPFAULT | NOOPENFILE
    with _ERROR_MODE_LOCK:
        kernel32 = ctypes.windll.kernel32
        previous = kernel32.SetErrorMode(flags)
        try:
            yield
        finally:
            kernel32.SetErrorMode(previous)
