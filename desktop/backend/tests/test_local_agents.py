from __future__ import annotations

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

import desktop.backend.settings.local_agents as local_agents
from desktop.backend.settings.local_agents import (
    COMMANDS_ENV,
    configure_local_agents,
    discover_local_agent_commands,
    install_local_agent_command_overrides,
    validated_dsh_path,
    validated_agent_path,
)


@pytest.mark.parametrize(("tier", "package"), local_agents._NPM_INSTALLERS.items())
def test_agent_install_uses_only_trusted_npm_entry(tmp_path, monkeypatch, tier, package):
    node = tmp_path / "node.exe"
    entry = tmp_path / "node_modules/npm/bin/npm-cli.js"
    entry.parent.mkdir(parents=True)
    entry.touch()
    monkeypatch.setattr(local_agents, "_node", lambda env: node)
    monkeypatch.setattr(local_agents, "refresh_windows_path", lambda: None)
    monkeypatch.setenv("FINESUB_KEY_GEMINI", "not-for-installers")
    calls = []

    def run(args, **kwargs):
        calls.append((args, kwargs))
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(local_agents.subprocess, "run", run)
    assert local_agents.install_agent_cli(tier, tmp_path) == {"installed": True}
    assert calls[0][0][:5] == [str(node), str(entry), "install", "-g", package]
    assert "FINESUB_KEY_GEMINI" not in calls[0][1]["env"]
    assert not calls[0][1].get("shell")


@pytest.mark.parametrize(("tier", "url"), local_agents._POWERSHELL_INSTALLERS.items())
def test_native_agent_install_runs_only_known_vendor_script(tmp_path, monkeypatch, tier, url):
    shell = tmp_path / "System32/WindowsPowerShell/v1.0/powershell.exe"
    shell.parent.mkdir(parents=True)
    shell.touch()
    monkeypatch.setenv("SystemRoot", str(tmp_path))
    monkeypatch.setenv("DEEPSEEK_HARNESS_CLI_BASE_URL", "not-used")
    monkeypatch.setattr(local_agents, "refresh_windows_path", lambda: None)

    def run(args, **kwargs):
        assert args[:5] == [str(shell), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]
        assert url in args[-1]
        assert "DEEPSEEK_HARNESS_CLI_BASE_URL" not in kwargs["env"]
        assert not kwargs.get("shell")
        return SimpleNamespace(returncode=7)

    monkeypatch.setattr(local_agents.subprocess, "run", run)
    with pytest.raises(ValueError, match="退出码 7"):
        local_agents.install_agent_cli(tier, tmp_path)
    with pytest.raises(ValueError, match="不支持"):
        local_agents.install_agent_cli(tier + "; other", tmp_path)


def test_default_installer_locations_work_without_path_refresh(tmp_path, monkeypatch):
    local, profile, roaming = (tmp_path / name for name in ("local", "profile", "roaming"))
    binaries = {
        "LOCAL_AGY": local / "agy/bin/agy.exe",
        "LOCAL_CLAUDE": profile / ".local/bin/claude.exe",
        "LOCAL_DSH": profile / ".deepseek-harness-cli/bin/deepseek-harness-cli.exe",
        "LOCAL_CODEX": roaming / "npm/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    }
    for file in binaries.values():
        file.parent.mkdir(parents=True)
        file.touch()
    env = {"PATH": "", "LOCALAPPDATA": str(local), "USERPROFILE": str(profile), "APPDATA": str(roaming)}
    monkeypatch.setattr(local_agents, "refresh_windows_path", lambda env: "")
    assert discover_local_agent_commands(environ=env, source_roots=[]) == {
        key: (str(value.resolve()),) for key, value in binaries.items()
    }
    assert validated_dsh_path(str(profile / ".deepseek-harness-cli"), env)[1] == (str(binaries["LOCAL_DSH"]),)


def test_discovery_supports_native_npm_and_dsh_source_installs(
    tmp_path: Path,
) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    node = bin_dir / "node.exe"
    codex = bin_dir / "codex.exe"
    node.write_bytes(b"node")
    codex.write_bytes(b"codex")
    claude = (
        bin_dir
        / "node_modules"
        / "@anthropic-ai"
        / "claude-code"
        / "cli.js"
    )
    claude.parent.mkdir(parents=True)
    claude.write_text("", encoding="utf-8")
    dsh_root = tmp_path / "deepseek-harness"
    dsh = dsh_root / "apps" / "cli" / "lib" / "bin.js"
    dsh.parent.mkdir(parents=True)
    dsh.write_text("", encoding="utf-8")
    workbuddy_entry = tmp_path / "WorkBuddy" / "cli" / "codebuddy"
    workbuddy_entry.parent.mkdir(parents=True)
    workbuddy_entry.write_text("", encoding="utf-8")
    (bin_dir / "codebuddy").write_text(
        f'#!/bin/sh\n"ignored-node" "{workbuddy_entry}"\n',
        encoding="utf-8",
    )
    workbuddy_versions = (
        tmp_path / "home" / ".workbuddy" / "binaries" / "node" / "versions"
    )
    (workbuddy_versions / "22.22.2").mkdir(parents=True)
    workbuddy_node = workbuddy_versions / "22.22.2" / "node.exe"
    workbuddy_node.write_bytes(b"node")
    (workbuddy_versions / "current").write_text("22.22.2", encoding="utf-8")

    commands = discover_local_agent_commands(
        environ={
            "PATH": str(bin_dir),
            "USERPROFILE": str(tmp_path / "home"),
            "LOCALAPPDATA": str(tmp_path / "local"),
        },
        source_roots=[dsh_root],
    )

    assert commands["LOCAL_CODEX"] == (str(codex.resolve()),)
    assert commands["LOCAL_CLAUDE"] == (
        str(node.resolve()),
        str(claude.resolve()),
    )
    assert commands["LOCAL_DSH"] == (
        str(node.resolve()),
        str(dsh.resolve()),
    )
    if local_agents.unified_llm_contract():
        assert "LOCAL_WORKBUDDY" not in commands
        assert "LOCAL_CODEBUDDY" not in commands  # managed desktop CLI is not the independent CLI
    else:
        assert commands["LOCAL_WORKBUDDY"] == (
            str(workbuddy_node.resolve()),
            str(workbuddy_entry.resolve()),
        )


def test_inaccessible_npm_candidate_does_not_hide_healthy_claude(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken = tmp_path / "broken"
    healthy = tmp_path / "healthy"
    healthy.mkdir()
    node = healthy / "node.exe"
    node.write_bytes(b"node")
    claude = healthy / "node_modules" / "@anthropic-ai" / "claude-code" / "cli.js"
    claude.parent.mkdir(parents=True)
    claude.write_text("", encoding="utf-8")
    inaccessible = broken / "node_modules" / "@anthropic-ai" / "claude-code" / "cli.js"
    original_is_file = Path.is_file

    def is_file(path: Path) -> bool:
        if path == inaccessible:
            raise OSError(448, "untrusted mount point")
        return original_is_file(path)

    monkeypatch.setattr(Path, "is_file", is_file)
    commands = discover_local_agent_commands(
        environ={
            "PATH": os.pathsep.join((str(broken), str(healthy))),
            "LOCALAPPDATA": str(tmp_path / "local"),
            "USERPROFILE": str(tmp_path / "home"),
        },
        source_roots=[],
    )

    assert commands["LOCAL_CLAUDE"] == (str(node.resolve()), str(claude.resolve()))


def test_optional_agent_scan_error_does_not_abort_startup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_discovery() -> dict[str, tuple[str, ...]]:
        raise OSError(448, "untrusted mount point")

    monkeypatch.setattr(local_agents, "discover_local_agent_commands", fail_discovery)
    monkeypatch.setattr(local_agents, "install_local_agent_command_overrides", lambda: {})
    monkeypatch.setenv(COMMANDS_ENV, "before")

    assert configure_local_agents() == {}
    assert json.loads(os.environ[COMMANDS_ENV]) == {}


def test_resolved_command_is_used_by_the_core_driver(
    monkeypatch,
) -> None:
    command = [r"C:\Program Files\nodejs\node.exe", r"G:\deepseek-harness\apps\cli\lib\bin.js"]
    monkeypatch.setenv(COMMANDS_ENV, json.dumps({"LOCAL_DSH": command}))

    install_local_agent_command_overrides()

    from finesub.llm.routing.execution_policy import ExecutionSettings

    config = ExecutionSettings().driver_config_for(
        provider_tier="LOCAL_DSH",
        model="deepseek-chat",
    )
    assert config.command == tuple(command)


def test_explicit_dsh_checkout_outside_home_is_used_without_drive_scan(tmp_path: Path) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    node = bin_dir / "node.exe"
    node.write_bytes(b"node")
    checkout = tmp_path / "other-drive" / "deepseek-harness"
    entry = checkout / "apps" / "cli" / "lib" / "bin.js"
    entry.parent.mkdir(parents=True)
    entry.write_text("", encoding="utf-8")
    environment = {"PATH": str(bin_dir), "USERPROFILE": str(tmp_path / "home")}

    saved, command = validated_dsh_path(str(checkout), environment)
    assert saved == str(checkout.resolve())
    assert command == (str(node.resolve()), str(entry.resolve()))
    commands = discover_local_agent_commands(
        environ=environment, source_roots=[], preferred_dsh_path=saved,
    )
    assert commands["LOCAL_DSH"] == command


def test_explicit_dsh_rejects_unknown_script_and_missing_node(tmp_path: Path) -> None:
    arbitrary = tmp_path / "bin.js"
    arbitrary.write_text("", encoding="utf-8")
    with pytest.raises(ValueError, match="deepseek-harness"):
        validated_dsh_path(str(arbitrary), {"PATH": ""})

    checkout = tmp_path / "deepseek-harness"
    entry = checkout / "apps" / "cli" / "lib" / "bin.js"
    entry.parent.mkdir(parents=True)
    entry.write_text("", encoding="utf-8")
    with pytest.raises(ValueError, match="node.exe"):
        validated_dsh_path(str(checkout), {"PATH": ""})


def test_discovered_npm_dsh_entry_can_be_saved(tmp_path: Path) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    node = bin_dir / "node.exe"
    node.write_bytes(b"node")
    entry = tmp_path / "node_modules" / "@deepseek-ai" / "dsh" / "lib" / "bin.js"
    entry.parent.mkdir(parents=True)
    entry.write_text("", encoding="utf-8")
    saved, command = validated_agent_path("LOCAL_DSH", str(entry), {"PATH": str(bin_dir)})
    assert saved == str(entry.resolve())
    assert command == (str(node.resolve()), str(entry.resolve()))


@pytest.mark.parametrize(
    ("tier", "filename"),
    [("LOCAL_AGY", "agy.exe"), ("LOCAL_CODEX", "codex.exe"),
     ("LOCAL_CLAUDE", "claude.exe"), (local_agents.LOCAL_AGENT_TIERS[-1], "codebuddy.exe")],
)
def test_each_agent_accepts_its_own_explicit_installation(tmp_path: Path, tier: str, filename: str) -> None:
    root = tmp_path / tier
    root.mkdir()
    executable = root / filename
    executable.write_bytes(b"exe")
    saved, command = validated_agent_path(tier, str(root), {"PATH": ""})
    assert saved == str(root.resolve())
    assert command == (str(executable.resolve()),)
    with pytest.raises(ValueError):
        validated_agent_path(tier, str(tmp_path), {"PATH": ""})


def test_explicit_claude_script_requires_node_and_does_not_accept_arbitrary_js(tmp_path: Path) -> None:
    package = tmp_path / "node_modules" / "@anthropic-ai" / "claude-code"
    package.mkdir(parents=True)
    entry = package / "cli.js"
    entry.write_text("", encoding="utf-8")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "node.exe").write_bytes(b"node")
    saved, command = validated_agent_path("LOCAL_CLAUDE", str(entry), {"PATH": str(bin_dir)})
    assert saved == str(entry.resolve())
    assert command[1] == str(entry.resolve())
    with pytest.raises(ValueError, match="node.exe"):
        validated_agent_path("LOCAL_CLAUDE", str(entry), {"PATH": ""})
    with pytest.raises(ValueError):
        validated_agent_path("LOCAL_CODEX", str(entry), {"PATH": str(bin_dir)})
