from __future__ import annotations

from collections.abc import Callable
import hashlib
import logging
import os
from pathlib import Path
import sys
import subprocess
import threading
import uuid
import webbrowser
from typing import Any, Literal

from finesub_bootstrap import download_routes
from finesub_bootstrap.http_client import NetworkConnectionError
from pydantic import BaseModel, ConfigDict, ValidationError

from desktop.backend.batches.manager import BatchAlreadyRunning, BatchNotFound
from desktop.backend.common.models import (
    BatchRequest,
    BatchItemRequest,
    BridgeError,
    KnowledgeCommandRequest,
    KnowledgeStructureRequest,
    KnowledgeShareCommandRequest,
    RefinedKnowledgeUpdateRequest,
    BilingualKnowledgeRequest,
    LocalAgentStatus,
    RoutingUpdate,
    SharedSettings,
    TaskRequest,
)
from desktop.backend.knowledge import KnowledgeOperationError, KnowledgeService
from desktop.backend.jobs.launch import WorkerLaunchContext
from desktop.backend.jobs.manager import JobAlreadyRunning, JobNotFound
from desktop.backend.resources import python_interpreter
from desktop.backend.settings.preferences import PreferencesStore
from desktop.backend.settings.local_agents import (
    LOCAL_AGENT_TIERS, configure_local_agents, validated_agent_path,
)
from desktop.backend.settings.store import SettingsStore
from desktop.backend.launcher import feedback, feedback_issue
from finesub_bootstrap import secrets


LOGGER = logging.getLogger(__name__)


class ApiKeyPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    gemini: str | None = None
    gemini_free: str | None = None
    gemini_paid: str | None = None
    exa: str | None = None
    tavily: str | None = None


class PreferencesPatch(BaseModel):
    """A partial update: only the sections present are touched.

    Inside a section, a null value resets that one setting rather than writing
    a default -- absent stays absent, which is what keeps the store sparse.
    """

    model_config = ConfigDict(extra="forbid")

    ui: dict[str, Any] | None = None
    task_defaults: dict[str, Any] | None = None


def _json_safe(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def _success(value: Any = None) -> dict[str, Any]:
    return {"ok": True, "data": _json_safe(value)}


def _failure(error: BridgeError) -> dict[str, Any]:
    payload = error.model_dump(mode="json")
    if error.resource_ids is None:
        payload.pop("resource_ids", None)
    return {"ok": False, "error": payload}


RESOURCE_LABELS = {
    "uv": "Python 运行环境",
    "ffmpeg": "FFmpeg",
    "git": "git（知识库更新需要）",
    "yt-dlp": "yt-dlp（链接下载需要）",
    "tokcount": "tokcount",
    "models": "AI 模型权重",
}

# Frontend callers may only open these audited provider pages. Keeping this an
# exact allowlist means a compromised or stale web view cannot turn the native
# bridge into an arbitrary URL launcher.
API_KEY_HELP_URLS = frozenset(
    {
        "https://aistudio.google.com/app/apikey",
        "https://dashboard.exa.ai/api-keys",
        "https://app.tavily.com/home",
    }
)

DOWNLOAD_ROUTE_PREFERENCE = "downloadRegion"
DOWNLOAD_ROUTE_MODES = frozenset({"auto", "cn", "global"})


def _missing_resource_error(missing: list[str] | BridgeError, verb: str) -> BridgeError:
    if isinstance(missing, BridgeError):
        return missing
    names = "、".join(RESOURCE_LABELS.get(item, item) for item in missing)
    return BridgeError(
        code="runtime_required",
        message=f"请先安装 {names}，再{verb}字幕任务。",
        action="open_resources",
        resource_ids=[item for item in missing if item in RESOURCE_LABELS] or None,
    )


class DesktopBridge:
    def __init__(
        self,
        *,
        jobs: Any,
        resources: Any,
        resource_installs: Any | None = None,
        settings: SettingsStore,
        batches: Any | None = None,
        preferences: PreferencesStore | None = None,
        updates: Any | None = None,
        update_installs: Any | None = None,
        file_selector: Callable[[], str | None] | None = None,
        batch_file_selector: Callable[[], list[str]] | None = None,
        batch_manifest_selector: Callable[[], str | None] | None = None,
        batch_manifest_export_selector: Callable[[], str | None] | None = None,
        task_log_export_selector: Callable[[], str | None] | None = None,
        directory_selector: Callable[[], str | None] | None = None,
        key_export_selector: Callable[[], str | None] | None = None,
        python_selector: Callable[[], str | None] | None = None,
        agent_file_selector: Callable[[], str | None] | None = None,
        knowledge: Any | None = None,
        output_opener: Callable[[Path], None] | None = None,
        url_opener: Callable[[str], Any] | None = None,
        window: Any | None = None,
        tray: Any | None = None,
        relauncher: Callable[[], Any] | None = None,
        error_reporter: Callable[[str, BaseException], None] | None = None,
        health_confirmation: Callable[[], None] | None = None,
        app_version: str = "development",
        startup_update_issue: str = "",
        startup_agent_statuses: list | None = None,
    ) -> None:
        self.jobs = jobs
        self._agent_install_lock = threading.Lock()
        from desktop.backend.launcher.tool_store import ToolStore
        self._tools = ToolStore(settings.user_data, resources, self._media_tool)
        self._packaged = bool(getattr(sys, "frozen", False))
        if not self._packaged:
            from desktop.backend.worker.flowocr_tool import FlowOcrTool
            from desktop.backend.launcher.video_studio import VideoStudio
            from desktop.backend.common.channels import CaptionSubscriptions
            self.flowocr = FlowOcrTool(resources)
            self.studio = VideoStudio(resources)
            self._subscriptions = CaptionSubscriptions(settings.user_data, self._media_tool)
        self.studio_cover_selector: Callable[[], str | None] | None = None
        self.batches = batches
        self.resources = resources
        self.resource_installs = resource_installs
        self.settings = settings
        self.preferences = preferences or PreferencesStore(settings.user_data)
        self.updates = updates
        self.update_installs = update_installs
        self.file_selector = file_selector
        self._caption_session = ""
        self.subtitle_file_selector: Callable[[], str | None] | None = None
        self.subtitle_export_selector: Callable[[str, str], str | None] | None = None
        self.knowledge_file_selector: Callable[[], str | None] | None = None
        self.knowledge_export_selector: Callable[[], str | None] | None = None
        self.batch_file_selector = batch_file_selector
        self.batch_manifest_selector = batch_manifest_selector
        self.batch_manifest_export_selector = batch_manifest_export_selector
        self.task_log_export_selector = task_log_export_selector
        self._last_exported_task_log: Path | None = None
        self.directory_selector = directory_selector
        self.key_export_selector = key_export_selector
        self.python_selector = python_selector
        self.agent_file_selector = agent_file_selector
        self.knowledge = knowledge or KnowledgeService(
            settings.user_data / "knowledge",
            lambda: self.jobs.worker_context,
        )
        self.output_opener = output_opener or self._open_in_explorer
        self.url_opener = url_opener or webbrowser.open
        self.window = window
        self.tray = tray
        self.relauncher = relauncher
        self.error_reporter = error_reporter
        self.health_confirmation = health_confirmation
        self.app_version = app_version
        self.startup_update_issue = startup_update_issue
        self.startup_agent_statuses = startup_agent_statuses
        self._diagnostic_path: Path | None = None
        self._feedback_review: dict | None = None
        self._feedback_lock = threading.Lock()
        saved_route = self._stored_download_route()
        if saved_route is not None:
            self._apply_download_route(saved_route)

    def tool_components(self, key: str = "") -> dict[str, Any]:
        return self._guard(lambda: self._tools.install(key) if key else self._tools.status())

    def _tool(self, key):
        if self._packaged:
            return self._tools.get(key)
        return getattr(self, {"encode": "studio", "captions": "_subscriptions", "flowocr": "flowocr"}[key])

    def _encoding(self):
        studio = self._tools.instances.get("encode") if self._packaged else self.studio
        return studio is not None and studio.snapshot()["status"] == "running"

    def get_bootstrap_state(self) -> dict[str, Any]:
        return self._guard(
            lambda: {
                "app_version": self.app_version,
                "system_logs_path": (
                    str(self.resource_installs.log_dir)
                    if self.resource_installs is not None
                    and self.resource_installs.log_dir is not None
                    else ""
                ),
                "startup_update_issue": self.startup_update_issue,
                "startup_agent_statuses": self.startup_agent_statuses,
                "resources": self.resources.check_all(),
                "resource_installs": (
                    self.resource_installs.list()
                    if self.resource_installs is not None
                    else []
                ),
                "capabilities": self.settings.get_capabilities(),
                "settings": self.settings.public_settings(),
                "routing": self.settings.routing_settings(),
                "preferences": self.preferences.load(),
                "shared_settings": self.settings.shared_settings(),
                "config_path": str(self.settings.config_path),
                "storage": self._storage_state(),
                "gpus": self._gpu_snapshot(),
                "task": self.jobs.snapshot(),
                "tasks": self.jobs.history(),
            }
        )

    def confirm_app_health(self) -> dict[str, Any]:
        """Acknowledge only after the JS app rendered and crossed the bridge."""
        def confirm() -> None:
            if self.health_confirmation is None:
                return
            try:
                self.health_confirmation()
            except Exception as error:
                # A ValueError from manifest validation otherwise takes the
                # generic invalid-request path and never enters the session log.
                self._record_exception("confirm_app_health", error)
                raise

        return self._guard(confirm)

    def _gpu_snapshot(self) -> dict[str, Any]:
        probe = getattr(self.resources, "gpu_probe", None)
        if probe is None:
            return {"state": "unavailable", "devices": []}
        # Whatever the background probe has right now. Never waits: the state
        # is "scanning" until it answers, and the interface polls anyway.
        return probe.snapshot().to_dict()

    def _storage_state(self) -> dict[str, Any]:
        read = getattr(self.resources, "storage_state", None)
        if callable(read):
            return dict(read())
        return {
            "big_data": "",
            "default_big_data": "",
            "runtime": "",
            "models": "",
            "cache": "",
            "tasks": "",
            "agent_capsules": "",
            "relocated": False,
        }

    def rescan_gpus(self) -> dict[str, Any]:
        """Look for GPUs again -- for after a card or driver change."""

        def rescan() -> dict[str, Any]:
            probe = getattr(self.resources, "gpu_probe", None)
            if probe is None:
                raise ValueError("当前构建不支持显卡检测。")
            probe.start()
            return probe.snapshot().to_dict()

        return self._guard(rescan)

    def get_diagnostics(self) -> dict[str, Any]:
        """Run the explicit runtime probe and return one structured report."""

        def diagnose() -> dict[str, Any]:
            report = dict(self.resources.diagnostics())
            report.update(
                {
                    "app_version": self.app_version,
                    "capabilities": self.settings.get_capabilities(),
                    "gpu": self._gpu_snapshot(),
                    "active_task": self.jobs.snapshot(),
                    "active_batch": (
                        self.batches.snapshot() if self.batches is not None else None
                    ),
                }
            )
            return report

        return self._guard(diagnose)

    def select_input_file(self) -> dict[str, Any]:
        if self.file_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开文件选择器。",
                )
            )
        return self._guard(lambda: {"path": self.file_selector()})

    def side_frame(self, recording: str, seconds: float) -> dict[str, Any]:
        from desktop.backend.jobs.tool_worker import invoke_worker
        return self._guard(lambda: invoke_worker(self.jobs.worker_context, "desktop.backend.worker.visual_sync",
                                                {"frame": recording, "seconds": seconds}, timeout=35))

    def prepare_side_track(self, payload: dict) -> dict[str, Any]:
        from desktop.backend.common.side_import import prepare
        def run():
            options = dict(payload)
            alignment = None
            if options.get("original"):
                from desktop.backend.jobs.tool_worker import invoke_worker
                video = {key: options.pop(key) for key in ("original", "recording", "region")}
                alignment = invoke_worker(self.jobs.worker_context, "desktop.backend.worker.visual_sync",
                                          video, timeout=9000)
            return prepare(self._task_logs_root() / ".side-tracks", options, alignment)
        return self._guard(run)

    def task_preflight(self, rows: list[dict]) -> dict[str, Any]:
        def estimate():
            if not isinstance(rows, list) or not rows:
                raise ValueError("请选择输入文件 / Select a source")
            return self.resources.task_preflight([BatchItemRequest.model_validate(row) for row in rows])
        return self._guard(estimate)

    def _check_space(self, items):
        from desktop.backend.common.preflight import enforce
        check = getattr(self.resources, "task_preflight", None)
        if callable(check):
            try:
                enforce(check(items)["disks"])
            except (ValueError, OSError) as error:
                return BridgeError(code="disk_space", message=str(error))
        return None

    def select_subtitle_file(self) -> dict[str, Any]:
        if self.subtitle_file_selector is None:
            return _failure(BridgeError(code="unavailable", message="字幕选择窗口不可用"))
        return self._guard(lambda: {"path": self.subtitle_file_selector()})

    def channel_videos(self, account: str, offset: int = 0) -> dict[str, Any]:
        return self._guard(lambda: self._media_tool({"action": "channel", "account": account, "offset": offset}))

    def caption_subscriptions(self, action: str, payload: dict) -> dict[str, Any]:
        def execute():
            if action == "useSession":
                if not self.subtitle_file_selector:
                    raise ValueError("File picker unavailable")
                selected = self.subtitle_file_selector()
                if selected:
                    from desktop.backend.common.channel_rules import youtube_session
                    self._caption_session = youtube_session(Path(selected))
                action_name = "list"
            elif action == "clearSession":
                self._caption_session = ""
                action_name = "list"
            else:
                action_name = action
            folder = None
            if action in ("batch", "download", "export"):
                folder = self.directory_selector() if self.directory_selector else None
                if not folder:
                    return {**self._tool("captions").run("list"), **({"session": True} if getattr(self, "_caption_session", "") else {})}
            if action == "import":
                selected = self.batch_manifest_selector() if self.batch_manifest_selector else None
                if not selected:
                    return {**self._tool("captions").run("list"), **({"session": True} if getattr(self, "_caption_session", "") else {})}
                folder = selected
            result = self._tool("captions").run(action_name, payload, folder, start=True)
            if getattr(self, "_caption_session", ""):
                result["session"] = True
            return result
        return self._guard(execute)

    def inspect_link_media(self, url: str, captions: bool = False) -> dict[str, Any]:
        return self._guard(lambda: self._media_tool({"action": "inspect", "url": url, "captions": captions}))

    def save_link_subtitle(
        self, url: str, language: str, automatic: bool, extension: str, title: str | None = None,
    ) -> dict[str, Any]:
        def save():
            from desktop.backend.common.link_names import link_subtitle_stem
            from desktop.backend.worker.media_tools import validate_url

            validate_url(url, youtube=True)
            if (extension not in {"srt", "vtt", "txt"} or not isinstance(language, str)
                    or not 0 < len(language) <= 80 or not isinstance(automatic, bool)):
                raise ValueError("无效的字幕选项 / Invalid subtitle choice")
            if self.subtitle_export_selector is None:
                raise ValueError("无法打开保存窗口 / Save dialog is unavailable")
            destination = self.subtitle_export_selector(extension, link_subtitle_stem(title))
            if not destination:
                return {"path": None}
            return self._media_tool({"action": "save", "url": url, "language": language,
                                     "automatic": automatic, "extension": extension, "destination": destination})

        return self._guard(save)

    def _media_tool(self, payload: dict) -> dict:
        if self._packaged and (payload.get("action") != "inspect" or payload.get("captions")):
            self._tool("captions")
        from desktop.backend.jobs.tool_worker import invoke_worker

        if getattr(self, "_caption_session", "") and (payload.get("action") in {"scan", "save"}
                or (payload.get("action") == "inspect" and payload.get("captions"))):
            payload = {**payload, "session": self._caption_session}
        try:
            return invoke_worker(self.jobs.worker_context, "desktop.backend.worker.media_tools", payload, timeout=75)
        except subprocess.TimeoutExpired as error:
            raise ValueError("读取视频或字幕超时，请稍后重试 / Media request timed out") from error

    def core_tool(self, action: str, item: str = "") -> dict[str, Any]:
        def run():
            from desktop.backend.jobs.tool_worker import invoke_worker

            if action not in {"glossaries", "fetch_glossary"} or not isinstance(item, str) or len(item) > 256:
                raise ValueError("无效的核心工具请求 / Invalid core tool request")
            return invoke_worker(self.jobs.worker_context, "desktop.backend.worker.core_tools",
                                 {"action": action, "game": item}, timeout=120)

        return self._guard(run)

    def video_studio(self, action: str, data: dict[str, Any]) -> dict[str, Any]:
        def handle():
            if self._packaged and action not in {"inspect", "source_stamps", "match", "capabilities", "folder",
                                                 "open", "cancel", "status", "encode", "preview"}:
                raise ValueError("Unavailable in this release")
            studio = self._tool("encode")
            module = sys.modules[type(studio).__module__]
            VIDEO, find_sources, local = module.VIDEO, module.find_sources, module.local
            if action == "bili_install":
                from desktop.backend.launcher.biliup import executable
                try:
                    executable()
                    return {"ready": True}
                except ValueError:
                    directory = self.directory_selector() if self.directory_selector else None
                    return studio.creator.request(action, {"directory":directory})
            if action in ("bili_status", "bili_login", "bili_logout", "bili_upload", "bili_publish", "bili_cancel",
                          "bili_edit", "bili_stop", "bili_restart", "bili_bind", "bili_pause", "bili_stage", "bili_history", "bili_restore", "bili_audit", "bili_forget"):
                return studio.creator.request(action, data)
            if action.startswith("pr_"):
                from desktop.backend.launcher import premiere, premiere_mcp
                try:
                    if action == "pr_preview":
                        from desktop.backend.launcher.pr_styles import preview
                        return preview(studio, data)
                    if action in ("pr_progress", "pr_cancel"):
                        state = studio.pr_state
                        if not state.get("id") or state["id"] != data.get("id"):
                            return {}
                        if action == "pr_cancel":
                            state["cancel"] = True
                        return dict(state)
                    if action == "pr_plan":
                        return premiere.plan(studio, data)[0]
                    if action == "pr_video":
                        return premiere.media_info(studio, data["video"])
                    if action not in {"pr_sequence", "pr_send"} or not studio.premiere_lock.acquire(False):
                        return {"error":"busy"}
                    try:
                        with premiere_mcp.connect() as call:
                            if action == "pr_sequence":
                                return premiere_mcp.sequence(call)
                            record = studio.premiere_exports.get(data.get("id"))
                            if not record or data.get("confirmed") is not True:
                                return {"error":"invalid"}
                            folder, fingerprint = record
                            if premiere.snapshot(folder) != fingerprint:
                                return {"error":"changed"}
                            studio.pr_state = {"id": data["id"]}
                            result = premiere_mcp.transfer(call, folder, data, studio.pr_state)
                            return result if isinstance(result, dict) else {"sent": result}
                    finally:
                        studio.premiere_lock.release()
                except (ValueError, OSError, KeyError, TypeError, IndexError, ZeroDivisionError, subprocess.SubprocessError) as exc:
                    return {"error":str(exc) if isinstance(exc,ValueError) else "invalid"}
            if action == "publishing_access":
                return studio.publishing_access()
            if action == "load_draft":
                from desktop.backend.launcher.video_studio import read_draft

                path = self.subtitle_file_selector() if self.subtitle_file_selector else None
                return {"draft": read_draft(path)} if path else {}
            if action in ("review", "play_package"):
                identifier = data.get("id")
                review = studio.review(
                    identifier, confirm=action == "review" and data.get("confirm") is True
                )
                if action == "play_package" and os.name == "nt":
                    os.startfile(str(studio.outputs[identifier] / review["video"]))
                return review
            if action == "inspect":
                return studio.inspect(local(data["video"], VIDEO))
            if action == "source_stamps":
                def stamp(raw):
                    try:
                        info = local(raw, VIDEO).stat()
                        return f"{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}"
                    except (OSError, ValueError):
                        return ""
                return {"stamps": [stamp(raw) for raw in data["inputs"]]}
            if action == "match":
                return find_sources(data.get("video"), data.get("subtitle"))
            if action == "capabilities":
                return studio.capabilities()
            if action == "folder":
                return {"path": self.directory_selector() if self.directory_selector else None}
            if action == "cover":
                return {"path": self.studio_cover_selector() if self.studio_cover_selector else None}
            if action == "creator":
                if self.url_opener("https://member.bilibili.com/platform/upload/video/frame") is False:
                    raise ValueError("browser")
                return {}
            if action == "open":
                output = studio.outputs.get(data.get("id"))
                if not output or not output.exists() or output.is_symlink():
                    raise ValueError("file")
                if data.get("play") and os.name == "nt" and output.is_file():
                    os.startfile(str(output))
                else:
                    self.output_opener(output)
                return {}
            if action == "cancel":
                studio.cancel(data.get("id") or "missing")
                return studio.snapshot()
            if action == "status":
                return studio.snapshot()
            if action in ("encode", "preview", "package", "prepare", "premiere"):
                if (getattr(self.jobs.snapshot(), "state", "") == "running"
                        or (self.batches and self.batches.is_running() and not (
                            action == "prepare" and data.get("encoder") == "libx264" and data.get("burn") is True
                        ))):
                    raise ValueError("busy")
                return studio.start(action, data)
            raise ValueError("invalid")

        return self._guard(handle)

    def flowocr_status(self, backend: str = "cpu", discover: bool = False) -> dict[str, Any]:
        return self._guard(lambda: self._tool("flowocr").status(backend, discover=discover is True))

    def select_flowocr_environment(self, backend: str) -> dict[str, Any]:
        def choose():
            if self.directory_selector is None:
                raise ValueError("无法打开目录选择器 / Folder picker unavailable")
            directory = self.directory_selector()
            return self._tool("flowocr").use_environment(backend, directory) if directory else None

        return self._guard(choose)

    def install_flowocr(self, backend: str, confirmed: bool = False) -> dict[str, Any]:
        if confirmed is not True:
            return _failure(BridgeError(code="invalid_request", message="请先确认安装独立环境 / Confirm installation first."))
        return self._guard(lambda: self._tool("flowocr").install(backend))

    def run_flowocr(self, backend: str, action: str, subcommand: str, values: dict, trusted: bool = False) -> dict[str, Any]:
        return self._guard(lambda: self._tool("flowocr").run(backend, action, subcommand, values, trusted))

    def cancel_flowocr(self) -> dict[str, Any]:
        return self._guard(lambda: self._tool("flowocr").cancel())

    def open_flowocr_result(self, identifier: str, relative: str = "") -> dict[str, Any]:
        def open_result():
            output = self._tool("flowocr").output(identifier, relative)
            if output.is_file() and output.suffix.lower() in {".srt", ".ass", ".mp4"} and os.name == "nt":
                os.startfile(str(output))
            else:
                self.output_opener(output)
            return {"path": str(output)}

        return self._guard(open_result)

    def select_batch_files(self) -> dict[str, Any]:
        if self.batch_file_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开多文件选择器。",
                )
            )
        return self._guard(lambda: {"paths": self.batch_file_selector()})

    def import_batch_manifest(self) -> dict[str, Any]:
        if self.batches is None or self.batch_manifest_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开批次清单。",
                )
            )

        def import_manifest() -> dict[str, Any]:
            selected = self.batch_manifest_selector()
            if not selected:
                return {
                    "cancelled": True,
                    "path": None,
                    "request": None,
                    "ignored_fields": [],
                }
            request, ignored = self.batches.import_manifest(Path(selected))
            pending = []
            for index, item in enumerate(request.items):
                if item.asr_fallback or item.accept_flawed:
                    pending.append(dict(index=index, asr_fallback=item.asr_fallback, accept_flawed=item.accept_flawed))
                    item.asr_fallback = None
                    item.accept_flawed = False
            return {
                "cancelled": False,
                "path": str(Path(selected).expanduser().resolve()),
                "request": request,
                "ignored_fields": ignored,
                "review_options": pending,
            }

        return self._guard(import_manifest)

    def export_batch_manifest(self, payload: dict[str, Any]) -> dict[str, Any]:
        if self.batches is None or self.batch_manifest_export_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法导出批次清单。",
                )
            )
        try:
            request = BatchRequest.model_validate(payload)
        except ValidationError as error:
            return _failure(
                BridgeError(
                    code="invalid_request",
                    message="批次清单参数无效。",
                    action=str(error.errors(include_url=False)),
                )
            )

        def export_manifest() -> dict[str, Any]:
            selected = self.batch_manifest_export_selector()
            if not selected:
                return {"cancelled": True, "path": None, "count": 0}
            return {
                "cancelled": False,
                **self.batches.export_manifest(Path(selected), request),
            }

        return self._guard(export_manifest)

    def export_task_log(self, task_id: str) -> dict[str, Any]:
        if self.task_log_export_selector is None:
            return _failure(BridgeError(code="dialog_unavailable", message="当前窗口无法导出日志。"))

        def export_log() -> dict[str, Any]:
            selected = self.task_log_export_selector()
            if not selected:
                return {"cancelled": True, "path": None}
            target = self.jobs.export_task_log(task_id, Path(selected))
            self._last_exported_task_log = target
            return {"cancelled": False, "path": str(target)}

        return self._guard(export_log)

    def open_task_log_export_location(self) -> dict[str, Any]:
        def open_location() -> dict[str, str]:
            if self._last_exported_task_log is None:
                raise ValueError("请先导出日志。")
            folder = self._last_exported_task_log.parent
            self.output_opener(folder)
            return {"path": str(folder)}

        return self._guard(open_location)

    def start_task(self, payload: dict[str, Any]) -> dict[str, Any]:
        if self._encoding():
            return _failure(BridgeError(code="invalid_request", message="请先等待视频导出结束。"))
        try:
            request = TaskRequest.model_validate(payload)
        except ValidationError as error:
            return _failure(
                BridgeError(
                    code="invalid_request",
                    message="任务参数无效。",
                    action=str(error.errors(include_url=False)),
                )
            )
        capability_error = self.settings.validate_request(request)
        if capability_error is not None:
            return _failure(capability_error)
        if self.batches is not None and self.batches.is_running():
            return _failure(
                BridgeError(
                    code="batch_already_running",
                    message="已有批处理正在运行。",
                    action="show_batch",
                )
            )
        missing = self._missing_resources(request)
        if missing:
            return _failure(_missing_resource_error(missing, "开始"))
        try:
            return _success(self.jobs.start(request))
        except JobAlreadyRunning:
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="已有字幕任务正在运行。",
                    action="show_current_task",
                )
            )
        except Exception:
            return self._internal_error("start_task")

    def start_batch(self, payload: dict[str, Any]) -> dict[str, Any]:
        if self._encoding():
            return _failure(BridgeError(code="invalid_request", message="请先等待视频导出结束。"))
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )
        try:
            request = BatchRequest.model_validate(payload)
        except ValidationError as error:
            mixed = next((entry["msg"] for entry in error.errors(include_input=False)
                          if entry["type"] == "mixed_batch_media"), "")
            return _failure(
                BridgeError(
                    code="invalid_request",
                    message=mixed or "批处理参数无效。",
                )
            )
        active = self.jobs.snapshot()
        if active is not None and active.state == "running":
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="已有字幕任务正在运行。",
                    action="show_current_task",
                )
            )
        for item in request.items:
            capability_error = self.settings.validate_request(item)
            if capability_error is not None:
                return _failure(capability_error)
        missing = self._missing_batch_resources(request)
        if missing:
            return _failure(_missing_resource_error(missing, "开始"))
        try:
            return _success(self.batches.start(request))
        except ValueError as error:
            return _failure(BridgeError(code="invalid_request", message=str(error)))
        except BatchAlreadyRunning:
            return _failure(
                BridgeError(
                    code="batch_already_running",
                    message="已有批处理正在运行。",
                    action="show_batch",
                )
            )
        except Exception:
            return self._internal_error("start_batch")

    def append_batch(self, batch_id: str, sources: list[str]) -> dict[str, Any]:
        if self.batches is None:
            return _failure(BridgeError(code="batch_unavailable", message="当前构建不支持批处理。"))
        try:
            from desktop.backend.batches.item_settings import new_item_values

            if not isinstance(sources, list) or not all(isinstance(value, str) for value in sources):
                raise ValueError("输入必须为路径或 URL 列表 / Expected paths or URLs")
            saved = self.batches.request_for(batch_id)
            candidate = BatchRequest.model_validate({**saved.model_dump(), "items": [
                {**saved.items[-1].model_dump(), **new_item_values(value)} for value in sources]})
            missing = self._missing_batch_resources(candidate)
            if isinstance(missing, BridgeError):
                return _failure(missing)
            if missing:
                return _failure(_missing_resource_error(missing, "追加"))
            return _success(self.batches.append(batch_id, sources))
        except (ValueError, BatchNotFound, OSError) as error:
            return _failure(BridgeError(code="batch_append_failed", message=str(error)))
        except Exception:
            return self._internal_error("append_batch")

    def cancel_batch(self, batch_id: str) -> dict[str, Any]:
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )
        try:
            return _success(self.batches.cancel(batch_id))
        except BatchNotFound:
            return _failure(
                BridgeError(code="batch_not_found", message="没有找到该批次。")
            )
        except Exception:
            return self._internal_error("cancel_batch")

    def resume_batch(self, batch_id: str) -> dict[str, Any]:
        if self._encoding():
            return _failure(BridgeError(code="invalid_request", message="请先等待视频导出结束。"))
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )
        active = self.jobs.snapshot()
        if active is not None and active.state == "running":
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="已有字幕任务正在运行。",
                    action="show_current_task",
                )
            )
        try:
            request = getattr(self.batches, "pending_request", self.batches.request_for)(batch_id)
            request.validate_shared_media()
            for item in request.items:
                capability_error = self.settings.validate_request(item)
                if capability_error is not None:
                    return _failure(capability_error)
            missing = self._missing_batch_resources(request)
            if missing:
                return _failure(_missing_resource_error(missing, "继续"))
            return _success(self.batches.resume(batch_id))
        except BatchNotFound:
            return _failure(
                BridgeError(code="batch_not_found", message="没有找到该批次。")
            )
        except BatchAlreadyRunning:
            return _failure(
                BridgeError(
                    code="batch_already_running",
                    message="已有批处理正在运行。",
                    action="show_batch",
                )
            )
        except ValueError as error:
            return _failure(BridgeError(code="batch_not_resumable", message=str(error)))
        except Exception:
            return self._internal_error("resume_batch")

    def prepare_batch_translation(self, batch_id: str, index: int) -> dict[str, Any]:
        if self.batches is None:
            return _failure(BridgeError(code="batch_unavailable", message="当前构建不支持批处理。"))
        active = self.jobs.snapshot()
        if active is not None and active.state == "running":
            return _failure(BridgeError(code="task_already_running", message="请先结束正在运行的字幕任务。"))
        try:
            return _success(self.batches.translation_request(batch_id, index))
        except (BatchNotFound, BatchAlreadyRunning, OSError, ValueError) as error:
            return _failure(BridgeError(code="batch_item_not_reusable", message=str(error)))

    def get_batch_snapshot(self) -> dict[str, Any]:
        return self._guard(
            self.batches.snapshot if self.batches is not None else lambda: None
        )

    def get_batch_completion(self, after_run: int = 0) -> dict[str, Any]:
        def read():
            if type(after_run) is not int or after_run < 0:
                raise ValueError("Invalid batch completion cursor")
            return self.batches.completion(after_run) if self.batches is not None else None
        return self._guard(read)

    def list_batches(self) -> dict[str, Any]:
        return self._guard(
            self.batches.history if self.batches is not None else lambda: []
        )

    def cancel_task(self, task_id: str) -> dict[str, Any]:
        try:
            return _success(self.jobs.cancel(task_id))
        except JobNotFound:
            return _failure(
                BridgeError(code="task_not_found", message="没有找到该任务。")
            )
        except Exception:
            return self._internal_error("cancel_task")

    def retry_task(self, task_id: str) -> dict[str, Any]:
        if self._encoding():
            return _failure(BridgeError(code="invalid_request", message="请先等待视频导出结束。"))
        try:
            validation = self._validate_saved_task(task_id)
            if validation is not None:
                return _failure(validation)
            return _success(self.jobs.retry(task_id))
        except JobNotFound:
            return _failure(
                BridgeError(code="task_not_found", message="没有找到该任务。")
            )
        except JobAlreadyRunning:
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="已有字幕任务正在运行。",
                    action="show_current_task",
                )
            )
        except Exception:
            return self._internal_error("retry_task")

    def resume_task(self, task_id: str) -> dict[str, Any]:
        if self._encoding():
            return _failure(BridgeError(code="invalid_request", message="请先等待视频导出结束。"))
        try:
            validation = self._validate_saved_task(task_id)
            if validation is not None:
                return _failure(validation)
            return _success(self.jobs.resume(task_id))
        except JobNotFound:
            return _failure(
                BridgeError(code="task_not_found", message="没有找到该任务。")
            )
        except JobAlreadyRunning:
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="已有字幕任务正在运行。",
                    action="show_current_task",
                )
            )
        except ValueError as error:
            return _failure(
                BridgeError(code="task_not_resumable", message=str(error))
            )
        except Exception:
            return self._internal_error("resume_task")

    def delete_task_intermediates(self, task_id: str) -> dict[str, Any]:
        try:
            return _success(self.jobs.delete_intermediates(task_id))
        except JobNotFound:
            return _failure(
                BridgeError(code="task_not_found", message="没有找到该任务。")
            )
        except JobAlreadyRunning:
            return _failure(
                BridgeError(
                    code="task_already_running",
                    message="这个任务正在运行，先等它跑完。",
                    action="show_current_task",
                )
            )
        except ValueError as error:
            return _failure(
                BridgeError(code="task_not_cleanable", message=str(error))
            )
        except Exception:
            return self._internal_error("delete_task_intermediates")

    def delete_task_record(self, task_id: str) -> dict[str, Any]:
        try:
            self.jobs.delete_record(task_id)
            return _success({"task_id": task_id})
        except JobNotFound:
            return _failure(BridgeError(code="task_not_found", message="没有找到该任务。"))
        except JobAlreadyRunning:
            return _failure(BridgeError(code="task_already_running", message="运行中的任务不能删除记录。"))
        except (OSError, ValueError) as error:
            return _failure(BridgeError(code="task_record_delete_failed", message=str(error)))

    def get_task_snapshot(self) -> dict[str, Any]:
        return self._guard(self.jobs.snapshot)

    def list_tasks(self) -> dict[str, Any]:
        return self._guard(self.jobs.history)

    def _validate_saved_task(self, task_id: str) -> BridgeError | None:
        request = self.jobs.request_for(task_id)
        capability_error = self.settings.validate_request(request)
        if capability_error is not None:
            return capability_error
        missing = self._missing_resources(request)
        if missing:
            return _missing_resource_error(missing, "继续")
        return None

    def _runtime_preflight(self):
        prepare = getattr(self.resources, "prepare_runtime", None)
        return prepare() if callable(prepare) else None

    def _missing_resources(self, request) -> list[str] | BridgeError:
        """What this specific request still needs.

        Requirements depend on the request: git only for a knowledge update,
        yt-dlp only for a URL. A blanket check would make every user install
        both before their first plain transcription.
        """

        runtime_error = self._runtime_preflight()
        if runtime_error is not None:
            return runtime_error
        ensure = getattr(self.resources, "ensure", None)
        if not callable(ensure):
            return []
        from desktop.backend.resources.desktop_service import (
            ALWAYS_REQUIRED,
            capability_requirements,
        )

        return self._check_space([request]) or ensure(ALWAYS_REQUIRED + capability_requirements(request))

    def _missing_batch_resources(self, request: BatchRequest) -> list[str] | BridgeError:
        runtime_error = self._runtime_preflight()
        if runtime_error is not None:
            return runtime_error
        ensure = getattr(self.resources, "ensure", None)
        if not callable(ensure):
            return []
        from desktop.backend.resources.desktop_service import (
            ALWAYS_REQUIRED,
            capability_requirements,
        )

        required = list(ALWAYS_REQUIRED)
        for item in request.items:
            for resource_id in capability_requirements(item):
                if resource_id not in required:
                    required.append(resource_id)
        return self._check_space(request.items) or ensure(tuple(required))

    def poll_events(self, after_cursor: int = 0) -> dict[str, Any]:
        def collect() -> dict[str, Any]:
            events, next_cursor = self.jobs.events_after(after_cursor)
            return {
                "events": events,
                "nextCursor": next_cursor,
            }

        return self._guard(collect)

    def install_resource(self, resource_id: str, automatic: bool = False) -> dict[str, Any]:
        if not isinstance(automatic, bool):
            return _failure(BridgeError(code="invalid_request", message="automatic must be true/false"))
        if resource_id == "uv" and automatic:
            runtime_error = self._runtime_preflight()
            if runtime_error is not None:
                return _failure(runtime_error)
        if self.resource_installs is None:
            def install_legacy() -> Any:
                if resource_id == "uv":
                    self._prepare_download_route()
                result = self.resources.install(resource_id, lambda event: None,
                    **({"automatic": True} if automatic else {}))
                self._refresh_worker_environment()
                return result

            return self._guard(install_legacy)

        def start() -> Any:
            if resource_id == "uv":
                self._prepare_download_route()
            return self.resource_installs.start(resource_id, **({"automatic": True} if automatic else {}))

        return self._guard(start)

    def get_download_route(self) -> dict[str, Any]:
        return self._guard(self._download_route_snapshot)

    def set_download_route(self, mode: str) -> dict[str, Any]:
        def save() -> dict[str, str]:
            if mode not in DOWNLOAD_ROUTE_MODES:
                raise ValueError("未知的下载线路。")
            active = (
                self.resource_installs.get("uv")
                if self.resource_installs is not None
                else None
            )
            if active is not None and active.state in {"queued", "running"}:
                raise ValueError("请先暂停 Python 运行环境下载，再切换线路。")

            self.preferences.save(ui={DOWNLOAD_ROUTE_PREFERENCE: mode})
            self._apply_download_route(mode)
            if mode == "auto":
                decision = download_routes.probe_region() or download_routes.RouteDecision(
                    region="global", source="default"
                )
                download_routes.remember_region(self.settings.user_data.parent, decision)
            elif mode == "cn":
                # An explicit choice also re-enables a mirror disabled after
                # transient failures; the next attempt can judge it afresh.
                download_routes.record_success(self.settings.user_data.parent, "pypi")
            return self._download_route_snapshot()

        return self._guard(save)

    def get_resource_install(self, resource_id: str) -> dict[str, Any]:
        if self.resource_installs is None:
            return _success(None)
        return self._guard(lambda: self.resource_installs.get(resource_id))

    def list_resource_installs(self) -> dict[str, Any]:
        if self.resource_installs is None:
            return _success([])
        return self._guard(self.resource_installs.list)

    def get_resource_statuses(self) -> dict[str, Any]:
        """Refresh the authoritative resource catalog after background work."""

        return self._guard(self.resources.check_all)

    def pause_resource_install(self, resource_id: str) -> dict[str, Any]:
        if self.resource_installs is None:
            return _failure(
                BridgeError(
                    code="resource_manager_unavailable",
                    message="当前构建不支持后台资源任务。",
                )
            )
        return self._guard(lambda: self.resource_installs.pause(resource_id))

    def _saved_download_route(self) -> str:
        return self._stored_download_route() or "auto"

    def _stored_download_route(self) -> str | None:
        value = self.preferences.load().ui.get(DOWNLOAD_ROUTE_PREFERENCE)
        return (
            value
            if isinstance(value, str) and value in DOWNLOAD_ROUTE_MODES
            else None
        )

    @staticmethod
    def _apply_download_route(mode: str) -> None:
        if mode == "auto":
            os.environ.pop(download_routes.REGION_ENVIRONMENT, None)
        else:
            os.environ[download_routes.REGION_ENVIRONMENT] = mode

    def _prepare_download_route(self) -> None:
        stored = self._stored_download_route()
        mode = stored or "auto"
        if stored is not None:
            self._apply_download_route(stored)
        if mode == "cn":
            download_routes.record_success(self.settings.user_data.parent, "pypi")

    def _download_route_snapshot(self) -> dict[str, str]:
        mode = self._saved_download_route()
        decision = download_routes.resolve_region(self.settings.user_data.parent)
        degraded = download_routes.is_degraded(
            self.settings.user_data.parent, "pypi"
        )
        actual_region = (
            "global" if decision.region == "cn" and degraded and mode == "auto"
            else decision.region
        )
        return {
            "mode": mode,
            "actual_region": actual_region,
            "source": "fallback" if actual_region != decision.region else decision.source,
            "endpoint": decision.endpoint,
        }

    def open_resource_location(
        self,
        resource_id: str,
        kind: Literal["cache", "install"],
    ) -> dict[str, Any]:
        if self.resource_installs is None:
            return _failure(
                BridgeError(
                    code="resource_manager_unavailable",
                    message="当前构建不支持资源目录定位。",
                )
            )

        def open_location() -> dict[str, str]:
            path = self.resource_installs.location(resource_id, kind)
            self.output_opener(path)
            return {"path": str(path)}

        return self._guard(open_location)

    def open_resource_dependency_download(self, filename: str) -> dict[str, Any]:
        """Open the locked source of the dependency that just failed."""

        def open_download() -> dict[str, str]:
            install = (
                self.resource_installs.get("uv")
                if self.resource_installs is not None
                else None
            )
            manual = install.manual_download if install is not None else None
            if (
                install is None
                or install.state != "failed"
                or manual is None
                or manual["filename"] != filename
            ):
                raise ValueError("当前没有可手动下载的失败依赖。")
            url = manual["url"]
            self.url_opener(url)
            return {"url": url}

        return self._guard(open_download)

    def get_python_interpreter(self) -> dict[str, Any]:
        """Which CPython the runtime will be built from.

        This is an explicit user action, so it refreshes discovery. The "uv"
        resource row remains a fast filesystem-only snapshot.
        """

        return self._guard(
            lambda: self.resources.interpreter_choice(refresh=True)
        )

    def select_python_interpreter(self) -> dict[str, Any]:
        """Native file picker for a Python interpreter, validated on the spot."""

        if self.python_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开文件选择器。",
                )
            )

        def choose() -> dict[str, Any]:
            selected = self.python_selector()
            if not selected:
                return {"cancelled": True}
            outcome = python_interpreter.probe_interpreter(Path(selected))
            if not outcome.ok:
                raise ValueError(outcome.reason)
            chosen = outcome.path
            self.resources.configure_interpreter(chosen)
            return {
                "cancelled": False,
                "path": str(chosen),
                "version": outcome.version,
                "restart_required": False,
            }

        return self._guard(choose)

    def set_python_interpreter(self, path: str) -> dict[str, Any]:
        """Validate and store an interpreter path typed by the user.

        Refused rather than stored when it cannot be used: a saved path is read
        at the next start-up, and failing the install there would leave the
        user with no idea which of their choices was the bad one.
        """

        def store() -> dict[str, Any]:
            outcome = python_interpreter.probe_interpreter(Path(path))
            if not outcome.ok:
                raise ValueError(outcome.reason)
            selected_path = outcome.path
            self.resources.configure_interpreter(selected_path)
            return {
                "path": str(selected_path),
                "version": outcome.version,
                "restart_required": False,
            }

        return self._guard(store)

    def clear_python_interpreter(self) -> dict[str, Any]:
        """Forget the stored choice and go back to automatic discovery."""

        def clear() -> dict[str, Any]:
            self.resources.configure_interpreter(None)
            return {"restart_required": False}

        return self._guard(clear)

    def relocate_data(self, reset: bool = False) -> dict[str, Any]:
        """Choose and move the core big-data store; paths never come from JS."""

        if not isinstance(reset, bool):
            return _failure(
                BridgeError(code="invalid_request", message="目录重置参数无效。")
            )
        busy = self._storage_maintenance_blocker()
        if busy is not None:
            return _failure(busy)
        if not reset and self.directory_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开目录选择器。",
                )
            )
        try:
            destination = None if reset else self.directory_selector()
            if not reset and not destination:
                return _success({"cancelled": True, "storage": self._storage_state()})
            result = self.resources.relocate_big_data(
                None if reset else Path(destination),
                reset=reset,
            )
            self._after_storage_change()
            return _success({"cancelled": False, **result})
        except (ValueError, RuntimeError, OSError) as error:
            return _failure(
                BridgeError(code="storage_maintenance_failed", message=str(error))
            )
        except Exception:
            return self._internal_error("relocate_data")

    def purge_rebuildable_data(self, confirmation: str) -> dict[str, Any]:
        """Remove only data the core can recreate; tasks and settings survive."""

        if confirmation != "PURGE_REBUILDABLE_DATA":
            return _failure(
                BridgeError(code="confirmation_required", message="需要确认后才能清理。")
            )
        busy = self._storage_maintenance_blocker()
        if busy is not None:
            return _failure(busy)
        try:
            result = self.resources.purge_rebuildable_data()
            self._forget_resource_install_snapshots()
            return _success({"cancelled": False, **result})
        except (ValueError, RuntimeError, OSError) as error:
            return _failure(
                BridgeError(code="storage_maintenance_failed", message=str(error))
            )
        except Exception:
            return self._internal_error("purge_rebuildable_data")

    def get_preferences(self) -> dict[str, Any]:
        """Front-end state plus the shared settings the panel can write.

        Two stores, one call: `preferences` is this app's own memory
        (settings.json), `shared` is the slice of config.toml the CLI reads too.
        `config_path` is shown in the panel -- the file is meant to be editable
        by hand, which is only true if the user can find it.
        """

        return self._guard(
            lambda: {
                "preferences": self.preferences.load(),
                "shared": self.settings.shared_settings(),
                "config_path": str(self.settings.config_path),
            }
        )

    def save_preferences(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            values = PreferencesPatch.model_validate(payload)
            saved = self.preferences.save(
                ui=values.ui,
                task_defaults=values.task_defaults,
            )
            if values.ui and "language" in values.ui and self.tray is not None:
                try:
                    self.tray.set_language(str(saved.ui.get("language", "zh")))
                except Exception:
                    # A tray being torn down cannot invalidate a successful save.
                    pass
            return _success({"preferences": saved})
        except (ValidationError, ValueError):
            return _failure(
                BridgeError(code="invalid_preferences", message="设置无效。")
            )
        except Exception:
            return self._internal_error("save_preferences")

    def save_shared_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Write config.toml. Absent/null keys are removed, not defaulted."""

        try:
            values = SharedSettings.model_validate(payload)
            saved = self.settings.save_shared_settings(values)
            # The worker is told where config.toml is through its environment,
            # and that override is only filled in when the file already exists
            # -- computed once at startup. Without this refresh, the first ever
            # write lands in a file the next task's worker does not consult,
            # and the panel's setting silently does nothing until a restart.
            self._refresh_worker_environment()
            return _success(
                {"shared": saved, "config_path": str(self.settings.config_path)}
            )
        except ValidationError:
            return _failure(
                BridgeError(code="invalid_settings", message="设置值无效。")
            )
        except ValueError as error:
            # The range check and the writer's read-back both land here, and
            # both have something specific to tell the user.
            return _failure(
                BridgeError(code="invalid_settings", message=str(error))
            )
        except Exception:
            return self._internal_error("save_shared_settings")

    def reload_settings(self) -> dict[str, Any]:
        """Re-read `.env` and `config.toml` from disk, then re-arm the workers.

        Every read in this class already goes to the file, so what goes stale is
        everything the launcher *snapshotted*: the bootstrap payload the front
        end renders, and the worker environment built at start-up. A key copied
        in from another machine -- or written by the CLI sharing the same data
        root, which this product deliberately supports -- therefore did not
        appear until the application was restarted.

        Deliberately not a watcher: no filesystem handle is held open on a
        user's config file, and nothing polls. The front end asks when the
        window regains focus and when the LLM settings are opened, which is
        exactly when the answer starts to matter.
        """

        def reload() -> dict[str, Any]:
            self._refresh_worker_environment()
            return {
                "settings": self.settings.public_settings(),
                "capabilities": self.settings.get_capabilities(),
            }

        return self._guard(reload)

    def save_api_keys(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            values = ApiKeyPayload.model_validate(payload)
            self.settings.save_api_keys(**values.model_dump())
            self._refresh_worker_environment()
            return _success(self.settings.public_settings())
        except (ValidationError, ValueError):
            return _failure(
                BridgeError(
                    code="invalid_api_keys",
                    message="API Key 配置无效。",
                    action="check_api_key_values",
                )
            )
        except Exception:
            return self._internal_error("save_api_keys")

    def delete_api_key(
        self,
        provider: Literal[
            "gemini", "gemini_free", "gemini_paid", "exa", "tavily"
        ],
    ) -> dict[str, Any]:
        try:
            self.settings.delete_api_key(provider)
            self._refresh_worker_environment()
            return _success(self.settings.public_settings())
        except ValueError:
            return _failure(
                BridgeError(
                    code="invalid_provider",
                    message="未知的 API 服务商。",
                )
            )
        except Exception:
            return self._internal_error("delete_api_key")

    def reveal_api_keys(self) -> dict[str, Any]:
        # The payload is plaintext key material headed for the UI; nothing on
        # this path logs it (_internal_error records only the operation name).
        return self._guard(self.settings.reveal_api_keys)

    def export_api_keys(self) -> dict[str, Any]:
        if self.key_export_selector is None:
            return _failure(
                BridgeError(
                    code="dialog_unavailable",
                    message="当前窗口无法打开密钥导出对话框。",
                )
            )

        def export() -> dict[str, Any]:
            destination = self.key_export_selector()
            if not destination:
                return {"cancelled": True, "path": None, "count": 0}
            result = self.settings.export_api_keys(Path(destination))
            return {"cancelled": False, **result}

        return self._guard(export)

    def save_provider_key(self, provider_id: str, value: str) -> dict[str, Any]:
        try:
            self.settings.save_provider_key(provider_id, value)
            self._refresh_worker_environment()
            return _success(self.settings.routing_settings())
        except ValueError as error:
            return _failure(
                BridgeError(code="invalid_provider", message=str(error))
            )
        except Exception:
            return self._internal_error("save_provider_key")

    def delete_provider_key(self, provider_id: str) -> dict[str, Any]:
        try:
            self.settings.delete_provider_key(provider_id)
            self._refresh_worker_environment()
            return _success(self.settings.routing_settings())
        except ValueError as error:
            return _failure(
                BridgeError(code="invalid_provider", message=str(error))
            )
        except Exception:
            return self._internal_error("delete_provider_key")

    def get_routing_settings(self) -> dict[str, Any]:
        return self._guard(self.settings.routing_settings)

    def knowledge_structure(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            request = KnowledgeStructureRequest.model_validate(payload)
        except ValueError as error:
            return _failure(BridgeError(code="invalid_request", message=str(error)))
        return self._knowledge_guard(lambda: self.knowledge.structure(request.model_dump()))

    def knowledge_recovery(self, action: str, identifier: str = "", confirmed: bool = False) -> dict[str, Any]:
        from desktop.backend.knowledge.recovery import activate, list_backups, pending_path, recover_interrupted
        def execute():
            if action == "list":
                return {**list_backups(self.knowledge.root), "pending": pending_path(self.knowledge.root).exists()}
            if action == "recover" and confirmed is True:
                return recover_interrupted(self.knowledge.root, self.settings.user_data)
            if action == "prepare":
                return self.knowledge.prepare_restore(identifier)
            if action == "activate" and confirmed is True:
                from finesub_bootstrap.locks import LockUnavailable
                try:
                    return activate(self.knowledge.root, identifier, self.settings.user_data)
                except LockUnavailable as error:
                    raise ValueError("仍有任务在运行或知识库被占用，请结束后重试 / Wait for active tasks and knowledge operations to finish") from error
            raise ValueError("请先准备并确认恢复 / Prepare and confirm a restore first")
        return self._knowledge_guard(execute)

    def preview_config_migration(self) -> dict[str, Any]:
        from desktop.backend.settings.core_migration import preview_config_migration
        return self._guard(lambda: preview_config_migration(self.settings.config_path))

    def apply_config_migration(self, token: str, confirmed: bool = False) -> dict[str, Any]:
        from desktop.backend.settings.core_migration import apply_config_migration
        from finesub_bootstrap.locks import LockUnavailable, holding_activity_barrier
        if confirmed is not True or not isinstance(token, str) or len(token) != 64:
            return _failure(BridgeError(code="config_migration_failed", message="请先预览并确认 / Preview and confirm first"))
        try:
            with holding_activity_barrier(self.settings.user_data, timeout=0):
                result = apply_config_migration(self.settings.config_path, token, confirmed=True)
                try:
                    self._refresh_worker_environment()
                except Exception:
                    LOGGER.exception("config applied but worker context refresh failed")
                    result["restart_required"] = True
            return _success(result)
        except LockUnavailable:
            return _failure(BridgeError(code="config_migration_busy",
                message="仍有任务或知识库/下载操作在运行，请结束后再转换 / Wait for active operations to finish"))
        except (OSError, ValueError, RuntimeError) as error:
            return _failure(BridgeError(code="config_migration_failed", message=str(error), action="open_settings"))

    def save_routing_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            values = RoutingUpdate.model_validate(payload)
            saved = self.settings.save_routing_settings(values)
            self._refresh_worker_environment()
            return _success(saved)
        except (ValidationError, ValueError) as error:
            return _failure(
                BridgeError(code="invalid_routing", message=str(error))
            )
        except Exception:
            return self._internal_error("save_routing_settings")

    def probe_local_agents(self) -> dict[str, Any]:
        def probe_and_refresh() -> list[LocalAgentStatus]:
            statuses = self.settings.probe_local_agents()
            # A CLI may have been installed after Yanami Sub started. Feed the
            # freshly resolved concrete commands to every later worker now.
            self._refresh_worker_environment()
            return statuses

        return self._guard(probe_and_refresh)

    def get_dsh_path(self) -> dict[str, Any]:
        return _success({"path": self.get_agent_paths()["data"]["paths"]["LOCAL_DSH"]})

    def open_codebuddy_login(self) -> dict[str, Any]:
        def open_cli() -> dict[str, str]:
            if "LOCAL_CODEBUDDY" not in LOCAL_AGENT_TIERS:
                raise ValueError("当前核心尚未启用独立 CodeBuddy CLI。")
            selected = self.get_agent_paths()["data"]["paths"].get("LOCAL_CODEBUDDY", "")
            if selected:
                _, command = validated_agent_path("LOCAL_CODEBUDDY", selected)
            else:
                command = configure_local_agents(self.settings.user_data).get("LOCAL_CODEBUDDY")
            if not command:
                raise ValueError("未找到独立 CodeBuddy CLI，请先安装 @tencent-ai/codebuddy-code 并设置路径。")
            # Only this explicit login action opens an interactive console.
            # Probes/task helpers remain hidden; no cmd /c, shell shim, copied
            # credentials or model request is involved here.
            subprocess.Popen(
                list(command), cwd=str(self.settings.user_data), close_fds=True,
                creationflags=subprocess.CREATE_NEW_CONSOLE if os.name == "nt" else 0,
            )
            return {"path": command[-1]}

        return self._guard(open_cli)

    def install_agent_cli(self, tier: str, confirmed: bool = False) -> dict[str, Any]:
        def install() -> dict[str, bool]:
            from desktop.backend.settings.local_agents import install_agent_cli

            if confirmed is not True:
                raise ValueError("请先确认安装 CLI。 / Confirm CLI installation first.")
            if not isinstance(tier, str) or tier not in LOCAL_AGENT_TIERS:
                raise ValueError("不支持的本地 Agent。 / Unsupported local Agent.")
            if not self._agent_install_lock.acquire(blocking=False):
                raise ValueError("正在安装另一个 CLI，请等待完成。 / Wait for the current CLI installation.")
            try:
                return install_agent_cli(tier, self.settings.user_data)
            finally:
                self._agent_install_lock.release()

        return self._guard(install)

    def open_codex_login(self) -> dict[str, Any]:
        def open_cli() -> dict[str, bool]:
            context = self.jobs.worker_context
            subprocess.Popen(
                [context.python_executable, "-X", "utf8", "-c",
                 "from desktop.backend.settings.local_agents import install_local_agent_command_overrides; "
                 "from finesub.llm.agent.codex_login import main; "
                 "install_local_agent_command_overrides(); raise SystemExit(main())"],
                cwd=context.working_directory, env={**os.environ, **context.environment}, close_fds=True,
                creationflags=subprocess.CREATE_NEW_CONSOLE if os.name == "nt" else 0,
            )
            return {"opened": True}

        return self._guard(open_cli)

    def set_dsh_path(self, path: str) -> dict[str, Any]:
        result = self.set_agent_path("LOCAL_DSH", path)
        if not result.get("ok"):
            return result
        return _success({"path": result["data"]["path"]})

    def get_agent_paths(self) -> dict[str, Any]:
        ui = self.preferences.load().ui
        saved = ui.get("agentPaths")
        paths = {
            tier: saved.get(tier, "") if isinstance(saved, dict) and isinstance(saved.get(tier), str) else ""
            for tier in LOCAL_AGENT_TIERS
        }
        if not paths["LOCAL_DSH"] and isinstance(ui.get("dshPath"), str):
            paths["LOCAL_DSH"] = ui["dshPath"]
        return _success({"paths": paths})

    def select_agent_path(self, tier: str, kind: str = "file") -> dict[str, Any]:
        """Choose and validate a supported CLI without executing or saving it."""
        def choose() -> dict[str, Any]:
            if tier not in LOCAL_AGENT_TIERS or kind not in {"file", "directory"}:
                raise ValueError("不支持的 Agent 或路径选择方式。")
            selector = self.agent_file_selector if kind == "file" else self.directory_selector
            if selector is None:
                raise ValueError("当前窗口无法打开路径选择器。 / Path picker unavailable.")
            selected = selector()
            if not selected:
                return {"cancelled": True}
            path, _command = validated_agent_path(tier, selected)
            return {"cancelled": False, "path": path}

        return self._guard(choose)

    def set_agent_path(self, tier: str, path: str) -> dict[str, Any]:
        def save() -> dict[str, str]:
            if tier not in LOCAL_AGENT_TIERS:
                raise ValueError("不支持的本地 Agent。")
            selected = validated_agent_path(tier, path)[0] if path.strip() else ""
            ui = self.preferences.load().ui
            paths = dict(ui.get("agentPaths") or {}) if isinstance(ui.get("agentPaths"), dict) else {}
            if selected:
                paths[tier] = selected
            else:
                paths.pop(tier, None)
            patch = {"agentPaths": paths or None}
            if tier == "LOCAL_DSH":
                patch["dshPath"] = None  # migrate the former single-path preference
            self.preferences.save(ui=patch)
            configure_local_agents(self.settings.user_data)
            self._refresh_worker_environment()
            return {"path": selected}

        return self._guard(save)

    def get_knowledge_snapshot(self) -> dict[str, Any]:
        return self._knowledge_guard(self.knowledge.snapshot)

    def get_knowledge_entry(
        self, name: str, rev: int | None = None
    ) -> dict[str, Any]:
        return self._knowledge_guard(lambda: self.knowledge.entry(name, rev))

    def run_knowledge_maintenance(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]:
        try:
            request = KnowledgeCommandRequest.model_validate(payload)
        except ValidationError as error:
            return _failure(
                BridgeError(code="invalid_request", message=str(error))
            )
        return self._knowledge_guard(
            lambda: self.knowledge.maintenance(
                request.command,
                request.args,
                content=request.content,
            )
        )

    def run_knowledge_share(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            request = KnowledgeShareCommandRequest.model_validate(payload)
        except ValidationError as error:
            return _failure(
                BridgeError(code="invalid_request", message=str(error))
            )
        return self._knowledge_guard(
            lambda: self.knowledge.share(request.command, request.args)
        )

    def select_knowledge_document(self) -> dict[str, Any]:
        def read_document() -> dict[str, Any]:
            if self.knowledge_file_selector is None:
                raise ValueError("文件选择窗口不可用 / File picker unavailable")
            selected = self.knowledge_file_selector()
            if not selected:
                return {"path": None, "text": ""}
            path = Path(selected)
            if path.suffix.lower() not in {".md", ".txt"}:
                raise ValueError("请选择知识条目 Markdown / Choose a knowledge Markdown file")
            with path.open("rb") as stream:
                raw = stream.read(2 * 1024 * 1024 + 1)
            if len(raw) > 2 * 1024 * 1024:
                raise ValueError("文件不能超过 2 MiB / File must not exceed 2 MiB")
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError as error:
                raise ValueError("请将文件保存为 UTF-8 / Save the file as UTF-8") from error
            if not text.strip() or "\0" in text:
                raise ValueError("文件为空或不是文本 / Empty or non-text file")
            return {"path": str(path.resolve()), "text": text}
        return self._guard(read_document)

    def export_knowledge_entry(self, name: str) -> dict[str, Any]:
        def export_document() -> dict[str, Any]:
            if self.knowledge_export_selector is None:
                raise ValueError("文件保存窗口不可用 / Save dialog unavailable")
            document = self.knowledge.entry(name)
            selected = self.knowledge_export_selector()
            if not selected:
                return {"path": None}
            path = Path(selected).resolve()
            if path.suffix.lower() != ".md":
                raise ValueError("请保存为 .md 文件 / Save as a .md file")
            if path.is_relative_to(self.settings.user_data.resolve()):
                raise ValueError("请导出到用户数据目录以外 / Export outside the app data folder")
            # Avoid replacing unrelated files even if a stale dialog approved that name.
            with path.open("x", encoding="utf-8", newline="\n") as stream:
                stream.write(document["text"])
            return {"path": str(path)}
        return self._knowledge_guard(export_document)

    def list_batch_knowledge_sources(self, offset: int = 0) -> dict[str, Any]:
        return self._guard(lambda: self.batches.knowledge_sources(offset) if self.batches else {"items": [], "has_more": False})

    def _knowledge_task(self, task_id: str) -> tuple[TaskRequest, str, str]:
        if task_id.startswith("batch/"):
            batch_id, separator, row = task_id.removeprefix("batch/").partition("/")
            if not self.batches or not separator or not batch_id or not (row.isascii() and row.isdecimal()) or len(row) > 3:
                raise ValueError("没有找到该批次项目 / Batch item not found")
            return self.batches.knowledge_request(batch_id, int(row))
        request = self.jobs.request_for(task_id)
        if not request.output:
            raise ValueError("该任务没有可定位的字幕路径 / Task subtitle path is unavailable")
        outputs = next((task.outputs for task in self.jobs.history() if task.task_id == task_id), {})
        return request, task_id, outputs.get("finalSrt") or outputs.get("translatedSrt", "")

    def get_task_knowledge_feedback(self, task_id: str) -> dict[str, Any]:
        def read_feedback():
            request, _, _ = self._knowledge_task(task_id)
            return self.knowledge.feedback(request.output)

        return self._knowledge_guard(read_feedback)

    def run_refined_knowledge_update(
        self, payload: dict[str, Any]
    ) -> dict[str, Any]:
        try:
            values = RefinedKnowledgeUpdateRequest.model_validate(payload)
        except ValidationError as error:
            return _failure(
                BridgeError(code="invalid_request", message=str(error))
            )

        def update() -> dict[str, Any]:
            request, task_id, exported_srt = self._knowledge_task(values.task_id)
            return self.knowledge.refined_update(
                final_srt=request.output,
                refined_srt=values.refined_srt,
                task_id=task_id,
                task_summary=values.task_summary or request.task_summary,
                llm_model=values.llm_model,
                apply=values.apply,
                resume=values.resume,
                request=request.model_dump(mode="json"),
                source_srt=values.source_srt.strip(),
                exported_srt=exported_srt,
            )

        return self._knowledge_guard(update)

    def run_bilingual_knowledge_update(self, payload: dict[str, Any]) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            values = BilingualKnowledgeRequest.model_validate(payload)
            if values.execute and not values.subject.strip():
                raise ValueError("请选择目标知识条目 / Select a target entry")
            if values.style_subject and not values.style_subject.startswith("style/"):
                raise ValueError("请选择 style 分类的风格条目")
            return self.knowledge.bilingual(values.model_dump(mode="json"))
        return self._knowledge_guard(run)

    def apply_knowledge_proposal(self, draft_id: str) -> dict[str, Any]:
        return self._knowledge_guard(lambda: self.knowledge.apply_proposal(draft_id))

    def open_knowledge_directory(self) -> dict[str, Any]:
        def open_directory() -> dict[str, str]:
            self.knowledge.root.mkdir(parents=True, exist_ok=True)
            self.output_opener(self.knowledge.root)
            return {"path": str(self.knowledge.root)}

        return self._guard(open_directory)

    def check_updates(self, include_preview: bool | None = None) -> dict[str, Any]:
        if self.updates is None:
            return _failure(
                BridgeError(
                    code="updates_unavailable",
                    message="当前构建未配置更新检查。",
                )
            )
        if include_preview is None:
            return self._guard(self.updates.check)
        if type(include_preview) is not bool:
            return _failure(
                BridgeError(code="invalid_request", message="预览更新选项必须是布尔值。")
            )
        return self._guard(lambda: self.updates.check(include_preview))

    def install_update(self, kind: str, version: str) -> dict[str, Any]:
        if self.updates is None or self.update_installs is None:
            return _failure(
                BridgeError(
                    code="updates_unavailable",
                    message="当前构建未配置更新安装。",
                )
            )
        if kind not in {"app", "full"}:
            return _failure(
                BridgeError(
                    code="invalid_request",
                    message=f"未知的更新类型：{kind}",
                )
            )

        def start() -> Any:
            # The kind comes from what check_updates told the UI. install()
            # re-derives it from the signed manifest and rejects a mismatch, so
            # a stale page cannot talk the backend into the wrong payload.
            return self.update_installs.start(kind, version)

        return self._guard(start)

    def get_update_install(self) -> dict[str, Any]:
        if self.update_installs is None:
            return _success(None)
        return self._guard(self.update_installs.get)

    def open_update_page(self) -> dict[str, Any]:
        if self.updates is None:
            return _failure(
                BridgeError(
                    code="updates_unavailable",
                    message="当前构建未配置更新检查。",
                )
            )

        def open_page() -> dict[str, str]:
            url = self.updates.release_url()
            self.url_opener(url)
            return {"url": url}

        return self._guard(open_page)

    def open_external_url(self, url: str) -> dict[str, Any]:
        """Open one of the fixed, official API-key destinations."""

        if url not in API_KEY_HELP_URLS:
            return _failure(
                BridgeError(
                    code="invalid_request",
                    message="该链接不是 Yanami Sub 允许打开的官方密钥页面。",
                )
            )

        def open_page() -> dict[str, str]:
            self.url_opener(url)
            return {"url": url}

        return self._guard(open_page)

    def _task_logs_root(self) -> Path:
        value = self._storage_state().get("tasks")
        if not value:
            raise ValueError("Task directory is unavailable")
        return Path(value)

    def list_task_logs(self, query: str = "", offset: int = 0) -> dict[str, Any]:
        def read():
            if not isinstance(offset, int) or isinstance(offset, bool) or offset < 0:
                raise ValueError("Invalid page")
            rows = [row for row in feedback.log_catalog(self._task_logs_root())
                    if query[:100].casefold() in row["name"].casefold()]
            return {"items": rows[offset:offset + 10], "total": len(rows)}
        return self._guard(read)

    def get_task_log_path(self, identifier: str) -> dict[str, Any]:
        def read():
            row = feedback.log_location(self._task_logs_root(), identifier)
            return row["log_path"] if row else ""
        return self._guard(read)

    def open_task_log_location(self, identifier: str) -> dict[str, Any]:
        def reveal():
            root = self._task_logs_root()
            row = feedback.log_location(root, identifier)
            if row is None:
                raise ValueError("Task directory not found; refresh the list")
            relative = Path(row["log_path"]).relative_to(root).as_posix() if row["log_path"] else identifier
            target = feedback.safe_path(root, relative)
            self.output_opener(target)
            return {"path": str(target)}
        return self._guard(reveal)

    def collect_feedback_logs(
        self, selected: list[str], fields: dict | None = None,
        attachments: list | None = None, include_system: bool = True,
    ) -> dict[str, Any]:
        def collect():
            if not isinstance(selected, list):
                raise ValueError("Invalid log selection")
            runtime = getattr(self.resources, "runtime", None)
            root = getattr(getattr(runtime, "paths", None), "root", self.settings.user_data)
            log_dir = getattr(self.resource_installs, "log_dir", None) or self.settings.user_data / "logs"
            values = self.settings._read_keys()
            secret_values = [entry for value in values.values() for _, entry in secrets.iter_entries(value)]
            result = feedback.collect_diagnostics(
                tasks=self._task_logs_root(), logs=Path(log_dir), updates=Path(root) / ".update",
                destination=self.settings.user_data / "diagnostics", selected=selected,
                version=self.app_version, secrets=secret_values,
                private_roots=[Path.home(), self.settings.user_data, self._task_logs_root(), Path(root)],
                fields=fields, attachments=attachments, include_system=include_system,
            )
            with self._feedback_lock:
                self._diagnostic_path = Path(result["path"])
                self._feedback_review = None
                if fields is not None:
                    package = self._diagnostic_path
                    with package.open("rb") as handle:
                        digest = hashlib.file_digest(handle, "sha256").hexdigest()
                    result.update(review_id=uuid.uuid4().hex)
                    self._feedback_review = {**result, "digest": digest}
            return result
        return self._guard(collect)

    def feedback_cli_status(self) -> dict[str, Any]:
        return self._guard(lambda: {"mode": feedback_issue.cli_capability(self.settings.user_data)})

    def publish_feedback_issue(self, review_id: str) -> dict[str, Any]:
        def publish():
            with self._feedback_lock:
                review = self._feedback_review
                if not review or review["review_id"] != review_id:
                    raise ValueError("请先生成并审阅这次报告 / Generate and review this report first")
                if review.get("published"):
                    return review["published"]
                package = Path(review["path"])
                try:
                    current = feedback.safe_path(package.parent, package.name)
                    with current.open("rb") as handle:
                        payload = handle.read(24 * 1024 * 1024 + 1)
                except OSError:
                    raise ValueError("诊断包已移动，请重新生成报告 / Diagnostic package was moved; prepare a new report") from None
                if len(payload) > 24 * 1024 * 1024 or hashlib.sha256(payload).hexdigest() != review["digest"]:
                    raise ValueError("诊断包已修改，请重新生成报告 / Diagnostic package was modified; prepare a new report")
                review["published"] = feedback_issue.publish_issue(
                    review["issue_title"], review["issue_markdown"], package.parent, payload, review["screenshots"])
                return review["published"]
        return self._guard(publish)

    def open_published_feedback_issue(self, review_id: str) -> dict[str, Any]:
        def reveal():
            with self._feedback_lock:
                review = self._feedback_review
                if not review or review["review_id"] != review_id or not review.get("published"):
                    raise ValueError("找不到已提交的 Issue / No published issue for this report")
                url = review["published"]["url"]
            if self.url_opener(url) is False:
                raise ValueError("无法打开默认浏览器 / Could not open the default browser")
            return {"url": url}
        return self._guard(reveal)

    def open_feedback_report(self) -> dict[str, Any]:
        def reveal():
            if self._diagnostic_path is None or not self._diagnostic_path.is_file():
                raise ValueError("Generate a diagnostic package first")
            self.output_opener(self._diagnostic_path)
            return {"path": str(self._diagnostic_path)}
        return self._guard(reveal)

    def open_feedback_issue(self, title: str = "", description: str = "", browser: bool = True) -> dict[str, Any]:
        def open_issue():
            url = feedback.issue_url(title, description, self.app_version)
            # Keep the old third argument for cached frontends, but never create
            # a second WebView or handle GitHub login inside the application.
            if self.url_opener(url) is False:
                raise ValueError("无法打开系统默认浏览器，请检查默认浏览器设置后重试。 / Could not open the default browser; check its system settings and retry.")
            return {"url": url, "opened": True}
        return self._guard(open_issue)

    def open_tasks_directory(self, task_id: str = "") -> dict[str, Any]:
        """Reveal user-data/tasks, or one task's folder inside it.

        No path comes from the caller -- only a task id the manager resolves --
        so this cannot be talked into opening somewhere else.
        """

        def open_directory() -> dict[str, str]:
            target = self.jobs.open_task_directory(task_id, self.output_opener)
            return {"path": str(target)}

        return self._guard(open_directory)

    def open_batch_directory(self, batch_id: str) -> dict[str, Any]:
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )

        def open_directory() -> dict[str, str]:
            target = self.batches.open_batch_directory(batch_id, self.output_opener)
            return {"path": str(target)}

        return self._guard(open_directory)

    def review_timeline(self, output_path: str, batch_id: str = "") -> dict[str, Any]:
        from desktop.backend.worker.core09 import read_timeline

        def read():
            rows = []
            def collect(path):
                rows.extend(read_timeline(path))
            if batch_id:
                self.batches.open_owned_output(batch_id, output_path, collect)
            else:
                self.jobs.open_owned_output(output_path, collect)
            return {"rows": rows}
        return self._guard(read)

    def open_batch_output(self, batch_id: str, output_path: str) -> dict[str, Any]:
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )
        try:
            path = self.batches.open_owned_output(
                batch_id, output_path, self.output_opener
            )
            return _success({"path": str(path)})
        except ValueError:
            return _failure(
                BridgeError(
                    code="invalid_output",
                    message="无法打开不属于当前批次的路径。",
                )
            )
        except Exception:
            return self._internal_error("open_batch_output")

    def open_batch_log(self, batch_id: str) -> dict[str, Any]:
        if self.batches is None:
            return _failure(
                BridgeError(code="batch_unavailable", message="当前构建不支持批处理。")
            )

        def open_log() -> dict[str, str]:
            target = self.batches.open_log(batch_id, self.output_opener)
            return {"path": str(target)}

        return self._guard(open_log)

    def open_install_logs(self) -> dict[str, Any]:
        """Reveal the folder holding the install transcripts.

        Takes no argument, like the other reveal methods: the directory comes
        from the install manager, so this cannot be pointed elsewhere.
        """

        if self.resource_installs is None or self.resource_installs.log_dir is None:
            return _failure(
                BridgeError(
                    code="install_logs_unavailable",
                    message="当前构建没有安装日志目录。",
                )
            )

        def open_directory() -> dict[str, str]:
            target = Path(self.resource_installs.log_dir)
            target.mkdir(parents=True, exist_ok=True)
            self.output_opener(target)
            return {"path": str(target)}

        return self._guard(open_directory)

    def open_output(self, output_path: str) -> dict[str, Any]:
        def open_path() -> dict[str, str]:
            path = self.jobs.open_owned_output(output_path, self.output_opener)
            return {"path": str(path)}

        try:
            return _success(open_path())
        except ValueError:
            return _failure(
                BridgeError(
                    code="invalid_output",
                    message="无法打开不属于当前任务的路径。",
                )
            )
        except Exception:
            return self._internal_error("open_output")

    def minimize_window(self) -> dict[str, Any]:
        return self._window_action("minimize")

    def minimize_to_tray(self) -> dict[str, Any]:
        if self.tray is None:
            return _failure(
                BridgeError(
                    code="tray_unavailable",
                    message="系统托盘尚未初始化。",
                )
            )
        return self._guard(self.tray.hide_window)

    def maximize_window(self) -> dict[str, Any]:
        return self._guard(self._toggle_maximize)

    def close_window(self) -> dict[str, Any]:
        return self._window_action("destroy")

    def restart_application(self) -> dict[str, Any]:
        if self.relauncher is None:
            return _failure(
                BridgeError(
                    code="restart_unavailable",
                    message="当前构建无法自动重启，请手动重新打开 Yanami Sub。",
                )
            )
        return self._guard(self.relauncher)

    def set_window_chrome(
        self,
        background: str,
        foreground: str,
    ) -> dict[str, Any]:
        from desktop.backend.launcher.main import apply_native_window_chrome

        return self._guard(
            lambda: apply_native_window_chrome(
                self.window,
                background,
                foreground,
            )
        )

    def _window_action(self, method: str) -> dict[str, Any]:
        if self.window is None:
            return _failure(
                BridgeError(code="window_unavailable", message="窗口尚未初始化。")
            )
        return self._guard(lambda: getattr(self.window, method)())

    def _toggle_maximize(self) -> None:
        if self.window is None:
            raise ValueError("窗口尚未初始化。")
        # pywebview's own restore() is `WindowState = Normal` marshalled onto
        # the UI thread -- exactly what a maximized frameless window needs, so
        # there is no reason for this to reach into WinForms itself.
        (self.window.restore if self._is_maximized() else self.window.maximize)()

    def _is_maximized(self) -> bool:
        state = getattr(getattr(self.window, "native", None), "WindowState", "")
        name = state.ToString() if hasattr(state, "ToString") else str(state)
        return name.rsplit(".", 1)[-1].lower() == "maximized"

    def _storage_maintenance_blocker(self) -> BridgeError | None:
        task = self.jobs.snapshot()
        task_state = (
            task.get("state", "")
            if isinstance(task, dict)
            else getattr(task, "state", "")
        )
        if task_state == "running":
            return BridgeError(
                code="task_already_running",
                message="字幕任务正在运行，完成或取消后再维护数据目录。",
                action="show_current_task",
            )
        if self.batches is not None and self.batches.is_running():
            return BridgeError(
                code="batch_already_running",
                message="批处理正在运行，完成或取消后再维护数据目录。",
                action="show_batch",
            )
        if self.resource_installs is not None:
            for install in self.resource_installs.list():
                state = (
                    install.get("state", "")
                    if isinstance(install, dict)
                    else getattr(install, "state", "")
                )
                if state in {"queued", "running"}:
                    return BridgeError(
                        code="resource_install_running",
                        message="仍有资源正在下载或安装，请先暂停并等待它停下。",
                        action="open_resources",
                    )
        return None

    def _forget_resource_install_snapshots(self) -> None:
        forget = getattr(self.resource_installs, "forget_finished", None)
        if callable(forget):
            forget()

    def _after_storage_change(self) -> None:
        self._forget_resource_install_snapshots()
        storage = self._storage_state()
        set_batch_root = getattr(self.batches, "set_output_root", None)
        if callable(set_batch_root) and storage.get("tasks"):
            set_batch_root(Path(str(storage["tasks"])) / "batches")
        self._refresh_worker_environment()

    def _refresh_worker_environment(self) -> None:
        environment = self.settings.build_worker_env()
        context_builder = getattr(self.resources, "worker_context", None)
        current = self.jobs.worker_context
        if callable(context_builder):
            context = context_builder(environment)
            launch_context = WorkerLaunchContext(
                python_executable=str(context.python_executable),
                working_directory=str(context.working_directory),
                environment=dict(context.environment),
            )
        else:
            launch_context = WorkerLaunchContext(
                python_executable=current.python_executable,
                working_directory=current.working_directory,
                environment=environment,
            )
        self.jobs.set_worker_context(launch_context)
        set_batch_context = getattr(self.batches, "set_worker_context", None)
        if callable(set_batch_context):
            set_batch_context(launch_context)

    def _guard(self, action: Callable[[], Any]) -> dict[str, Any]:
        try:
            return _success(action())
        except NetworkConnectionError as error:
            self._record_exception(action.__name__, error)
            return _failure(
                BridgeError(
                    code="network_error",
                    message=(
                        "无法连接更新服务，请检查网络，或尝试切换网络、"
                        "暂时关闭代理后重试。"
                    ),
                )
            )
        except (ValueError, KeyError) as error:
            return _failure(
                BridgeError(code="invalid_request", message=str(error))
            )
        except Exception:
            return self._internal_error(action.__name__)

    def _knowledge_guard(self, action: Callable[[], Any]) -> dict[str, Any]:
        try:
            missing = self.resources.ensure(["uv"])
            if missing:
                status = getattr(self.resources, "status", None)
                runtime = status("uv") if callable(status) else None
                message = (
                    "已检测到系统 Python；请先在“资源”中补齐 FineSub AI 依赖，"
                    "再使用知识库。"
                    if getattr(runtime, "reuses_system_python", False)
                    else "知识库运行环境尚未就绪，请先在“资源”中完成配置。"
                )
                return _failure(
                    BridgeError(
                        code="runtime_required",
                        message=message,
                        action="open_resources",
                    )
                )
            return _success(action())
        except KnowledgeOperationError as error:
            LOGGER.error("Knowledge worker failed: %s\n%s", error, error.detail)
            return _failure(
                BridgeError(code="knowledge_operation_failed", message=str(error))
            )
        except (ValueError, KeyError) as error:
            return _failure(
                BridgeError(code="invalid_request", message=str(error))
            )
        except Exception:
            return self._internal_error(action.__name__)

    @staticmethod
    def _open_in_explorer(path: Path) -> None:
        target = path if path.is_dir() else path.parent
        if os.name != "nt":
            raise OSError("Explorer integration is only available on Windows")
        os.startfile(str(target))

    def _record_exception(self, operation: str, error: BaseException) -> None:
        LOGGER.error(
            "Desktop bridge operation failed: %s",
            operation,
            exc_info=(type(error), error, error.__traceback__),
        )
        if self.error_reporter is not None:
            try:
                self.error_reporter(f"bridge.{operation}", error)
            except Exception:
                LOGGER.exception("Could not write the bridge error to the session log")

    def _internal_error(self, operation: str) -> dict[str, Any]:
        error = sys.exception()
        if error is not None:
            self._record_exception(operation, error)
        else:  # Defensive: every current caller is inside an except block.
            LOGGER.error("Desktop bridge operation failed: %s", operation)
        return _failure(
            BridgeError(
                code="internal_error",
                message="操作失败，请查看应用日志后重试。",
            )
        )
