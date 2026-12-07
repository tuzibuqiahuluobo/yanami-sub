"""Desktop review drafts; FineSub remains the only knowledge write engine."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import uuid

from desktop.backend.common.models import TaskRequest
from desktop.backend.common.core_compat import effective_task_request
from desktop.backend.worker.knowledge_feedback import (
    book_refined_evidence, book_style_evidence, capture_materials, freeze_style_evidence, task_style, validate_style_scope,
)


def _save(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _path(root: Path, draft_id: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}", draft_id):
        raise ValueError("Invalid proposal ID / 无效的提案编号")
    return root.parent / "knowledge-proposals" / f"{draft_id}.json"


def _read_srt(path: str, encoding: str) -> tuple[list, str, str]:
    from finesub.subtitles.model import parse_srt

    source = Path(path).expanduser().resolve()
    if not source.is_file():
        raise ValueError(f"字幕文件不存在或无法访问，请重新选择 / Subtitle file missing or inaccessible: {source}")
    if source.suffix.lower() != ".srt" or source.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("请选择不超过 8 MB 的 SRT / Choose an SRT smaller than 8 MB")
    data = source.read_bytes()
    if encoding == "auto":
        encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    if encoding not in {"utf-8-sig", "utf-16", "gb18030", "cp932"}:
        raise ValueError("Unsupported subtitle encoding")
    try:
        segments = parse_srt(data.decode(encoding, errors="strict"))
    except UnicodeError as error:
        raise ValueError("字幕编码不匹配，请选择 GB18030 或 CP932 后重试 / Select the correct encoding") from error
    if not segments or len(segments) > 10000:
        raise ValueError("SRT must contain 1–10000 cues / 字幕条数必须为 1–10000")
    for row in segments:
        if row.end <= row.start or not row.text.strip() or "\ufffd" in row.text or "\x00" in row.text:
            raise ValueError(f"Invalid subtitle cue / 无效字幕：{row.index}")
    return segments, encoding, hashlib.sha256(data).hexdigest()


def inspect_pair(payload: dict) -> dict:
    original, source_encoding, source_hash = _read_srt(payload["source_srt"], payload.get("source_encoding", "auto"))
    refined, refined_encoding, refined_hash = _read_srt(payload["refined_srt"], payload.get("refined_encoding", "auto"))
    if len(original) != len(refined):
        raise ValueError(f"字幕条数不一致 / Cue counts differ: {len(original)} ≠ {len(refined)}")
    pairs = []
    for position, (left, right) in enumerate(zip(original, refined), 1):
        if (round(left.start * 1000), round(left.end * 1000)) != (round(right.start * 1000), round(right.end * 1000)):
            raise ValueError(f"第 {position} 条时间轴不一致 / Timing mismatch at cue {position}")
        pairs.append({"cue": position, "start_ms": round(left.start * 1000), "end_ms": round(left.end * 1000), "original": left.text, "refined": right.text})
    return {"count": len(pairs), "source_encoding": source_encoding, "refined_encoding": refined_encoding,
            "source_hash": source_hash, "refined_hash": refined_hash, "pairs": pairs}


@contextmanager
def _route(values: dict):
    from desktop.backend.worker.model_source import source_route
    from desktop.backend.worker.knowledge_main import _routing_override

    request = effective_task_request(TaskRequest.model_validate(values)).model_copy(update={"stage": "final-srt", "llm_media": "text", "llm_correction_media": "text", "llm_planning_media": "text"})
    with source_route(request) as route:
        if route.skip_reason:
            raise ValueError(f"没有可用模型 / No available model: {route.skip_reason}")
        with _routing_override(route.models):
            yield request, route


def _draft(root: Path, chunks: list[dict], metadata: dict) -> dict:
    from finesub.llm.knowledge.node.proposals import parse_model_proposals
    from finesub.llm.knowledge.node.repo import KnowledgeRepo

    if len({chunk["read_rev"] for chunk in chunks}) > 1:
        raise ValueError("生成期间知识库已变化，请重新生成 / Knowledge changed during generation")
    draft_id = uuid.uuid4().hex
    result = {**metadata, "draft_id": draft_id, "status": "generated", "chunks": chunks,
              "expected_rev": chunks[0]["read_rev"] if chunks else KnowledgeRepo.open(root).rev,
              "has_feedback_evidence": bool(metadata.get("refined_evidence")),
              "proposal_count": sum(len(parse_model_proposals(chunk["proposal_text"])) for chunk in chunks)}
    _save(_path(root, draft_id), result)
    # The renderer reviews text; frozen CSVs and bindings stay in the local
    # receipt, not in a potentially huge UI/debug payload.
    public = {key: value for key, value in result.items() if key not in {"refined_evidence", "evidence_task_id", "expected_rev"}}
    public["chunks"] = [{key: value for key, value in chunk.items() if key not in {"bindings", "style_evidence", "allow_categories"}} for chunk in chunks]
    return public


class CapturingClient:
    def __init__(self, client):
        self.client = client
        self.calls: list[dict] = []

    def __getattr__(self, key):
        return getattr(self.client, key)

    def complete(self, *args, **kwargs):
        result = self.client.complete(*args, **kwargs)
        extra = kwargs.get("agent_task_extras") or {}
        self.calls.append({"proposal_text": result.content, "bindings": extra.get("kb_handle_bindings", []),
                           "read_rev": int(extra["knowledge_identity"].split(":")[-1]),
                           "window": extra.get("kb_signal_window")})
        return result


def generate_refined(root: Path, payload: dict) -> dict:
    from finesub.llm.client import RoleClient
    from finesub.llm.knowledge.update import derive_task_paths, ensure_research_context_path, run_knowledge_update
    from finesub_bootstrap.artifacts import deliverable

    paths = derive_task_paths(payload["final_srt"])
    values = dict(payload.get("request") or {"input": payload["final_srt"], "llm_model": payload.get("llm_model", [])})
    original = deliverable(paths["final_srt"], "translated-srt") if values.get("stage") == "translated-srt" else paths["final_srt"]
    source = Path(payload.get("source_srt") or original)
    if not payload.get("source_srt") and not source.is_file() and payload.get("exported_srt"):
        source = Path(payload["exported_srt"])
    if not source.is_file():
        raise ValueError(
            "原任务字幕不存在或无法访问（不是你选择的精修文件）。请在“补选原任务字幕”中选择原任务导出的、未经精修的 SRT。 / "
            f"Original task subtitle missing; select the unedited exported SRT: {source}"
        )
    _read_srt(str(source), "auto")
    _read_srt(payload["refined_srt"], "auto")
    if not all(paths[role].is_file() for role in ("stable_json", "annotated_csv")):
        raise ValueError("缺少原任务的识别或纠错记录。请尝试用两份字幕走‘导入双语字幕’ / "
                         "Task evidence is missing. Use bilingual subtitle import with a matching pair.")
    if payload.get("llm_model"):
        values["llm_model"] = payload["llm_model"]
    with _route(values) as (request, route):
        paths["research_context"] = ensure_research_context_path(artifact_dir=paths["artifact_dir"],
            stem=paths["final_srt"].stem, run_dir=paths["final_srt"].parent)
        style_names, style_metadata = task_style(request, root, paths)
        # Exported names may differ; keep the original task's evidence/context siblings.
        paths["final_srt"] = source.resolve()
        materials = capture_materials(paths, payload["refined_srt"])
        client = CapturingClient(RoleClient())
        report = run_knowledge_update(final_srt=paths["final_srt"], refined_srt=payload["refined_srt"],
            stable_json=paths["stable_json"], annotated_csv=paths["annotated_csv"],
            artifact_dir=paths["artifact_dir"], research_context=paths["research_context"], task_id=payload["task_id"],
            task_summary=payload.get("task_summary", ""), knowledge_root=root, execute=True, apply=False,
            resume=payload.get("resume", True), client=client, difficulty=request.llm_difficulty,
            style_names=style_names)
        if capture_materials(paths, payload["refined_srt"])["fingerprint"] != materials["fingerprint"]:
            raise ValueError("生成期间字幕或任务材料已变化，请重新生成 / Task feedback materials changed")
        chunks = []
        for chunk in report.get("chunks", []):
            text = chunk.get("proposal_text")
            if not text:
                continue
            match = next((call for call in reversed(client.calls) if call["proposal_text"] == text and call["window"] == f"chunk-{chunk['chunk']}"), None)
            if match is None:
                raise RuntimeError("Cannot freeze proposal bindings")
            windows = [materials["windows"][window_id] for window_id in chunk["window_ids"]]
            frozen = {**match, "allow_categories": ["common", "streamer"] + (["style"] if style_names else [])}
            validate_style_scope(root, frozen, style_names)
            if materials["mode"] == "refined_aligned":
                frozen["style_evidence"] = freeze_style_evidence(root, match, windows, style_names)
            chunks.append(frozen)
        warnings = [*report.get("warnings", []), *([style_metadata["style_warning"]] if style_metadata.get("style_warning") else [])]
        return _draft(root, chunks, {"mode": report.get("mode"), "warnings": warnings,
            "skipped": report.get("skipped"), "source": route.source, "models": list(route.targets or request.llm_model),
            **style_metadata, "evidence_task_id": payload["task_id"],
            "refined_evidence": list(materials["windows"].values()) if materials["mode"] == "refined_aligned" else []})


def generate_pair(root: Path, payload: dict) -> dict:
    from finesub.llm.client import RoleClient
    from finesub.llm.knowledge.node.repo import KnowledgeRepo
    from finesub.llm.knowledge.node.render import HandleMap
    from finesub.llm.knowledge.node.repair import render_repair_prompt
    from finesub.llm.routing.config import SESSION_OUTPUT_MAX_TOKENS
    from finesub.llm.knowledge.node.proposals import parse_model_proposals
    from finesub.llm.knowledge.node.proposals import translate_model_proposals
    from finesub.llm.knowledge.node.envelope import Binding
    from finesub.llm.routing.config import LLMRole, planning_limits_for
    from finesub.llm.token_budget import HeuristicTokenCounter

    pair = inspect_pair(payload)
    values = dict(payload["request"])
    values["input"] = payload["source_srt"]
    with _route(values) as (request, route):
        repo = KnowledgeRepo.open(root)
        chunks = []
        counter = HeuristicTokenCounter()
        limit = planning_limits_for("knowledge", request.llm_difficulty).prompt_input_limit
        client = RoleClient()
        targets = list(dict.fromkeys(filter(None, [payload["subject"], payload.get("style_subject", "")])))
        for name in targets:
            target = repo.resolve_qualified(name)
            if target is None:
                raise ValueError(f"知识条目不存在 / Entry not found: {name}")
            pending = [pair["pairs"]]
            while pending:
                rows = pending.pop(0)
                handles = HandleMap()
                prompt = render_repair_prompt(repo, target.subject_id, handles=handles,
                    material=json.dumps({"evidence_kind": "human_aligned_subtitle_translation", "asr_evidence": False, "pairs": rows}, ensure_ascii=False),
                    user_prompt=payload.get("prompt", ""))
                if counter.count_text(prompt) > limit:
                    if len(rows) == 1:
                        raise ValueError("条目或单条字幕超出模型窗口 / Entry or cue exceeds model window")
                    middle = len(rows) // 2
                    pending[:0] = [rows[:middle], rows[middle:]]
                    continue
                rev = repo.rev
                response = client.complete(LLMRole.GENERAL_CAPABLE, [{"role": "user", "content": prompt}],
                    max_tokens=SESSION_OUTPUT_MAX_TOKENS, task_group="knowledge", difficulty=request.llm_difficulty,
                    agent_task_extras={"knowledge_root": str(root), "knowledge_identity": f"rev:{rev}",
                        "kb_tools": "propose", "kb_handle_bindings": handles.bindings(), "kb_signal_task": "desktop-bilingual"})
                # Ingest is one named entry, never an implicit rename/retirement or new subject.
                for proposal in parse_model_proposals(response.content):
                    if proposal.get("op") not in {"append_lines", "update", "add_item", "remove_item"}:
                        raise ValueError("导入提案包含不支持的操作，请重新生成 / Unsupported import operation")
                    entry = proposal.get("entry")
                    if entry and entry not in {target.key, name, next((key for key, value in handles.nodes.items() if value[0] == target.subject_id), "")}:
                        raise ValueError("提案超出所选条目 / Proposal exceeds selected entry")
                ops, _, _, _ = translate_model_proposals(parse_model_proposals(response.content), repo=repo,
                    knowledge_read_rev=rev, bindings=[Binding(**binding) for binding in handles.bindings()],
                    allow_categories=[target.category])
                for op in ops:
                    record = op.get("_meta", {}).get("record")
                    if record and (record.category, record.entry) != (target.category, target.key):
                        raise ValueError("提案超出所选条目 / Proposal exceeds selected entry")
                    if op.get("field") == "misheard":
                        raise ValueError("双语导入不能写入 ASR 误听证据 / Subtitle pairs cannot establish ASR errors")
                chunks.append({"proposal_text": response.content, "bindings": handles.bindings(), "read_rev": rev,
                    "allow_categories": [target.category], "subject": name})
        return _draft(root, chunks, {"mode": "bilingual_ingest", "count": pair["count"],
            "source_hash": pair["source_hash"], "refined_hash": pair["refined_hash"],
            "source": route.source, "models": list(route.targets or request.llm_model), "targets": targets,
            "warnings": ["双语文本是术语与表达风格材料，不是 ASR 误听证据 / Text pairs are not ASR error evidence"]})


def apply_draft(root: Path, draft_id: str) -> dict:
    from finesub.llm.knowledge.base import knowledge_write_lock
    from finesub.llm.knowledge.node.repo import KnowledgeRepo
    from finesub.llm.knowledge.node.render import HandleMap
    from finesub.llm.knowledge.node.proposals import apply_model_proposals

    path = _path(root, draft_id)
    with knowledge_write_lock(root) as locked:
        if not locked:
            raise ValueError("知识库正在写入，请稍后重试 / Knowledge base is busy")
        saved = json.loads(path.read_text(encoding="utf-8"))
        if "result" in saved:
            return {**saved["result"], "status": "already_applied"}
        repo = KnowledgeRepo.open(root)
        reports = saved.setdefault("apply_reports", [])
        expected = saved.get("expected_rev", saved["chunks"][0]["read_rev"] if saved["chunks"] else repo.rev)
        # A durable core revision identifies a commit even if the desktop exits before saving its receipt.
        next_index = len(reports)
        if next_index < len(saved["chunks"]):
            chunk = saved["chunks"][next_index]
            digest = hashlib.sha256(chunk["proposal_text"].encode()).hexdigest()
            recovered = [repo.store.revision(rev) for rev in range(expected + 1, repo.rev + 1)]
            if (len(recovered) == 1 and recovered[0].task_id == f"desktop-{draft_id}-{next_index}"
                    and recovered[0].note in {f"write:{digest}", f"proposal_text:{digest}"}):
                reports.append({"rev": recovered[0].rev, "recovered": True, "applied": [], "skipped": []})
                expected = repo.rev
        if repo.rev != expected:
            raise ValueError("知识库已变化，请重新生成提案 / Knowledge changed; regenerate the proposal")
        if saved.get("refined_evidence") and "refined_report" not in saved:
            saved["refined_report"] = book_refined_evidence(repo, saved)
            _save(path, saved)
        # A revision may have landed before its receipt. Evidence uses core
        # dedupe keys, so the same frozen response is safe to book on recovery.
        for index, report in enumerate(reports):
            if saved["chunks"][index].get("style_evidence") and "style_marks" not in report:
                report["style_marks"] = book_style_evidence(repo, saved["chunks"][index], saved["evidence_task_id"])
        for index in range(len(reports), len(saved["chunks"])):
            chunk = saved["chunks"][index]
            handles = HandleMap()
            handles.seed(chunk["bindings"])
            report = apply_model_proposals(chunk["proposal_text"], repo=repo, handles=handles,
                allow_categories=chunk["allow_categories"], task_id=f"desktop-{draft_id}-{index}",
                knowledge_read_rev=chunk["read_rev"], write_id=hashlib.sha256(chunk["proposal_text"].encode()).hexdigest()).to_dict()
            if chunk.get("style_evidence"):
                report["style_marks"] = book_style_evidence(repo, chunk, saved["evidence_task_id"])
            reports.append(report)
            saved["expected_rev"] = repo.rev
            _save(path, saved)
            if report.get("rolled_back"):
                break
        committed = sum(report.get("rev") is not None for report in reports)
        issues = sum(bool(report.get("rolled_back") or report.get("skipped") or report.get("conflicts")) for report in reports)
        evidence = saved.get("refined_report", {})
        evidence_count = evidence.get("confirmed", 0) + evidence.get("refuted", 0)
        evidence_count += sum(report.get("style_marks", {}).get("booked", 0) + report.get("style_marks", {}).get("duplicates", 0) for report in reports)
        evidence_errors = [row["error"] for row in [evidence, *(report.get("style_marks", {}) for report in reports)] if row.get("error")]
        result = {"draft_id": draft_id, "status": "partial" if committed and issues else "applied" if committed else "blocked" if issues else "evidence_only" if evidence_count else "no_change",
                  "committed_chunks": committed, "revision": repo.rev, "apply_reports": reports,
                  "refined_report": evidence, "warnings": [*saved.get("warnings", []), *evidence_errors]}
        saved["result"] = result
        _save(path, saved)
        return result
