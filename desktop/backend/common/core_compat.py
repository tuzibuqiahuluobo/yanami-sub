"""Desktop call boundary and archival spellings; core owns routing/defaults."""

from __future__ import annotations

from typing import Any


def runtime_preferred() -> dict[str, str]:
    from finesub.llm.routing import model_routes
    # shortcut: 0.7 removed the public getter; mirror only the pinned core's overlay.
    return dict(model_routes._RUNTIME_PREFERRED)


def preset_defaults(preset_id: str = "") -> dict[str, Any]:
    from dataclasses import replace
    from finesub.llm.correction_request import resolve_switches
    from finesub.llm.routing.model_routes import default_model_routes

    routes = default_model_routes()
    if preset_id:
        if preset_id not in routes.presets:
            raise ValueError(f"未知任务预设 / Unknown task preset: {preset_id}")
        routes = replace(routes, active_preset_id=preset_id)
    switches = resolve_switches({}, routes=routes)
    return {
        "llm_media": switches.media, "llm_retrieval": switches.retrieval,
        "llm_difficulty": switches.difficulty, "llm_continuity": switches.continuity,
        "llm_parallel_windows": switches.parallel_windows, "knowledge": switches.knowledge,
    }


def effective_task_request(request: Any):
    if not getattr(request, "llm_preset_defaults", False):
        return request
    if not unified_llm_contract():
        raise ValueError("任务预设继承需要 FineSub 0.6.0 / Task presets require FineSub 0.6.0")
    return request.model_copy(update={**preset_defaults(request.llm_preset), "knowledge": request.knowledge,
        "llm_correction_media": "", "llm_planning_media": "", "llm_preset_defaults": False})


def unified_llm_contract() -> bool:
    # Inspect the contract, not installed package metadata: source checkouts
    # can override an older installed distribution on PYTHONPATH.
    from finesub.llm.routing.model_routes import TASK_GROUP_IDS

    return "planning-text" not in TASK_GROUP_IDS


def llm_call_options(request: Any, *, route: Any = None, knowledge: str | None = None) -> dict[str, Any]:
    request = effective_task_request(request)
    correction = route.correction_media if route is not None else request.llm_correction_media
    mode = request.knowledge if knowledge is None else knowledge
    options = {
        "llm_media": request.llm_media,
        "llm_retrieval": request.llm_retrieval,
        "llm_difficulty": request.llm_difficulty,
        "llm_continuity": request.llm_continuity,
        "llm_parallel_windows": request.llm_parallel_windows,
        "llm_output_scale": request.llm_output_scale,
        "knowledge": mode,
    }
    if unified_llm_contract():
        options["llm_media"] = correction or request.llm_media
        options["knowledge"] = "read" if mode == "collect" else mode
    else:
        options["llm_correction_media"] = correction
        options["llm_planning_media"] = route.planning_media if route is not None else request.llm_planning_media
        options["knowledge"] = "collect" if mode == "read" else mode
    return options


def validate_side_track(request: Any) -> None:
    if not request.side_track or request.stage not in {"translated-srt", "final-srt"}:
        return
    from finesub.llm.side_tracks import tracks
    if not tracks.usable(profile_for_request(request)):
        raise ValueError("旁轨仅支持高质量翻译 / Side tracks require Quality translation")
    try:
        content = tracks.load(request.side_track)
    except tracks.SideTrackError as exc:
        raise ValueError(f"请选择 FineSub 旁轨 JSON / Expected FineSub side-track JSON: {exc}") from exc
    if content.media_heard and request.diarize not in {"judge-text", "judge-audio"}:
        raise ValueError("旁轨包含节目声，请开启文字或音频裁判 / Audible media requires a speaker judge")


def speech_call_options(request: Any) -> dict[str, Any]:
    keys = ("ass", "small_track_lanes", "filler_tier", "asr_fallback", "accept_flawed", "diarize", "diarize_backend", "diarize_max_speakers", "speaker_tracks",
            "asr", "song_rescue", "asr_aligner", "asr_repair", "squeeze_repair", "gap_fill", "row_fill")
    if unified_llm_contract():
        options = {key: getattr(request, key) for key in keys}
        if "mai2" in (request.asr, request.asr_rows, request.asr_fallback) and not request.allow_fish_repair:
            options["asr_repair"] = "off"
        aligner = options["asr_aligner"]
        options["asr_aligner"] = ("on" if aligner else "off") if isinstance(aligner, bool) else aligner
        if request.asr == "moss-diarization-aligner":
            options["asr_rows"] = request.asr_rows
        return options
    if request.diarize != "off" or request.speaker_tracks != "off":
        raise ValueError("说话人功能需要 FineSub 0.6.0 / Diarization requires FineSub 0.6.0")
    return {}


def profile_for_request(request: Any):
    from finesub.llm.routing.profiles import resolve_profile

    options = llm_call_options(request)
    kwargs = {
        "media": options["llm_media"],
        "retrieval": options["llm_retrieval"],
        "difficulty": options["llm_difficulty"],
        "continuity": options["llm_continuity"],
        "output_scale": options["llm_output_scale"],
    }
    if not unified_llm_contract():
        kwargs["correction_media"] = options["llm_correction_media"]
        kwargs["planning_media"] = options["llm_planning_media"]
    return resolve_profile(**kwargs)


def check_retired_route_choices(request: Any) -> None:
    """An archived choice may be displayed, but never silently rebound."""
    if any(row.rsplit("=", 1)[-1].strip() in {"conversational-agent", "target:conversational-agent"}
           for row in request.llm_model):
        raise ValueError("桌面版已移除 Agent 协作，请在纠错翻译中选择普通 Agent 或 API。 / Agent cooperation was removed; choose a local CLI or an API.")
    if not unified_llm_contract():
        return
    if request.llm_source == "agent" and request.llm_agent == "LOCAL_WORKBUDDY":
        raise ValueError(
            "FineSub 0.6.0 已移除 WorkBuddy 桌面通道。请独立安装并登录 CodeBuddy CLI，"
            "再重新选择 Agent；旧路径和登录凭据不会自动复用。 / Select the independent CodeBuddy CLI."
        )
    for row in request.llm_model:
        group, sep, target = row.partition("=")
        if group in {"planning-mm", "planning-text", "search_judge"} or (
            (target if sep else group).startswith(("local-workbuddy-", "workbuddy-"))
        ):
            raise ValueError(
                f"旧模型路由 {row!r} 已退役，请在纠错翻译设置中重新选择；"
                "不会自动改用其他模型。 / Retired model route; choose a current route."
            )
