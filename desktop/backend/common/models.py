from __future__ import annotations

import re

from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    ValidationInfo,
    field_validator,
    model_validator,
    model_serializer,
)
from pydantic_core import PydanticCustomError

from desktop.backend.batches.item_settings import batch_source_key


PipelineStage = Literal[
    "vocal",
    "aligned",
    "stable",
    "raw-srt",
    "translated-srt",
    "final-srt",
]

#: What class of GPU this machine has -- NOT a cap on what a run may use.
#: `auto` asks the driver, which is the default and almost always right; the
#: named tiers exist for "leave some of the card to something else". The names
#: mirror `finesub.speech.runtime.resources.GPU_TIERS`, which owns what each
#: one means.
GpuTier = Literal[
    "auto", "cpu", "entry", "standard", "standard_large_vram", "high"
]

#: Renamed 2026-08-12 (docs/llm_harness_behavior.md). Task history is shared
#: with the CLI, merged and never truncated, so every record written before
#: that rename still carries the old word -- and history is read back through
#: these models with unreadable entries *silently skipped* (jobs/history.py),
#: so rejecting them would empty a user's task list rather than fail loudly.
#: Accepted on input only; nothing writes the retired words again, so this
#: mapping can go once no such record can still be on disk.
_RETIRED_DIFFICULTY = {
    "high": "quality",
    "med": "intermediate",
    "minimum": "efficiency",
}


def _accept_retired_difficulty(value: object) -> object:
    return _RETIRED_DIFFICULTY.get(value, value) if isinstance(value, str) else value


#: The LLM layer's vocabulary (`finesub.llm.routing.profiles.DIFFICULTY`). The
#: worker passes this value straight through, so anything else raises there --
#: after ASR has already run, which is the most expensive place to find out.
#: Carrying the coercion on the alias means every model that uses it accepts
#: old history without each one remembering to add a validator.
LLMDifficulty = Annotated[
    Literal["quality", "intermediate", "efficiency"],
    BeforeValidator(_accept_retired_difficulty),
]


# Input-only legacy spelling. Every newly persisted task uses ``read``;
# the temporary old-core adapter translates it back at the execution boundary.
KnowledgeMode = Annotated[
    Literal["none", "read", "update"],
    BeforeValidator(lambda value: "read" if value == "collect" else value),
]
LocalAgentTier = Literal["", "LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH", "LOCAL_WORKBUDDY", "LOCAL_CODEBUDDY", "LOCAL_OPENCODE"]


def _normalize_asr_decode_batch(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("ASR decode batch must be auto or a positive integer")
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized == "auto":
            return "auto"
        try:
            value = int(normalized)
        except ValueError as error:
            raise ValueError(
                "ASR decode batch must be auto or a positive integer"
            ) from error
    if isinstance(value, int) and value >= 1:
        return value
    raise ValueError("ASR decode batch must be auto or a positive integer")


AsrDecodeBatch = Annotated[
    int | Literal["auto"], BeforeValidator(_normalize_asr_decode_batch)
]


class DesktopModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BridgeError(DesktopModel):
    code: str
    message: str
    action: str | None = None
    resource_ids: list[Literal["uv", "ffmpeg", "git", "yt-dlp", "tokcount", "models"]] | None = None


class CapabilityState(DesktopModel):
    raw_srt: bool = True
    translation: bool = False
    web_search: bool = False


class PublicSettings(DesktopModel):
    api_keys: dict[str, Literal["configured", "missing"]]


class RoutingPresetSummary(DesktopModel):
    id: str
    name: str
    active: bool = False
    test_target_id: str = ""
    uses_local_agent: bool = False
    warnings: list[str] = Field(default_factory=list)
    defaults: dict[str, Any] = Field(default_factory=dict)


class RoutingProviderSummary(DesktopModel):
    id: str
    kind: str
    base_url: str = ""
    key_env: str = ""
    configured: bool = False


class RoutingTargetSummary(DesktopModel):
    id: str
    display_name: str
    backend: str
    provider_tier: str
    api_model_id: str
    supports_audio: bool = False
    supports_video: bool = False
    supports_native_search: bool = False
    is_free: bool = False
    quality_score: int = 0
    available: bool = False


class RoutingSettings(DesktopModel):
    unified_llm_media: bool = False
    active_preset_id: str = ""
    execution_policy: str = ""
    local_agent_timeout_seconds: int = 1680
    local_agent_allow_unisolated_user_config: bool = False
    local_agent_service_tier: Literal["", "fast", "flex"] = ""
    local_agent_reasoning_effort: Literal["", "low", "medium", "high", "xhigh"] = ""
    local_agent_max_parallel: int = 4
    presets: list[RoutingPresetSummary] = Field(default_factory=list)
    policies: list[str] = Field(default_factory=list)
    providers: list[RoutingProviderSummary] = Field(default_factory=list)
    targets: list[RoutingTargetSummary] = Field(default_factory=list)
    model_groups: dict[str, list[str]] = Field(default_factory=dict)
    task_groups: list[str] = Field(default_factory=list)
    local_agent_bound: bool = False
    config_path: str = ""
    error: str = ""


class RoutingUpdate(DesktopModel):
    preset: str
    execution_policy: str
    local_agent_timeout_seconds: int = Field(ge=10)
    local_agent_allow_unisolated_user_config: bool = False
    local_agent_service_tier: Literal["", "fast", "flex"] = ""
    local_agent_reasoning_effort: Literal["", "low", "medium", "high", "xhigh"] = ""
    local_agent_max_parallel: int = Field(ge=1)


class LocalAgentStatus(DesktopModel):
    provider_tier: str
    driver: str = ""
    models: list[str] = Field(default_factory=list)
    quota_pools: list[str] = Field(default_factory=list)
    status: Literal["ready", "missing", "broken", "unusable", "error"]
    available: bool = False
    version: str = ""
    detail: str = ""
    detected_path: str = ""


def _upgrade_asr(value):
    return "gemini-transcribe" if value == "gemini-35t" else value


SpeakerBackend = Annotated[Literal["nemotron3"] | None,
                           BeforeValidator(lambda v: None if v in ("diarizen", "sortformer") else v)]
AsrBackend = Literal["local", "qwen-asr", "mai2", "moss-pro", "gemini-transcribe", "moss-local", "scribe", "moss-diarization-aligner"]
AsrRowsBackend = Literal["mai2", "scribe", "gemini-transcribe"]


class TaskDefaults(BaseModel):
    """What the task form should start with, i.e. "what I picked last time".

    A subset of ``TaskRequest``, every field optional: absent means follow the
    code default, which is what lets a default still be improved later. Unknown
    fields are ignored rather than rejected -- this is program-written state,
    and a key left over from another version is not something a user can fix.

    ``split_length_scale`` is deliberately absent: it is a shared setting that
    the CLI reads too, so it lives in ``config.toml``. One key, one home.
    """

    model_config = ConfigDict(extra="ignore")

    model_name: str | None = None
    asr: Annotated[AsrBackend, BeforeValidator(_upgrade_asr)] | None = None
    asr_rows: Annotated[AsrRowsBackend, BeforeValidator(_upgrade_asr)] | None = None
    asr_aligner: Literal["auto", "on", "off"] | bool | None = None
    asr_repair: Literal["on", "off", "quota"] | None = None
    squeeze_repair: Literal["auto", "on", "off"] | None = None
    gap_fill: Literal["auto", "on", "off"] | None = None
    row_fill: Literal["on", "off"] | None = None
    song_rescue: Literal["auto", "on", "off"] | None = None
    moss_pro_paid: bool | None = None
    device: Literal["cuda", "cpu"] | None = None
    gpu_index: int | None = None
    gpu_name: str | None = None
    language: str | None = None
    gpu_tier: GpuTier | None = None
    gap_sec: float | None = Field(default=None, ge=0)
    separator_sample_rate: Literal[44100, 32000, 22050] | None = None
    separate: bool | None = None
    vad_silero_assist: bool | None = None
    qwen_verify: Literal["auto", "on", "off"] | None = None
    lang_redecode: Literal["auto", "on", "off"] | None = None
    asr_decode_batch: AsrDecodeBatch | None = None
    asr_context: Literal["off", "terms", "full"] | None = None
    word: bool | None = None
    asr_stabilize_profile: Literal[-1, 0, 1, 2] | None = None
    stage: PipelineStage | None = None
    llm_media: Literal["text", "audio", "video"] | None = None
    llm_correction_media: Literal["", "text", "audio", "video"] | None = None
    llm_planning_media: Literal["", "text", "audio", "video"] | None = None
    llm_retrieval: Literal["none", "local", "native"] | None = None
    llm_source: Literal["auto", "api", "agent", "manual"] | None = None
    llm_agent: LocalAgentTier | None = None
    llm_difficulty: LLMDifficulty | None = None
    llm_continuity: Literal["serial", "parallel"] | None = None
    llm_parallel_windows: int | None = Field(default=None, ge=1)
    llm_preset: str | None = Field(default=None, max_length=200)
    llm_preset_defaults: bool | None = None
    diarize: Literal["off", "acoustics", "judge-text", "judge-audio"] | None = None
    diarize_backend: SpeakerBackend = None
    diarize_max_speakers: int | None = Field(default=None, ge=1)
    ass: bool | None = None
    small_track_lanes: bool | None = None
    filler_tier: Literal["保留", "标准", "精简"] | None = None
    ass_palette: str | None = Field(default=None, pattern=r"^(#[0-9a-fA-F]{6}(,#[0-9a-fA-F]{6}){0,15})?$")
    speaker_tracks: Literal["off", "srt", "ass", "both"] | None = None
    llm_fast: Literal["auto", "on", "off"] | None = None
    llm_output_scale: float | None = Field(default=None, gt=0)
    llm_model: list[str] | None = None
    style: str | None = None
    style_mode: Literal["none", "read", "update"] | None = None
    download_video_source: bool | None = None
    knowledge: KnowledgeMode | None = None
    postprocess_profile: Literal[-1, 0, 1, 2, 3, 4] | None = None
    max_retries_per_window: int | None = Field(default=None, ge=0)
    max_replacements_per_window: int | None = Field(default=None, ge=0)
    resume: bool | None = None
    cleanup_intermediate: bool | None = None

    @model_serializer
    def _sparse(self) -> dict[str, object]:
        """Serialize the chosen fields only -- never an unset one as null.

        The front end spreads this object straight over the task request, so a
        `model_name: null` on the wire does not mean "unset", it *overwrites* a
        real default and the request stops validating. Doing it here rather
        than at each dump site is the point: every path out of the process
        (bootstrap payload, get_preferences, the file itself) is sparse by
        construction and no caller can forget the flag.
        """

        return {key: value for key, value in self.__dict__.items() if value is not None}


class Preferences(DesktopModel):
    """The front end's own persisted state.

    ``ui`` is stored verbatim: it is the renderer's business (theme, language,
    dismissed dialogs), and validating every new toggle here would be a schema
    treadmill for values the backend never interprets. ``task_defaults`` is
    validated, because it ends up as pipeline arguments.
    """

    ui: dict[str, object] = Field(default_factory=dict)
    task_defaults: TaskDefaults = Field(default_factory=TaskDefaults)


class SharedSettings(DesktopModel):
    """The half of the settings panel that writes ``config.toml``.

    ``None`` means "not set" -- the key is removed from the file and the code
    default applies again, which is also what keeps the file readable by hand.
    """

    split_length_scale: float | None = None


class ResourceInstallSnapshot(DesktopModel):
    resource_id: str
    resource_version: str
    state: Literal["queued", "running", "paused", "ready", "failed"]
    phase: Literal[
        "waiting",
        "downloading",
        "verifying",
        "extracting",
        "installing_python",
        "creating_environment",
        "installing_dependencies",
        "activating",
        "complete",
    ] = "waiting"
    message: str = ""
    downloaded: int = 0
    total: int = 0
    bytes_per_second: float = 0
    cache_path: str
    install_path: str
    logs: list[str] = Field(default_factory=list)
    # The full transcript on disk; `logs` above is only its tail.
    log_path: str = ""
    error: str = ""
    manual_download: dict[str, str] | None = None
    started_at: float
    updated_at: float


class UpdateInstallSnapshot(DesktopModel):
    version: str
    kind: Literal["app", "full"]
    state: Literal["queued", "running", "ready", "failed"]
    phase: Literal["waiting", "downloading", "installing", "complete"] = "waiting"
    message: str = ""
    downloaded: int = 0
    total: int = 0
    bytes_per_second: float = 0
    # An "app" update swaps the version pointer, so the running launcher keeps
    # its process and only needs a restart. A "full" update hands control to an
    # external updater that replaces this install, so Yanami Sub has to exit for it
    # to proceed -- a different ask of the user, hence two flags rather than one.
    restart_required: bool = False
    exit_required: bool = False
    error: str = ""
    started_at: float
    updated_at: float


class LinkFormat(DesktopModel):
    format_id: str = Field(pattern=r"^[A-Za-z0-9_.-]{1,80}$")
    container: Literal["mp4", "webm", "mkv"]


class TaskRequest(DesktopModel):
    input: str
    output: str | None = None
    # The CLI's --name: a bare stem that becomes out/<name>/<name>.srt. It names
    # a directory, so a separator would escape the tree -- hence the validator.
    # Blank keeps the derived name (source filename or video id).
    name: str = ""
    # Off by default: the run directory is what makes a rerun cheap (the
    # pipeline skips stages whose outputs exist) and what a later LLM pass reads.
    cleanup_intermediate: bool = False
    stage: PipelineStage = "raw-srt"
    model_name: str = "large-v3-turbo"
    # `None` = "not chosen", which is a different statement from "cuda" and has
    # to stay expressible: `--gpu-tier cpu` plus an explicit `--device cuda` is
    # a contradiction the CLI refuses, and a front end that always sends a
    # device would silently obey one half of it instead. The backend signature
    # supplies the default (README_DEV -> 开发原则: no second copy of it here).
    device: Literal["cuda", "cpu"] | None = None
    # Which CUDA card to use, when the machine has more than one. None lets
    # CUDA pick, which is what every single-GPU machine wants.
    gpu_index: int | None = None
    # The card that index meant when it was chosen. Indexes are positions, not
    # identities: swap the card in that slot and the index still resolves, so
    # without the name nothing would notice the task running on hardware the
    # user never picked.
    gpu_name: str = ""
    language: str | None = None
    # `auto` = ask the card. A tier names what CLASS of card this is, not a
    # cap on what a run may use, so the backend resolves it from the driver.
    gpu_tier: GpuTier = "auto"
    gap_sec: float = Field(default=0.3, ge=0)
    separator_sample_rate: Literal[44100, 32000, 22050] | None = None
    # None follows config.toml; False still produces the normalized vocal
    # artifact, but treats the input as an already-clean voice track.
    separate: bool | None = None
    vad_silero_assist: bool | None = None
    qwen_verify: Literal["auto", "on", "off"] = "auto"
    lang_redecode: Literal["auto", "on", "off"] = "auto"
    asr_decode_batch: AsrDecodeBatch = "auto"
    asr_context: Literal["off", "terms", "full"] = "terms"
    asr: Annotated[AsrBackend, BeforeValidator(_upgrade_asr)] = "local"
    asr_rows: Annotated[AsrRowsBackend, BeforeValidator(_upgrade_asr)] | None = None
    asr_aligner: Literal["auto", "on", "off"] | bool = "auto"
    asr_repair: Literal["on", "off", "quota"] = "on"
    squeeze_repair: Literal["auto", "on", "off"] = "auto"
    gap_fill: Literal["auto", "on", "off"] = "auto"
    row_fill: Literal["on", "off"] = "off"
    song_rescue: Literal["auto", "on", "off"] = "auto"
    gemini_transcribe_paid: bool = False
    side_track: str | None = None
    chat_condense: Literal["auto", "decisions", "llm", "literal"] = "auto"
    moss_pro_paid: bool = False
    word: bool = False
    asr_stabilize_profile: Literal[-1, 0, 1, 2] = 0
    diarize: Literal["off", "acoustics", "judge-text", "judge-audio"] = "off"
    diarize_backend: SpeakerBackend = None
    diarize_max_speakers: int | None = Field(default=None, ge=1)
    ass: bool = True
    small_track_lanes: bool = True
    filler_tier: Literal["保留", "标准", "精简"] | None = None
    allow_fish_repair: bool = False
    accept_flawed: bool = False
    asr_fallback: Literal["mai2", "scribe", "gemini-transcribe"] | None = None
    ass_palette: str = Field(default="", pattern=r"^(#[0-9a-fA-F]{6}(,#[0-9a-fA-F]{6}){0,15})?$")
    speaker_tracks: Literal["off", "srt", "ass", "both"] = "off"
    # None = follow config.toml, then the calibrated default. Set per task only
    # to override the shared setting for this one run.
    split_length_scale: float | None = Field(default=None, ge=0.6, le=1.6)
    # Orthogonal switch axes (docs/llm_harness_behavior.md); the old
    # llm_route/llm_level presets and enable_web_search retired with them.
    llm_media: Literal["text", "audio", "video"] = "audio"
    # Empty means inherit llm_media, exactly like the core CLI.
    llm_correction_media: Literal["", "text", "audio", "video"] = ""
    llm_planning_media: Literal["", "text", "audio", "video"] = ""
    llm_retrieval: Literal["none", "local", "native"] = "local"
    # Old manifests keep their explicit route. The desktop form opts into auto.
    llm_source: Literal["auto", "api", "agent", "manual"] = "manual"
    # Empty tries all detected Agents; a tier confines this one task (or batch)
    # to that CLI while retaining its own ordered model fallbacks.
    llm_agent: LocalAgentTier = ""
    llm_difficulty: LLMDifficulty = "intermediate"
    llm_continuity: Literal["serial", "parallel"] = "serial"
    llm_parallel_windows: int = Field(default=1, ge=1)
    llm_preset: str = Field(default="", max_length=200)
    llm_preset_defaults: bool = False
    llm_fast: Literal["auto", "on", "off"] = "auto"
    llm_output_scale: float = Field(default=1.0, gt=0)
    # Repeatable core ``--llm-model`` values. A bare id overrides every task
    # group; ``correction-text=...`` pins one group for this run only.
    llm_model: list[str] = Field(default_factory=list)
    llm_video: str | None = None
    extra_info: str = ""
    extra_style: str = ""
    task_summary: str = ""
    style: str | None = None
    style_mode: Literal["none", "read", "update"] | None = None
    download_video_source: bool = True
    link_format: LinkFormat | None = None
    # Default on: the knowledge base is what makes later tasks better, and it
    # only runs when the LLM stage does -- a plain transcription ignores it.
    knowledge: KnowledgeMode = "update"
    refined_srt: str | None = None
    postprocess_profile: Literal[-1, 0, 1, 2, 3, 4] = 0
    max_retries_per_window: int = Field(default=3, ge=0)
    max_replacements_per_window: int = Field(default=2, ge=0)
    resume: bool = True

    @model_serializer(mode="wrap")
    def serialize_task(self, handler):
        data = handler(self)
        if self.link_format is None:
            data.pop("link_format", None)
        if self.asr_rows is None:
            data.pop("asr_rows", None)
        return data

    @model_validator(mode="before")
    @classmethod
    def ignore_retired_programme_reference(cls, value: Any, info: ValidationInfo) -> Any:
        if isinstance(value, dict) and (info.context or {}).get("archive") and "ass" not in value:
            value = {"ass": False, "small_track_lanes": False, "filler_tier": "保留", **value}
            if "mai2" in (value.get("asr"), value.get("asr_rows")):
                value["asr_repair"] = "off"
        # Old history and resume requests still open, but cannot use this feature.
        if isinstance(value, dict) and "programme_reference" in value:
            return {key: item for key, item in value.items() if key != "programme_reference"}
        return value

    @field_validator("input")
    @classmethod
    def validate_input(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("input must not be blank")
        return normalized

    @model_validator(mode="after")
    def validate_related_options(self):
        if self.asr_fallback and (self.asr not in ("moss-pro", "qwen-asr") or not self.language or self.language == "auto"):
            raise ValueError("备用转写需指定语言并使用 MOSS Pro 或 Qwen ASR / Fallback requires an explicit language and MOSS Pro or Qwen ASR")
        if self.link_format and (not self.download_video_source or not self.input.lower().startswith(("http://", "https://"))):
            raise ValueError("视频格式只适用于保留视频源的链接任务 / A video format requires a link and keep-video enabled")
        if self.speaker_tracks != "off" and self.diarize == "off" and self.asr == "local":
            raise ValueError("分轨导出需要开启说话人分离 / Speaker exports require diarization")
        if self.asr == "moss-diarization-aligner" and self.asr_rows is None:
            raise ValueError("请选择混合转写的云端服务 / Choose a cloud source for hybrid transcription")
        if self.asr != "moss-diarization-aligner" and self.asr_rows is not None:
            raise ValueError("云端字幕来源仅用于混合转写 / Cloud ASR rows are only for hybrid transcription")
        return self

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            return ""
        if "/" in normalized or "\\" in normalized or normalized in {".", ".."}:
            raise ValueError("输出名称不能包含路径分隔符")
        return normalized

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = value.strip()
            return normalized or None
        return value

    @field_validator("side_track", "llm_video", "style", "refined_srt", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = value.strip()
            return normalized or None
        return value

    @field_validator("llm_model", mode="before")
    @classmethod
    def normalize_llm_model(cls, value: object) -> object:
        if value is None:
            return []
        if isinstance(value, str):
            value = value.splitlines()
        if not isinstance(value, (list, tuple)):
            raise ValueError("LLM model overrides must be a list of strings")
        normalized = [re.sub(r"(^|[=,])(gemini-(?:free|paid)-decision-)1(?=,|$)", r"\1\g<2>2", str(item).strip())
                      for item in value if str(item).strip()]
        if len(normalized) != len(set(normalized)):
            raise ValueError("LLM model overrides must not contain duplicate rows")
        return normalized

    @field_validator("llm_model")
    @classmethod
    def validate_llm_model(cls, value: list[str], info: ValidationInfo) -> list[str]:
        # A historical record describes what ran, not what may run today.
        # Still apply all structural validators; only live catalog validation
        # is deferred until resubmission. Otherwise removed targets erase history.
        if info.context and info.context.get("archive"):
            return value
        if not value:
            return value
        from finesub.llm.routing.model_routes import (
            TASK_GROUP_IDS,
            default_model_routes,
            parse_llm_model_args,
        )

        overlay = parse_llm_model_args(value)
        unknown_groups = sorted(set(overlay) - {"default", *TASK_GROUP_IDS})
        if unknown_groups:
            raise ValueError(
                "unknown LLM task group(s): " + ", ".join(unknown_groups)
            )
        routes = default_model_routes()
        known = set(routes.model_groups) | set(routes.targets)
        unknown_values = sorted(set(overlay.values()) - known)
        if unknown_values:
            raise ValueError(
                "unknown LLM model group or target(s): " + ", ".join(unknown_values)
            )
        return value


class KnowledgeCommandRequest(DesktopModel):
    command: Literal[
        "log",
        "show",
        "edit",
        "new",
        "retire",
        "revert",
        "restore",
        "refresh",
        "report",
        "phase-b",
        "candidates",
        "verify",
        "repair",
        "migrate-style",
        "ingest",
    ]
    args: list[str] = Field(default_factory=list, max_length=64)
    content: str = Field(default="", max_length=2_000_000)

    @field_validator("args")
    @classmethod
    def validate_args(cls, value: list[str]) -> list[str]:
        normalized = [str(item) for item in value]
        if any("\x00" in item or len(item) > 16_384 for item in normalized):
            raise ValueError("knowledge command argument is invalid")
        return normalized


class KnowledgeStructureRequest(DesktopModel):
    apply: bool = False
    draft_id: str = Field(default="", max_length=32)
    operation: Literal["split", "move"] = "split"
    entry: str = Field(default="", max_length=400)
    section: str = Field(default="", max_length=200)
    intro: str = Field(default="", max_length=2000)
    to_entry: str = Field(default="", max_length=400)
    target_section: str = Field(default="", max_length=200)
    expected_rev: int | None = Field(default=None, ge=0)


class KnowledgeShareCommandRequest(DesktopModel):
    command: Literal[
        "register",
        "mark",
        "unmark",
        "push",
        "status",
        "pull",
        "conflicts",
        "review",
    ]
    args: list[str] = Field(default_factory=list, max_length=64)

    @field_validator("args")
    @classmethod
    def validate_args(cls, value: list[str]) -> list[str]:
        return KnowledgeCommandRequest.validate_args(value)


class RefinedKnowledgeUpdateRequest(DesktopModel):
    task_id: str = Field(min_length=1, max_length=200)
    refined_srt: str = Field(min_length=1, max_length=32_768)
    source_srt: str = Field(default="", max_length=32_768)
    task_summary: str = Field(default="", max_length=20_000)
    llm_model: list[str] = Field(default_factory=list)
    apply: bool = False
    resume: bool = True

    @field_validator("task_id", "refined_srt")
    @classmethod
    def strip_required(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("value must not be blank")
        return normalized

    @field_validator("llm_model", mode="before")
    @classmethod
    def normalize_llm_model(cls, value: object) -> object:
        return TaskRequest.normalize_llm_model(value)

    @field_validator("llm_model")
    @classmethod
    def validate_llm_model(cls, value: list[str], info: ValidationInfo) -> list[str]:
        return TaskRequest.validate_llm_model(value, info)


class BilingualKnowledgeRequest(DesktopModel):
    source_srt: str = Field(min_length=1, max_length=32_768)
    refined_srt: str = Field(min_length=1, max_length=32_768)
    source_encoding: Literal["auto", "utf-8-sig", "utf-16", "gb18030", "cp932"] = "auto"
    refined_encoding: Literal["auto", "utf-8-sig", "utf-16", "gb18030", "cp932"] = "auto"
    subject: str = Field(default="", max_length=200)
    style_subject: str = Field(default="", max_length=200)
    prompt: str = Field(default="", max_length=20_000)
    request: TaskRequest
    execute: bool = False


class BatchItemRequest(TaskRequest):
    """One independently isolated item in a core scheduler run."""

    group: str = ""
    priority: int = 0

    @field_validator("group")
    @classmethod
    def normalize_group(cls, value: str) -> str:
        return value.strip()


class BatchWorkers(DesktopModel):
    download: int = Field(default=2, ge=1, le=8)
    asr: int = Field(default=1, ge=1, le=4)
    llm: int = Field(default=2, ge=1, le=8)


class BatchRequest(DesktopModel):
    items: list[BatchItemRequest] = Field(min_length=1, max_length=500)
    workers: BatchWorkers = Field(default_factory=BatchWorkers)
    asr_queue_size: int = Field(default=4, ge=1, le=32)
    retry_failed: int = Field(default=1, ge=0, le=10)

    def validate_shared_media(self) -> None:
        # One worker installs one model route for the entire batch. Preserve
        # each row's consent instead of applying the first row's modality to it.
        first = None
        labels = {"text": "纯文本", "audio": "音频", "video": "视频"}
        for index, item in enumerate(self.items, 1):
            if item.stage not in {"translated-srt", "final-srt"} or item.llm_preset_defaults:
                continue  # every row that follows the same preset inherits the same media
            media = item.llm_correction_media or item.llm_media
            if first is None:
                first = index, media
            elif first[1] != media:
                raise PydanticCustomError("mixed_batch_media", (
                    f"第 {first[0]} 项（{labels[first[1]]}）和第 {index} 项（{labels[media]}）的纠错翻译媒体不同。"
                    "请统一使用纯文本、音频或视频，或将它们分成不同批次。"
                    f" / Items {first[0]} ({first[1]}) and {index} ({media}) use different correction media. "
                    "Use the same media or run separate batches."
                ))

    @model_validator(mode="after")
    def unique_sources(self, info: ValidationInfo) -> "BatchRequest":
        seen: set[str] = set()
        devices: set[tuple[str | None, int | None, str]] = set()
        model_routes: set[tuple[str, ...]] = set()
        model_sources: set[str] = set()
        agent_tiers: set[str] = set()
        presets: set[tuple[str, bool]] = set()
        if len({item.gemini_transcribe_paid for item in self.items}) > 1:
            raise ValueError("批次内 Gemini 付费转写设置必须一致 / Use one Gemini payment policy per batch")
        moss_payment = {item.moss_pro_paid for item in self.items}
        if len(moss_payment) > 1:
            raise ValueError("同一批次须使用相同的 MOSS 付费许可 / Use the same MOSS payment choice in a batch")
        for item in self.items:
            source = batch_source_key(item.input)
            if source in seen:
                raise ValueError(f"batch source is listed twice: {item.input}")
            seen.add(source)
            devices.add((item.device, item.gpu_index, item.gpu_name))
            model_routes.add(tuple(item.llm_model))
            model_sources.add(item.llm_source)
            agent_tiers.add(item.llm_agent)
            presets.add((item.llm_preset, item.llm_preset_defaults))
        if len(devices) > 1:
            raise ValueError("all items in one batch must use the same processing device")
        if len(model_routes) > 1:
            raise ValueError("all items in one batch must use the same LLM model overrides")
        if len(model_sources) > 1:
            raise ValueError("all items in one batch must use the same model source")
        if len(agent_tiers) > 1:
            raise ValueError("all items in one batch must use the same selected Agent")
        if len(presets) > 1:
            raise ValueError("同一批次必须使用相同任务预设 / Batch items must use the same preset")
        if not (info.context or {}).get("archive"):
            self.validate_shared_media()
        return self


class BatchItemSnapshot(DesktopModel):
    activity: list[dict[str, Any]] = Field(default_factory=list)
    index: int
    input: str
    label: str
    state: Literal[
        "queued", "running", "done", "failed", "skipped", "dropped"
    ] = "queued"
    stage: str = ""
    error: str = ""
    correction_skipped: bool = False
    skip_reason: str = ""
    outputs: dict[str, str] = Field(default_factory=dict)


class BatchSnapshot(DesktopModel):
    batch_id: str
    state: Literal[
        "running", "completed", "failed", "cancelled", "interrupted"
    ]
    request: BatchRequest
    items: list[BatchItemSnapshot]
    created_at: float
    updated_at: float
    error: str = ""
    log_path: str = ""
    status_path: str = ""
