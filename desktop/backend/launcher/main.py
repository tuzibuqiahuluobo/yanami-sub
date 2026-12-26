from __future__ import annotations

import importlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Any

from finesub_bootstrap.migrations import apply_pending
from finesub_bootstrap.models import ResourceSpec
from finesub_bootstrap.paths import AppPaths, ensure_store, load_app_paths
from finesub_bootstrap.resources import ResourceManager
from desktop.backend.resources.manual_wheels import DesktopRuntimeEnvironment

from desktop.backend.batches.manager import BatchManager
from desktop.backend.common.product import PRODUCT_NAME
from desktop.backend.jobs.launch import WorkerLaunchContext
from desktop.backend.jobs.manager import JobManager
from desktop.backend.launcher.bridge import DesktopBridge
from desktop.backend.launcher.session_log import SessionLog
from desktop.backend.launcher.startup import StartupCancelled, StartupWindow
from desktop.backend.launcher.instance import InstanceGuard, RESTART_WAIT_ENV, acquire_instance
from desktop.backend.launcher.tray import TrayController
from desktop.backend.resources import gpus, install_log, python_interpreter
from desktop.backend.resources.desktop_service import DesktopResourceService
from desktop.backend.resources.install_manager import ResourceInstallManager
from desktop.backend.settings.store import SettingsStore
from desktop.backend.settings.local_agents import configure_local_agents
from desktop.backend.updates.install_manager import UpdateInstallManager
from desktop.backend.updates.installer import AppInstaller, app_version_is_compatible
from desktop.backend.updates.recovery import (
    latest_unapplied_full_update,
    prepare_app_startup,
    take_update_error_reports,
)
from desktop.backend.updates.service import (
    GitHubUpdateService,
    LauncherUpdateConfig,
)


# Desktop bootstrap only. FineSub's dependency locks remain unchanged.
# uv 0.12.17 retries interrupted wheel transfers with HTTP Range when supported.
DESKTOP_UV_FROM_VERSION = "0.11.32"
DESKTOP_UV_VERSION = "0.12.17"
DESKTOP_UV_ASSET = {
    "url": "https://github.com/astral-sh/uv/releases/download/0.12.17/uv-x86_64-pc-windows-msvc.zip",
    "size": 17906210,
    "sha256": "a252121d5b59398fcb137c6ea448176459a44010f33f67e0072305a637119ca7",
}


PUBLIC_BRIDGE_METHODS = (
    "get_bootstrap_state",
    "confirm_app_health",
    "get_diagnostics",
    "select_input_file",
    "select_subtitle_file",
    "side_frame",
    "prepare_side_track",
    "task_preflight",
    "channel_videos",
    "tool_components",
    "caption_subscriptions",
    "inspect_link_media",
    "save_link_subtitle",
    "core_tool",
    "flowocr_status",
    "video_studio",
    "select_flowocr_environment",
    "install_flowocr",
    "run_flowocr",
    "cancel_flowocr",
    "open_flowocr_result",
    "select_batch_files",
    "import_batch_manifest",
    "export_batch_manifest",
    "export_task_log",
    "open_task_log_export_location",
    "start_task",
    "cancel_task",
    "retry_task",
    "resume_task",
    "delete_task_intermediates",
    "delete_task_record",
    "get_task_snapshot",
    "list_tasks",
    "poll_events",
    "start_batch",
    "append_batch",
    "cancel_batch",
    "resume_batch",
    "prepare_batch_translation",
    "get_batch_snapshot",
    "get_batch_completion",
    "list_batches",
    "install_resource",
    "get_resource_install",
    "list_resource_installs",
    "get_resource_statuses",
    "get_download_route",
    "set_download_route",
    "pause_resource_install",
    "open_resource_location",
    "open_resource_dependency_download",
    "get_python_interpreter",
    "select_python_interpreter",
    "set_python_interpreter",
    "clear_python_interpreter",
    "rescan_gpus",
    "get_preferences",
    "save_preferences",
    "save_shared_settings",
    "reload_settings",
    "save_api_keys",
    "delete_api_key",
    "reveal_api_keys",
    "export_api_keys",
    "get_routing_settings",
    "preview_config_migration",
    "apply_config_migration",
    "save_routing_settings",
    "save_provider_key",
    "delete_provider_key",
    "probe_local_agents",
    "open_codebuddy_login",
    "install_agent_cli",
    "open_codex_login",
    "get_dsh_path",
    "set_dsh_path",
    "get_agent_paths",
    "select_agent_path",
    "set_agent_path",
    "get_knowledge_snapshot",
    "knowledge_structure",
    "knowledge_recovery",
    "get_knowledge_entry",
    "run_knowledge_maintenance",
    "run_knowledge_share",
    "select_knowledge_document",
    "export_knowledge_entry",
    "list_batch_knowledge_sources",
    "get_task_knowledge_feedback",
    "run_refined_knowledge_update",
    "run_bilingual_knowledge_update",
    "apply_knowledge_proposal",
    "open_knowledge_directory",
    "check_updates",
    "install_update",
    "get_update_install",
    "open_update_page",
    "open_external_url",
    "open_tasks_directory",
    "list_task_logs",
    "get_task_log_path",
    "open_task_log_location",
    "collect_feedback_logs",
    "feedback_cli_status",
    "publish_feedback_issue",
    "open_published_feedback_issue",
    "open_feedback_report",
    "open_feedback_issue",
    "open_batch_directory",
    "open_batch_output",
    "open_batch_log",
    "open_install_logs",
    "review_timeline",
    "open_output",
    "relocate_data",
    "purge_rebuildable_data",
    "minimize_window",
    "minimize_to_tray",
    "maximize_window",
    "close_window",
    "restart_application",
    "set_window_chrome",
)

# The frameless window draws its own title bar, so the native hit test has to
# be told where it is. These two mirror the CSS -- `--titlebar-height` and the
# three 46px buttons of `.window-actions`; test_window_config.py keeps the two
# sides in step, because a drifting caption band silently steals or leaks the
# drag area.
TITLEBAR_HEIGHT_DP = 40
WINDOW_CONTROLS_WIDTH_DP = 138
# Long enough to cover a cold start on a slow disk, short enough that a window
# which never shows does not hang the callback for the whole session.
WINDOW_READY_TIMEOUT_SECONDS = 10
# The web layer re-applies these from the active theme the moment it paints
# (`useAppearance` -> `set_window_chrome`), so both pairs only describe the
# brief native frame before saved preferences or the light first-run default
# take over. Keep them in step with the `--app-bg` / `--text` pairs in CSS.
LIGHT_WINDOW_COLORS = ("#F2F3F5", "#1A1A1E")
DARK_WINDOW_COLORS = ("#191B1D", "#E9EAEC")


def expose_bridge(window: Any, bridge: DesktopBridge) -> None:
    window.expose(
        *(getattr(bridge, method_name) for method_name in PUBLIC_BRIDGE_METHODS)
    )


def relaunch_application(
    window: Any,
    *,
    executable: Path | None = None,
) -> None:
    """Start the installed launcher, then let this instance close cleanly."""

    target = (executable or Path(sys.executable)).resolve()
    environment = dict(os.environ)
    environment[RESTART_WAIT_ENV] = "1"
    subprocess.Popen(
        [str(target)],
        cwd=str(target.parent),
        close_fds=True,
        env=environment,
    )
    window.destroy()


def dropped_file_path(event: Any) -> str | None:
    paths = dropped_file_paths(event)
    return paths[0] if paths else None


def dropped_file_paths(event: Any) -> list[str]:
    if not isinstance(event, dict):
        return []
    transfer = event.get("dataTransfer")
    if not isinstance(transfer, dict):
        return []
    files = transfer.get("files")
    if not isinstance(files, list) or not files:
        return []
    paths = []
    seen = set()
    for item in files:
        path = item.get("pywebviewFullPath") if isinstance(item, dict) else None
        if isinstance(path, str) and path.strip() and path.casefold() not in seen:
            paths.append(path)
            seen.add(path.casefold())
    return paths


def prepare_window(window: Any) -> None:
    """Everything that needs a real OS window, once pywebview has shown one.

    pywebview runs this callback before the WinForms window exists, so the
    native work waits for `shown`. A slow start must not take the file drop
    down with it: the window is merely plain without native chrome, but
    useless without drop, so the wait failing is a warning, not an abort.
    """

    if window.events.shown.wait(WINDOW_READY_TIMEOUT_SECONDS):
        background, foreground = system_theme_colors()
        apply_native_window_chrome(window, background, foreground)
        enable_native_window_resize(window)
    else:
        print(
            "Warning: the window was not shown within "
            f"{WINDOW_READY_TIMEOUT_SECONDS}s; "
            "native frame colors and resizing are unavailable",
            file=sys.stderr,
        )
    bind_native_file_drop(window)


def bind_native_file_drop(window: Any) -> None:
    from webview.dom import DOMEventHandler

    def ignore_drag(_event: Any) -> None:
        return None

    def dispatch_drop(event: Any) -> None:
        paths = dropped_file_paths(event)
        if not paths:
            return
        encoded = json.dumps({"path": paths[0], "paths": paths}, ensure_ascii=False)
        window.evaluate_js(
            "window.dispatchEvent(new CustomEvent("
            f"'finesub:file-drop', {{detail: {encoded}}}"
            "));"
        )

    events = window.dom.document.events
    # dragenter/dragover exist only for their preventDefault, which pywebview
    # emits synchronously in the injected listener -- the Python callback does
    # nothing. Undebounced, dragover fires tens of times a second and each one
    # serializes a DragEvent (dataTransfer included) across the bridge, which is
    # felt as a stutter while dragging. The debounce collapses that; the drop
    # itself stays immediate.
    events.dragenter += DOMEventHandler(ignore_drag, True, False, debounce=500)
    events.dragover += DOMEventHandler(ignore_drag, True, False, debounce=500)
    events.drop += DOMEventHandler(dispatch_drop, True, False)


def _rgb(value: str) -> tuple[int, int, int]:
    """Parse a CSS color into its channels.

    What arrives is whatever the stylesheet author wrote -- the frontend reads
    these straight out of computed custom properties. Six-digit hex is what the
    themes use today; accepting the short form and rgb() keeps a later theme
    from turning the whole feature into a silently swallowed bridge failure.
    """

    text = value.strip()
    functional = re.fullmatch(r"rgba?\(([^)]*)\)", text, re.IGNORECASE)
    if functional:
        parts = [part for part in re.split(r"[,\s/]+", functional.group(1)) if part]
        if len(parts) < 3:
            raise ValueError(f"unsupported window color: {value!r}")
        channels = tuple(int(round(float(part))) for part in parts[:3])
    else:
        digits = text.lstrip("#")
        if len(digits) == 3:
            digits = "".join(digit * 2 for digit in digits)
        if len(digits) != 6:
            raise ValueError(f"unsupported window color: {value!r}")
        channels = tuple(int(digits[index : index + 2], 16) for index in (0, 2, 4))
    return tuple(min(255, max(0, channel)) for channel in channels)  # type: ignore[return-value]


def _colorref(value: str) -> int:
    red, green, blue = _rgb(value)
    return red | (green << 8) | (blue << 16)


def window_options() -> dict[str, Any]:
    """How the main window is created, apart from its title and URL."""

    return {
        "width": 1180,
        "height": 760,
        "resizable": True,
        "min_size": (720, 520),
        # The app draws its own title bar; see the hit testing above.
        "frameless": True,
        "easy_drag": False,
        "background_color": system_theme_colors()[0],
        # Without this pywebview injects `body { user-select: none }` and the
        # whole app becomes unselectable -- an error message or a resolved path
        # could then only be retyped by hand. The stylesheet turns selection
        # back off where it would fight dragging or clicking.
        "text_select": True,
    }


def system_theme_colors() -> tuple[str, str]:
    """The (background, foreground) pair Windows is currently themed for."""

    if os.name != "nt":
        return LIGHT_WINDOW_COLORS
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        ) as key:
            apps_use_light, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
    except OSError:
        # The value is absent on some builds; light is the Windows default.
        return LIGHT_WINDOW_COLORS
    return LIGHT_WINDOW_COLORS if apps_use_light else DARK_WINDOW_COLORS


def apply_native_window_chrome(
    window: Any,
    background: str,
    foreground: str,
) -> None:
    """Match the Windows frame and resize border to the active app theme."""
    if os.name != "nt":
        return
    native = getattr(window, "native", None)
    if native is None:
        return

    import ctypes
    from webview.platforms.winforms import Func, Type

    background_ref = _colorref(background)
    foreground_ref = _colorref(foreground)
    handle = native.Handle
    hwnd = handle.ToInt64() if hasattr(handle, "ToInt64") else int(handle)
    hwnd_ptr = ctypes.c_void_p(hwnd)

    def install() -> None:
        try:
            from System.Drawing import ColorTranslator

            native.BackColor = ColorTranslator.FromHtml(
                "#%02X%02X%02X" % _rgb(background)
            )
        except Exception:
            # Cosmetic only: this is the color behind the web view while it
            # paints, and the DWM attributes below matter far more.
            pass
        try:
            dwmapi = ctypes.WinDLL("dwmapi")
            dwmapi.DwmSetWindowAttribute.argtypes = [
                ctypes.c_void_p,
                ctypes.c_uint,
                ctypes.c_void_p,
                ctypes.c_uint,
            ]
            dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long
            for attribute, color in (
                (34, background_ref),  # DWMWA_BORDER_COLOR
                (35, background_ref),  # DWMWA_CAPTION_COLOR
                (36, foreground_ref),  # DWMWA_TEXT_COLOR
            ):
                color_value = ctypes.c_uint32(color)
                dwmapi.DwmSetWindowAttribute(
                    hwnd_ptr,
                    attribute,
                    ctypes.byref(color_value),
                    ctypes.sizeof(color_value),
                )
        except (OSError, AttributeError):
            # Older Windows builds may not expose the DWM color attributes.
            pass

    native.Invoke(Func[Type](install))


def enable_native_window_resize(window: Any) -> None:
    """Install frameless resize hit-testing on the WinForms UI thread."""
    if os.name != "nt":
        return
    native = getattr(window, "native", None)
    if native is None:
        return

    import ctypes
    from ctypes import wintypes
    from webview.platforms.winforms import Func, Type

    handle = native.Handle
    hwnd = handle.ToInt64() if hasattr(handle, "ToInt64") else int(handle)
    hwnd_ptr = ctypes.c_void_p(hwnd)
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    comctl32 = ctypes.WinDLL("comctl32", use_last_error=True)
    get_style = (
        user32.GetWindowLongPtrW
        if hasattr(user32, "GetWindowLongPtrW")
        else user32.GetWindowLongW
    )
    set_style = (
        user32.SetWindowLongPtrW
        if hasattr(user32, "SetWindowLongPtrW")
        else user32.SetWindowLongW
    )
    get_style.argtypes = [ctypes.c_void_p, ctypes.c_int]
    get_style.restype = ctypes.c_ssize_t
    set_style.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
    set_style.restype = ctypes.c_ssize_t
    user32.SetWindowPos.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_uint,
    ]
    user32.GetWindowRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.RECT)]
    user32.GetWindowRect.restype = ctypes.c_bool
    user32.IsZoomed.argtypes = [ctypes.c_void_p]
    user32.IsZoomed.restype = ctypes.c_bool

    subclass_proc_type = ctypes.WINFUNCTYPE(
        ctypes.c_ssize_t,
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.c_size_t,
        ctypes.c_ssize_t,
        ctypes.c_size_t,
        ctypes.c_size_t,
    )
    comctl32.SetWindowSubclass.argtypes = [
        ctypes.c_void_p,
        subclass_proc_type,
        ctypes.c_size_t,
        ctypes.c_size_t,
    ]
    comctl32.SetWindowSubclass.restype = ctypes.c_bool
    comctl32.RemoveWindowSubclass.argtypes = [
        ctypes.c_void_p,
        subclass_proc_type,
        ctypes.c_size_t,
    ]
    comctl32.RemoveWindowSubclass.restype = ctypes.c_bool
    comctl32.DefSubclassProc.argtypes = [
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.c_size_t,
        ctypes.c_ssize_t,
    ]
    comctl32.DefSubclassProc.restype = ctypes.c_ssize_t

    @subclass_proc_type
    def hit_test_proc(
        message_hwnd: int,
        message: int,
        wparam: int,
        lparam: int,
        subclass_id: int,
        _reference: int,
    ) -> int:
        if message == 0x0084:  # WM_NCHITTEST
            bounds = wintypes.RECT()
            if user32.GetWindowRect(message_hwnd, ctypes.byref(bounds)):
                packed = lparam
                x = packed & 0xFFFF
                y = (packed >> 16) & 0xFFFF
                x = x - 0x10000 if x & 0x8000 else x
                y = y - 0x10000 if y & 0x8000 else y
                scale = getattr(native, "DeviceDpi", 96) / 96
                border = max(8, round(8 * scale))
                on_left = x < bounds.left + border
                on_right = x >= bounds.right - border
                on_top = y < bounds.top + border
                on_bottom = y >= bounds.bottom - border

                if not user32.IsZoomed(message_hwnd):
                    hit = (
                        13 if on_top and on_left else
                        14 if on_top and on_right else
                        16 if on_bottom and on_left else
                        17 if on_bottom and on_right else
                        10 if on_left else
                        11 if on_right else
                        12 if on_top else
                        15 if on_bottom else
                        0
                    )
                    if hit:
                        return hit

                # Dragging by the title bar has a second implementation in the
                # web layer (`pywebview-drag-region`). Which one is reachable
                # depends on whether the WebView2 child window covers these
                # coordinates -- where it does, the child gets the mouse and
                # this branch is never asked. Both are kept because the
                # unreachable one costs nothing and the region carries no
                # interactive controls either way: window buttons live in the
                # excluded strip on the right.
                caption_height = round(TITLEBAR_HEIGHT_DP * scale)
                controls_width = round(WINDOW_CONTROLS_WIDTH_DP * scale)
                if y < bounds.top + caption_height and x < bounds.right - controls_width:
                    return 2  # HTCAPTION
        elif message == 0x0082:  # WM_NCDESTROY
            comctl32.RemoveWindowSubclass(message_hwnd, hit_test_proc, subclass_id)

        return comctl32.DefSubclassProc(message_hwnd, message, wparam, lparam)

    def install() -> None:
        style = get_style(hwnd_ptr, -16)  # GWL_STYLE
        style |= 0x00040000 | 0x00020000 | 0x00010000  # THICKFRAME, MIN/MAXBOX
        set_style(hwnd_ptr, -16, style)
        user32.SetWindowPos(
            hwnd_ptr,
            None,
            0,
            0,
            0,
            0,
            0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020,
        )  # NOSIZE | NOMOVE | NOZORDER | NOACTIVATE | FRAMECHANGED
        if not comctl32.SetWindowSubclass(hwnd_ptr, hit_test_proc, 1, 0):
            raise ctypes.WinError(ctypes.get_last_error())

    native.Invoke(Func[Type](install))
    window._finesub_hit_test_proc = hit_test_proc


def install_frozen_pywebview_win32(source_path: Path | None = None) -> None:
    module_name = "webview.platforms.win32"
    if module_name in sys.modules:
        return
    try:
        importlib.import_module(module_name)
        return
    except ImportError:
        pass

    source_path = source_path or (
        Path(sys.executable).resolve().parent
        / "webview"
        / "platforms"
        / "win32.py"
    )
    if not source_path.is_file():
        raise ImportError(f"Bundled pywebview win32 backend not found: {source_path}")

    platforms = importlib.import_module("webview.platforms")
    spec = importlib.util.spec_from_file_location(module_name, source_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load pywebview win32 backend: {source_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    try:
        spec.loader.exec_module(module)
    except Exception:
        sys.modules.pop(module_name, None)
        raise
    setattr(platforms, "win32", module)


def resolve_application_root() -> Path:
    configured = os.environ.get("FINESUB_APP_ROOT")
    if configured:
        return Path(configured).expanduser().resolve()
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[3]


def app_icon_path(root: Path) -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS) / "yanami-sub.ico"
    return root / "desktop" / "assets" / "yanami-sub.ico"


def resolve_application_paths(root: Path) -> AppPaths:
    return load_app_paths(root)


def resolve_application_source(paths: AppPaths) -> Path:
    if paths.app_current.is_file():
        try:
            pointer = json.loads(paths.app_current.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError, AttributeError):
            pointer = {}
        current = pointer.get("current")
        if isinstance(current, str) and app_version_is_compatible(paths.root, current):
            source = (paths.app_versions / current).resolve()
            if (
                (source / "src" / "finesub" / "pipeline.py").is_file()
                and (source / "pyproject.toml").is_file()
            ):
                return source
    if (
        not paths.app_versions.is_dir()
        and (paths.root / "src" / "finesub" / "pipeline.py").is_file()
        and (paths.root / "pyproject.toml").is_file()
    ):
        return paths.root
    raise FileNotFoundError("The active FineSub application source was not found")


def resolve_frontend_url(
    paths: AppPaths,
    *,
    development_url: str | None = None,
    installer: AppInstaller | None = None,
) -> str:
    if development_url:
        return development_url
    installer = installer or AppInstaller(paths)
    pointer: dict[str, Any] = {}
    if paths.app_current.is_file():
        try:
            pointer = installer.read_pointer()
        except (OSError, ValueError, json.JSONDecodeError):
            pointer = {}
    current = pointer.get("current")
    if isinstance(current, str) and app_version_is_compatible(paths.root, current):
        candidate = (
            paths.app_versions
            / current
            / "desktop"
            / "frontend"
            / "out"
            / "index.html"
        )
        if candidate.is_file():
            return str(candidate.resolve())
        if pointer.get("pendingHealth"):
            restored = installer.rollback_failed_start()
            if restored:
                restored_frontend = (
                    paths.app_versions
                    / restored
                    / "desktop"
                    / "frontend"
                    / "out"
                    / "index.html"
                )
                if restored_frontend.is_file():
                    return str(restored_frontend.resolve())
    development_static = paths.root / "desktop" / "frontend" / "out" / "index.html"
    if not paths.app_versions.is_dir() and development_static.is_file():
        return str(development_static.resolve())
    raise FileNotFoundError("Yanami Sub frontend out/index.html was not found")


def resolve_app_version(paths: AppPaths) -> str:
    candidates = (
        (paths.app_current, "current"),
        (paths.root / "launcher.json", "appVersion"),
        (paths.root / "desktop" / "frontend" / "package.json", "version"),
    )
    for path, key in candidates:
        if not path.is_file():
            continue
        try:
            value = json.loads(path.read_text(encoding="utf-8-sig")).get(key)
        except (OSError, ValueError, AttributeError):
            continue
        if isinstance(value, str) and value:
            return value
    return "development"


def _load_resources(paths: AppPaths, app_source: Path) -> ResourceManager:
    # From the app snapshot, not from this process's own `finesub_bootstrap`:
    # the launcher is frozen separately and installs whatever `app_source`
    # points at, so the manifest has to come from there.
    manifest_path = (
        app_source / "src" / "finesub_bootstrap" / "runtime-manifest.json"
    )
    body = json.loads(manifest_path.read_text(encoding="utf-8"))
    specs = []
    for resource in body.get("resources", []):
        if (
            resource.get("id") == "uv"
            and resource.get("version") == DESKTOP_UV_FROM_VERSION
        ):
            resource = {
                **resource,
                "version": DESKTOP_UV_VERSION,
                "asset": DESKTOP_UV_ASSET,
            }
        specs.append(ResourceSpec.model_validate(resource))
    return ResourceManager(paths, specs)


def create_backend_services(
    paths: AppPaths,
    *,
    development_python: Path | None = None,
) -> tuple[JobManager, BatchManager, DesktopResourceService, SettingsStore]:
    app_source = resolve_application_source(paths)
    # Before anything reads personal data, and never fatal: a failed migration
    # is logged and retried at the next start.
    apply_pending(paths)
    ensure_store(paths)
    # uv's roaming data path can cross the OneDrive Files On-Demand filter
    # even when the managed interpreter itself is local. Keep uv's private
    # state beside Yanami Sub's fixed runtime unless explicitly
    # overridden; this is Astral's workaround for Windows os error 448.
    os.environ.setdefault("UV_DATA_DIR", str(paths.runtime / "uv-data"))
    # Resolve concrete shell-free Agent commands before worker environments
    # are captured. This also refreshes a PATH that may predate CLI installs.
    configure_local_agents(paths.user_data)
    settings = SettingsStore(paths.user_data)
    bootstrap = _load_resources(paths, app_source)

    def active_uv() -> Path:
        executable = bootstrap.active_file("uv", "uv.exe")
        if executable is None:
            raise FileNotFoundError("uv must be installed before Python setup")
        return executable

    # Which CPython the managed runtime is built from. Left alone, upstream
    # probes for one itself and -- finding none -- has `uv` download and install
    # a private copy. That download is what fails on some Windows machines, at
    # the junction `uv` uses for patch-level upgrades (`os error 448`,
    # ERROR_UNTRUSTED_MOUNT_POINT). Building from an interpreter that is already
    # on the machine never touches a junction, so the desktop supplies its own
    # prober -- a `system_python_prober` seam that already exists upstream, and
    # therefore needs no change to the pinned `finesub_bootstrap`. See
    # `resources/python_interpreter.py` for what ours does differently.
    system_python_prober = python_interpreter.make_prober(
        preferred=python_interpreter.locate_preferred(
            development_python=development_python,
            user_data=paths.user_data,
        )
    )

    runtime = DesktopRuntimeEnvironment(
        paths=paths,
        app_source=app_source,
        runtime_lock=(
            app_source / "src" / "finesub_bootstrap" / "pylock.win-py312.toml"
        ),
        uv_executable=active_uv,
        development_python=development_python,
        system_python_prober=system_python_prober,
    )
    resources = DesktopResourceService(
        bootstrap=bootstrap,
        runtime=runtime,
        interpreter_prober=system_python_prober,
    )
    context = resources.worker_context(settings.build_worker_env())
    gpu_probe = gpus.GpuProbe()
    # Fire and forget: the interface asks for the result, it never waits for it.
    gpu_probe.start()
    jobs = JobManager(
        on_runtime_failure=resources.runtime_health.failure_note,
        python_executable=context.python_executable,
        working_directory=context.working_directory,
        worker_env=context.environment,
        available_gpus=gpu_probe.snapshot,
        history_path=paths.user_data / "tasks.json",
        # Outputs are big and rebuildable-ish; the history that indexes them is
        # small and irreplaceable. They live on opposite sides of that split.
        output_root=paths.tasks,
        output_root_resolver=lambda: load_app_paths(
            paths.root, data_root=paths.data_root
        ).tasks,
    )

    batches = BatchManager(
        on_runtime_failure=resources.runtime_health.failure_note,
        python_executable=context.python_executable,
        working_directory=context.working_directory,
        worker_env=context.environment,
        available_gpus=gpu_probe.snapshot,
        history_path=paths.user_data / "batches.json",
        output_root=paths.tasks / "batches",
    )

    def refresh_worker_context() -> None:
        updated = resources.worker_context(settings.build_worker_env())
        # One atomic swap: this runs on the installer's thread, and a spawn in
        # flight must not see a new interpreter with the old PYTHONPATH.
        worker_context = WorkerLaunchContext(
            python_executable=str(updated.python_executable),
            working_directory=str(updated.working_directory),
            environment=dict(updated.environment),
        )
        jobs.set_worker_context(worker_context)
        batches.set_worker_context(worker_context)

    resource_installs = ResourceInstallManager(
        resources,
        on_ready=refresh_worker_context,
        log_dir=install_log.log_directory(paths.user_data),
    )
    resources.install_manager = resource_installs
    resources.gpu_probe = gpu_probe
    return jobs, batches, resources, settings


def load_update_service(paths: AppPaths) -> GitHubUpdateService | None:
    config_path = paths.root / "launcher.json"
    keys_path = paths.root / "trusted-update-keys.json"
    if not config_path.is_file() or not keys_path.is_file():
        return None
    try:
        config = LauncherUpdateConfig.model_validate_json(
            config_path.read_text(encoding="utf-8")
        )
        key_document = json.loads(keys_path.read_text(encoding="utf-8"))
        keys = key_document.get("keys")
    except (OSError, ValueError, AttributeError):
        return None
    if not isinstance(keys, dict) or not keys:
        return None
    trusted = {
        str(key_id): str(value)
        for key_id, value in keys.items()
        if isinstance(key_id, str)
        and isinstance(value, str)
        and "replace-with" not in key_id
        and "replace-with" not in value
    }
    if not trusted:
        return None
    return GitHubUpdateService(
        paths=paths,
        config=config,
        trusted_keys=trusted,
    )


def _file_label(label: str) -> str:
    from desktop.backend.launcher.startup import startup_language

    language = startup_language()
    labels = {
        "Python 解释器": ("Python interpreter", "Python インタープリター"),
        "所有文件": ("All files", "すべてのファイル"),
        "媒体文件": ("Media files", "メディアファイル"),
        "字幕与文本": ("Subtitles and text", "字幕とテキスト"),
        "知识条目 Markdown": ("Knowledge entry Markdown", "ナレッジ項目 Markdown"),
        "FineSub 批次清单": ("FineSub batch list", "FineSub 一括処理リスト"),
        "字幕下载记录": ("Subtitle download history", "字幕のダウンロード履歴"),
        "文本文件": ("Text files", "テキストファイル"),
        "环境变量文件": ("Environment file", "環境変数ファイル"),
    }
    return label if language == "zh" else labels[label][int(language == "ja")]


def choose_python_interpreter(window: Any) -> str | None:
    import webview

    result = window.create_file_dialog(
        webview.FileDialog.OPEN,
        file_types=(_file_label("Python 解释器") + " (*.exe)", _file_label("所有文件") + " (*.*)"),
    )
    if not result:
        return None
    selected = result[0] if isinstance(result, (list, tuple)) else result
    return str(selected)


def choose_agent_file(window: Any) -> str | None:
    import webview

    result = window.create_file_dialog(
        webview.FileDialog.OPEN,
        file_types=("Agent CLI (*.exe;*.js)", _file_label("所有文件") + " (*.*)"),
    )
    if not result:
        return None
    selected = result[0] if isinstance(result, (list, tuple)) else result
    return str(selected)


def create_application(
    session: SessionLog | None = None,
    *,
    startup_prepared: bool = False,
    startup: StartupWindow | None = None,
) -> tuple[Any, DesktopBridge, bool]:
    import webview

    session = session or SessionLog.disabled()
    root = resolve_application_root()
    paths = resolve_application_paths(root)
    # RC6.13+: Only respect YANAMI_SUB_DEV_URL in non-frozen builds.
    # In frozen production builds (sys.frozen), ignore the environment variable
    # to prevent local privilege escalation in multi-user scenarios.
    frozen = getattr(sys, "frozen", False)
    development_url = None if frozen else os.environ.get("YANAMI_SUB_DEV_URL")
    development = bool(development_url)
    installer = AppInstaller(paths)
    startup_update_issue = ""
    if not development:
        # Frozen entrypoints already did this before importing the app core.
        # A second call would consume the next health attempt in the same run.
        if not startup_prepared:
            prepare_app_startup(paths.root, log=session.write)
        reports = take_update_error_reports(paths.root)
        for report in reports:
            session.write(f"external updater failure:\n{report}")
        active_version = resolve_app_version(paths)
        unapplied = latest_unapplied_full_update(paths.root, active_version)
        if unapplied:
            startup_update_issue = (
                f"上次请求更新到 {unapplied}，但当前仍为 {active_version}。"
                "请查看底部系统日志；确认原因后再重试更新。"
            )
            if reports:
                summary = next((line.strip() for line in reversed(reports[-1].splitlines()) if line.strip()), "")
                if summary:
                    startup_update_issue += f" 错误：{summary[:300]}"
            session.write(startup_update_issue)
    frontend_url = resolve_frontend_url(
        paths,
        development_url=development_url,
        installer=installer,
    )
    jobs, batches, resources, settings = create_backend_services(
        paths,
        development_python=Path(sys.executable) if development else None,
    )
    startup_agent_statuses = None
    if startup is not None:
        try:
            startup.check_cancelled()
            startup.update("正在检测本地 Agent，请稍后…")
            try:
                startup_agent_statuses = settings.probe_local_agents(
                    progress=startup.update, cancel=startup.cancelled,
                )
            except Exception as error:
                session.exception("startup Agent detection", error)
                startup_agent_statuses = []
            startup.check_cancelled()
            startup.update("检测已结束，正在打开主界面…")
        except StartupCancelled:
            resources.install_manager.shutdown()
            jobs.shutdown()
            batches.shutdown()
            raise
    updates = None if development else load_update_service(paths)
    bridge = DesktopBridge(
        jobs=jobs,
        batches=batches,
        resources=resources,
        resource_installs=resources.install_manager,
        settings=settings,
        updates=updates,
        update_installs=(
            UpdateInstallManager(updates, error_reporter=session.exception)
            if updates is not None
            else None
        ),
        error_reporter=session.exception,
        app_version=resolve_app_version(paths),
        startup_update_issue=startup_update_issue,
        startup_agent_statuses=startup_agent_statuses,
    )
    session.write(
        f"version={resolve_app_version(paths)} root={paths.root} "
        f"development={development}"
    )
    window = webview.create_window(PRODUCT_NAME, frontend_url, **{
        **window_options(), "hidden": startup is not None,
    })
    bridge.window = window
    bridge.relauncher = lambda: relaunch_application(window)
    tray = TrayController(window, app_icon_path(root))
    bridge.tray = tray
    expose_bridge(window, bridge)

    def confirm_health(*_args: object) -> None:
        if development or not paths.app_current.is_file():
            return
        pointer = installer.read_pointer()
        current = pointer.get("current")
        if pointer.get("pendingHealth") and isinstance(current, str):
            installer.confirm_health(current)
            session.write(f"app health confirmed: {current}")

    bridge.health_confirmation = confirm_health
    window.events.loaded += lambda *_args: tray.start()
    if startup is not None:
        def finish_startup(*_args: object) -> None:
            if startup.cancelled.is_set():
                window.destroy()
                return
            startup.finish()
            if startup.cancelled.is_set():
                window.destroy()
                return
            window.show()
            session.write("startup checks complete; main window shown")

        window.events.loaded += finish_startup

    def on_closed(*_args: Any) -> None:
        # The one exit that leaves a trace. Minimising to the tray does not
        # come through here, so a session log that ends without this line ended
        # some other way -- which is itself the answer to "why is it gone?".
        session.write("window closed; stopping background work")
        tray.stop()
        # Resource installs can own a managed-Python child too. Ask them to
        # pause and wait before the launcher disappears, or Windows leaves the
        # child downloading/model-loading with no interface able to stop it.
        resources.install_manager.shutdown()
        if bridge._packaged:
            for key in ("flowocr", "encode"):
                tool = bridge._tools.instances.get(key)
                if tool is not None:
                    tool.cancel()
        else:
            bridge.flowocr.cancel()
            bridge.studio.cancel()
            bridge.studio.creator.shutdown()
        # Quitting means quitting. The worker is its own process group, so
        # without this it outlived the window: still holding the GPU, still
        # writing into the tasks tree, still committing to the knowledge git,
        # with no interface left that could see or stop it -- Task Manager was
        # the only way out. Minimising to the tray does not come through here
        # (pywebview fires `closed` only on a real quit), which is exactly the
        # distinction the tray exists to draw.
        jobs.shutdown()
        batches.shutdown()

    window.events.closed += on_closed

    def select_file() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.OPEN,
            file_types=(
                _file_label("媒体文件") + " (*.wav;*.mp3;*.flac;*.m4a;*.ogg;*.mp4;*.mkv;*.mov;*.webm)",
                _file_label("所有文件") + " (*.*)",
            ),
        )
        return str(result[0]) if result else None

    bridge.file_selector = select_file

    def choose_cover() -> str | None:
        result = window.create_file_dialog(webview.FileDialog.OPEN, file_types=("PNG / JPEG (*.png;*.jpg;*.jpeg)",))
        return str(result[0]) if result else None

    bridge.studio_cover_selector = choose_cover

    def select_subtitle_file() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.OPEN,
            file_types=(_file_label("字幕与文本") + " (*.srt;*.txt;*.md;*.json;*.xml;*.ass;*.ssa;*.vtt;*.mogrt)", _file_label("所有文件") + " (*.*)"),
        )
        return str(result[0]) if result else None

    bridge.subtitle_file_selector = select_subtitle_file

    def select_subtitle_export(extension: str, stem: str) -> str | None:
        result = window.create_file_dialog(webview.FileDialog.SAVE,
            save_filename=f"{stem}.{extension}",
            file_types=(f"{extension.upper()} (*.{extension})",))
        return str(result[0] if isinstance(result, (list, tuple)) else result) if result else None

    bridge.subtitle_export_selector = select_subtitle_export

    def select_knowledge_document() -> str | None:
        result = window.create_file_dialog(webview.FileDialog.OPEN,
            file_types=(_file_label("知识条目 Markdown") + " (*.md;*.txt)",))
        return str(result[0]) if result else None

    def select_knowledge_export() -> str | None:
        result = window.create_file_dialog(webview.FileDialog.SAVE,
            save_filename="knowledge-entry.md", file_types=("Markdown (*.md)",))
        if not result:
            return None
        return str(result[0] if isinstance(result, (list, tuple)) else result)

    bridge.knowledge_file_selector = select_knowledge_document
    bridge.knowledge_export_selector = select_knowledge_export

    def select_batch_files() -> list[str]:
        result = window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=True,
            file_types=(
                _file_label("媒体文件") + " (*.wav;*.mp3;*.flac;*.m4a;*.ogg;*.mp4;*.mkv;*.mov;*.webm)",
                _file_label("所有文件") + " (*.*)",
            ),
        )
        return [str(path) for path in (result or ())]

    bridge.batch_file_selector = select_batch_files

    def select_batch_manifest() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.OPEN,
            file_types=(
                _file_label("FineSub 批次清单") + " (*.jsonl)",
                _file_label("字幕下载记录") + " (*.json)",
                _file_label("所有文件") + " (*.*)",
            ),
        )
        return str(result[0]) if result else None

    bridge.batch_manifest_selector = select_batch_manifest

    def select_batch_manifest_export() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename="finesub-batch.jsonl",
            file_types=(
                _file_label("FineSub 批次清单") + " (*.jsonl)",
                _file_label("所有文件") + " (*.*)",
            ),
        )
        if not result:
            return None
        selected = result[0] if isinstance(result, (list, tuple)) else result
        return str(selected)

    bridge.batch_manifest_export_selector = select_batch_manifest_export

    def select_task_log_export() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename="yanami-task-log.txt",
            file_types=(_file_label("文本文件") + " (*.txt)", _file_label("所有文件") + " (*.*)"),
        )
        if not result:
            return None
        selected = result[0] if isinstance(result, (list, tuple)) else result
        return str(selected)

    bridge.task_log_export_selector = select_task_log_export

    def select_directory() -> str | None:
        result = window.create_file_dialog(webview.FileDialog.FOLDER)
        if not result:
            return None
        selected = result[0] if isinstance(result, (list, tuple)) else result
        return str(selected)

    bridge.directory_selector = select_directory

    def select_key_export() -> str | None:
        result = window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename="finesub-api-keys.env",
            file_types=(
                _file_label("环境变量文件") + " (*.env)",
                _file_label("文本文件") + " (*.txt)",
                _file_label("所有文件") + " (*.*)",
            ),
        )
        if not result:
            return None
        selected = result[0] if isinstance(result, (list, tuple)) else result
        return str(selected)

    bridge.key_export_selector = select_key_export

    bridge.python_selector = lambda: choose_python_interpreter(window)
    bridge.agent_file_selector = lambda: choose_agent_file(window)
    return window, bridge, development


def _run_application(instance: InstanceGuard, *, startup_prepared: bool = False, session: SessionLog | None = None, startup: StartupWindow | None = None) -> int:
    import webview

    # Opened first: a start-up that dies in `create_application` is precisely
    # the one with nothing else to show for itself. Resolving where to write is
    # itself something that can fail, and losing the log must not be what loses
    # the app -- so that part gets its own guard and degrades to no log at all.
    if session is None:
        try:
            session = SessionLog.open(
                resolve_application_paths(resolve_application_root()).user_data
            )
        except Exception as error:  # pragma: no cover - depends on a broken install
            print(f"Warning: cannot open the session log: {error}", file=sys.stderr)
            session = SessionLog.disabled()
    session.write("starting")
    if startup is None:
        startup = StartupWindow(session.write)
        startup.start()
        instance.bind_window(startup)
    phase = "startup"
    try:
        install_frozen_pywebview_win32()
        startup.update("正在准备运行环境，请稍后…")
        window, _, development = create_application(session, startup_prepared=startup_prepared, startup=startup)
        instance.bind_window(window)
        phase = "run"
        webview.start(
            prepare_window,
            window,
            gui="edgechromium",
            debug=development,
            icon=str(app_icon_path(resolve_application_root())),
        )
    except StartupCancelled:
        session.finish("startup cancelled")
        return 0
    except BaseException as error:
        # BaseException, not Exception: a Windows shutdown arrives as
        # KeyboardInterrupt, and "the machine went down" is exactly the kind of
        # ending this file exists to record.
        session.exception(phase, error)
        session.finish("exited with an error")
        raise
    finally:
        startup.close()
    session.finish("exited normally")
    return 0


def main(*, startup_prepared: bool = False, instance: InstanceGuard | None = None, session: SessionLog | None = None, startup: StartupWindow | None = None) -> int:
    owned_here = instance is None
    if instance is None:
        instance = acquire_instance()
    if instance is None:
        return 0
    try:
        return _run_application(instance, startup_prepared=startup_prepared, session=session, startup=startup)
    finally:
        if owned_here:
            instance.close()


if __name__ == "__main__":
    raise SystemExit(main())
