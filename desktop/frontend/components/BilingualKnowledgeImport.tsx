"use client";

import { useEffect, useState } from "react";
import { saveUi, uiValue, workflowOptions } from "@/lib/preferences";
import { FolderOpen, ArrowRight, Check } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { KnowledgeSnapshot, TaskRequest, JobSnapshot, RefinedKnowledgeUpdateReport, RoutingSettings } from "@/lib/types";
import { useLanguage } from "./LanguageProvider";
import { SakugaText } from "./SakugaControls";
import { ConfirmDialog } from "./ConfirmDialog";
import { CustomSelect } from "./CustomSelect";

export function knowledgeOutcome(report: RefinedKnowledgeUpdateReport, zh: boolean, language: string = zh ? "zh" : "en"): string {
  const labels = language === "ja" ? {
    generated: "提案が生成され、ナレッジベースに書き込まれていません", applied: "提案が提出され、知識ベースが更新されました",
    partial: "一部変更のみの提出が完了しました。レポートをご覧ください。", blocked: "未送信の変更、競合またはエラーを確認してください。",
    no_change: "新しい変更はありません。知識ベースは変わりません。", already_applied: "この提案は処理され、再提出されません",
    evidence_only: "アイテムは変更されておらず、修正またはスタイルの証拠として記録されています",
  } : zh ? {
    generated: "提案已生成，尚未写入知识库", applied: "提案已提交，知识库已更新",
    partial: "仅部分修改提交成功，请查看报告", blocked: "修改未提交，请查看冲突或错误",
    no_change: "没有新增修改，知识库未变化", already_applied: "此提案已处理，不会重复提交",
    evidence_only: "条目未变化，已记录精修或风格证据",
  } : {
    generated: "Proposal generated; knowledge is unchanged", applied: "Proposal committed; knowledge updated",
    partial: "Only some changes committed; review the report", blocked: "Nothing committed; review conflicts or errors",
    no_change: "No new changes; knowledge is unchanged", already_applied: "Proposal already processed; no duplicate write",
    evidence_only: "Entries unchanged; refinement or style evidence recorded",
  };
  return report.status ? labels[report.status] : (language === "ja" ? "操作が完了しました。レポートを確認してください。" : zh ? "操作完成，请查看报告" : "Operation finished; review the report");
}

export function canApplyProposal(report: RefinedKnowledgeUpdateReport | null): boolean {
  return report?.status === "generated" && Boolean(report.draft_id && (report.proposal_count || report.has_feedback_evidence));
}

export function ProposalReview({ report }: { report: RefinedKnowledgeUpdateReport }) {
  const { language } = useLanguage();
  return <div className="knowledge-proposal-review" aria-live="polite">
    <strong>{knowledgeOutcome(report, language === "zh", language)}</strong>
    <p className="field-hint">{[report.source, ...(Array.isArray(report.models) ? report.models : [])].filter(Boolean).join(" · ")}</p>
    {(report.chunks || []).map((chunk, index) => <pre key={index}>{String((chunk as { proposal_text?: string }).proposal_text || "")}</pre>)}
    {report.warnings?.map((warning) => <p className="field-hint" key={warning}>{warning}</p>)}
    {report.status !== "generated" ? <pre>{JSON.stringify(report.apply_reports || report, null, 2)}</pre> : null}
  </div>;
}

export function BilingualKnowledgeImport({ snapshot, tasks, onApplied, routing }: {
  snapshot: KnowledgeSnapshot | null; tasks: JobSnapshot[]; onApplied: () => Promise<unknown>; routing?: RoutingSettings;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [values, setValues] = useState(() => ({ source_srt: "", refined_srt: "", subject: "", style_subject: "", prompt: "", task: "", ...workflowOptions("knowledgeImportOptions", { source_encoding: "auto", refined_encoding: "auto", llm_source: "auto", llm_agent: "", model: "" }) }));
  useEffect(() => {
    if (!uiValue("rememberLastSettings", true)) return;
    saveUi({ knowledgeImportOptions: { source_encoding: values.source_encoding, refined_encoding: values.refined_encoding, llm_source: values.llm_source, llm_agent: values.llm_agent, model: values.model } });
  }, [values.source_encoding, values.refined_encoding, values.llm_source, values.llm_agent, values.model]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inspection, setInspection] = useState<RefinedKnowledgeUpdateReport | null>(null);
  const [proposal, setProposal] = useState<RefinedKnowledgeUpdateReport | null>(null);
  const [confirm, setConfirm] = useState(false);
  const agentTiers = ["LOCAL_OPENCODE", "LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH", routing?.unified_llm_media ? "LOCAL_CODEBUDDY" : "LOCAL_WORKBUDDY"];
  const unsupportedAgent = !values.task && values.llm_source === "agent" && Boolean(values.llm_agent) && !agentTiers.includes(values.llm_agent);
  const update = (key: keyof typeof values, value: string) => { setValues((old) => ({ ...old, [key]: value })); setInspection(null); setProposal(null); setError(""); };
  const browse = async (key: "source_srt" | "refined_srt") => {
    try { const result = await desktopApi.selectSubtitleFile(); if (result.path) update(key, result.path); }
    catch (reason) { setError(String(reason)); }
  };
  const run = async (execute: boolean) => {
    if (execute && unsupportedAgent) return;
    setBusy(true); setError(""); setProposal(null);
    try {
      const inherited = tasks.find((task) => task.task_id === values.task)?.request;
      const request: Partial<TaskRequest> & { input: string } = inherited ? { ...inherited } : {
        input: values.source_srt, llm_source: values.llm_source as TaskRequest["llm_source"],
        llm_agent: values.llm_agent as TaskRequest["llm_agent"], llm_model: values.model.split(/[,，\n]/).map((id) => id.trim()).filter(Boolean),
      };
      const { source_srt, refined_srt, source_encoding, refined_encoding, subject, style_subject, prompt } = values;
      const report = await desktopApi.runBilingualKnowledgeUpdate({ source_srt, refined_srt, source_encoding, refined_encoding, subject, style_subject, prompt, request, execute });
      if (execute) setProposal(report); else setInspection(report);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    setConfirm(false); if (!proposal?.draft_id) return;
    setBusy(true); setError("");
    try { setProposal(await desktopApi.applyKnowledgeProposal(proposal.draft_id)); await onApplied(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <section className="primary-panel knowledge-bilingual">
    <div className="section-heading"><div><span className="eyebrow">SRT → {language === "ja" ? "知識の提案" : zh ? "知识提案" : "knowledge proposal"}</span><h2>{language === "ja" ? "人工的補修の字幕をインポート" : zh ? "导入人工精修双语字幕" : "Import aligned bilingual subtitles"}</h2><p>{language === "ja" ? "オリジナルのタスクや音声ビデオは必要ありません。タイムラインと完全に一致する原文と翻訳文を選択して、まずチェックして提案を作成してください。" : zh ? "不需要原任务或音视频。选择时间轴完全一致的原文与精修译文，先检查，再生成提案。" : "No original task or media required. Check matching original/refined timelines before generating a proposal."}</p></div></div>
    <ol className="knowledge-steps" aria-label={language === "ja" ? "2 言語学習のステップ" : zh ? "双语学习步骤" : "Bilingual learning steps"}><li>{language === "ja" ? "字幕を2つ選択" : zh ? "选择两份字幕" : "Choose both SRTs"}</li><li>{language === "ja" ? "タイムラインをチェック" : zh ? "检查时间轴" : "Check timelines"}</li><li>{language === "ja" ? "作成してレビューする" : zh ? "生成并审阅" : "Generate and review"}</li><li>{language === "ja" ? "書き込み確認" : zh ? "确认写入" : "Apply changes"}</li></ol>
    <fieldset disabled={busy} className="knowledge-form-grid">
      {(["source_srt", "refined_srt"] as const).map((key) => {
        const title = key === "source_srt" ? (language === "ja" ? "字幕(日本語など)" : zh ? "原文字幕（日文等）" : "Original subtitles") : (language === "ja" ? "人工的な翻訳文(中国語など)" : zh ? "人工精修译文（中文等）" : "Refined translation");
        const encodingKey = key === "source_srt" ? "source_encoding" : "refined_encoding";
        return <div className="field" key={key}><span>{title}</span><div className="knowledge-file-row"><SakugaText aria-label={title} value={values[key]} onChange={(event) => update(key, event.target.value)} placeholder=".srt" /><button type="button" className="button button-secondary" aria-label={`${language === "ja" ? "選択" : zh ? "选择" : "Choose"} ${title}`} onClick={() => void browse(key)}><FolderOpen size={16} /></button></div>
          <CustomSelect disabled={busy} ariaLabel={`${title} · ${language === "ja" ? "エンコーディング" : zh ? "编码" : "encoding"}`} value={values[encodingKey]} onChange={(value) => update(encodingKey, value)} options={["auto", "utf-8-sig", "utf-16", "gb18030", "cp932"].map((value) => ({ value, label: value === "auto" ? (language === "ja" ? "自動 (UTF-8 / BOM)" : zh ? "自动（UTF-8 / BOM）" : "Auto (UTF-8 / BOM)") : value.toUpperCase() }))} /></div>;
      })}
      <div className="field"><span>{language === "ja" ? "目的の知識項目" : zh ? "目标知识条目" : "Target entry"}</span><CustomSelect disabled={busy} ariaLabel={language === "ja" ? "目的の知識項目" : zh ? "目标知识条目" : "Target entry"} value={values.subject} onChange={(value) => update("subject", value)} options={[{ value: "", label: language === "ja" ? "作成するエントリを選択" : zh ? "选择已创建的条目" : "Choose an existing entry" }, ...(snapshot?.entries || []).map((entry) => ({ value: entry.qualified_name, label: entry.qualified_name }))]} /></div>
      <div className="field"><span>{language === "ja" ? "同時に色を学ぶ(オプション)" : zh ? "同时学习润色风格（可选）" : "Learn a style too (optional)"}</span><CustomSelect disabled={busy} ariaLabel={language === "ja" ? "色のスタイルを学ぶ" : zh ? "学习润色风格" : "Learn a style"} value={values.style_subject} onChange={(value) => update("style_subject", value)} options={[{ value: "", label: language === "ja" ? "スタイルを書き込みません" : zh ? "不写入风格" : "Do not update a style" }, ...(snapshot?.entries || []).filter((entry) => entry.category === "style").map((entry) => ({ value: entry.qualified_name, label: entry.key }))]} /></div>
      {!snapshot?.entries.length ? <p className="field-hint field-span-all">{language === "ja" ? "まだ知識項目がありません。項目ページに新しいターゲットを作成してから、提案を生成してください。" : zh ? "尚无知识条目。请先到“条目”页新建一个目标，再回来生成提案。" : "No entries yet. Create a target under Entries before generating a proposal."}</p> : null}
      <div className="field field-span-all"><span>{language === "ja" ? "継承タスクのモデル選択" : zh ? "继承任务的模型选择" : "Inherit task model selection"}</span><CustomSelect disabled={busy} ariaLabel={language === "ja" ? "継承タスクのモデル選択" : zh ? "继承任务的模型选择" : "Inherit task model selection"} value={values.task} onChange={(value) => update("task", value)} options={[{ value: "", label: language === "ja" ? "API / Agent を個別に選択する" : zh ? "单独选择 API / Agent" : "Select API / Agent independently" }, ...tasks.filter((task) => task.request && task.task_id).map((task) => ({ value: task.task_id!, label: `${task.request?.input.split(/[\\/]/).pop()} · ${task.task_id}` }))]} /></div>
      {!values.task ? <><div className="field"><span>{language === "ja" ? "モデルの選択" : zh ? "模型来源" : "Model source"}</span><CustomSelect disabled={busy} ariaLabel={language === "ja" ? "モデルの選択" : zh ? "模型来源" : "Model source"} value={values.llm_source} onChange={(value) => update("llm_source", value)} options={["auto", "api", "agent", "manual"].map((value) => ({ value, label: (language === "ja" ? { auto: "自動: API が優先されますが、それ以外の場合はローカル エージェントになります。", api: "API キー", agent: "ローカル Agent", manual: "モデル ID を手動で割り当てる" } : zh ? { auto: "自动：API 优先，否则本地 Agent", api: "API 密钥", agent: "本地 Agent", manual: "手动指定模型 ID" } : { auto: "Auto: API, then local Agent", api: "API keys", agent: "Local Agent", manual: "Choose model ID" })[value]! }))} /></div>
        {values.llm_source === "agent" ? <div className="field"><span>Agent</span><CustomSelect disabled={busy} ariaLabel="Agent" value={unsupportedAgent ? "" : values.llm_agent} onChange={(value) => update("llm_agent", value)} options={[{ value: "", label: language === "ja" ? "利用可能な順序で試す" : zh ? "按可用顺序尝试" : "Try available agents in order" }, ...agentTiers.map((value) => ({ value, label: value.replace("LOCAL_", "") }))]} /></div> : null}
        {values.llm_source === "manual" ? <label className="field"><span>{language === "ja" ? "モデル ID / knowledge=モデル ID" : zh ? "模型 ID / knowledge=模型 ID" : "Model ID / knowledge=model ID"}</span><SakugaText label={language === "ja" ? "モデル ID" : zh ? "模型 ID" : "Model ID"} value={values.model} onChange={(event) => update("model", event.target.value)} /></label> : null}</> : null}
      <label className="field field-span-all"><span>{language === "ja" ? "補足説明 (オプション)" : zh ? "补充说明（可选）" : "Notes (optional)"}</span><textarea value={values.prompt} onChange={(event) => update("prompt", event.target.value)} /></label>
    </fieldset>
    {unsupportedAgent ? <p role="alert" className="knowledge-error">{language === "ja" ? "最後に選択した Agent は現在のコアでは動作しません。再度選択してください。 課金対象の CodeBuddy に自動的に切り替えることはありません。" : zh ? "上次选择的 Agent 不适用于当前核心，请重新选择。不会自动切换到可能收费的 CodeBuddy。" : "The saved Agent is not supported by this core. Choose another; CodeBuddy will not be enabled automatically."}</p> : null}
    {error ? <p role="alert" className="knowledge-error">{error}</p> : null}
    <div className="knowledge-actions"><button type="button" className="button button-secondary" disabled={busy || !values.source_srt || !values.refined_srt} onClick={() => void run(false)}><Check size={15} />{language === "ja" ? "タイムラインのチェック (モデルを呼び出しません)" : zh ? "检查时间轴（不调用模型）" : "Check timelines (no model call)"}</button><button type="button" className="button button-secondary" disabled={busy || !inspection || !values.subject || unsupportedAgent} onClick={() => void run(true)}><ArrowRight size={15} />{language === "ja" ? "提案の作成 (モデルが呼び出されます)" : zh ? "生成提案（会调用模型）" : "Generate proposal (model call)"}</button><button type="button" className="button button-primary" disabled={busy || !canApplyProposal(proposal)} onClick={() => setConfirm(true)}>{language === "ja" ? "アプリのレビュー提案" : zh ? "应用已审阅提案" : "Apply reviewed proposal"}</button></div>
    <p className="field-hint" role="status">{!values.source_srt || !values.refined_srt ? (language === "ja" ? "次に、原文と精修翻訳の2つのSRTを選択します。" : zh ? "下一步：选择原文和精修译文两份 SRT。" : "Next: choose the original and refined SRT files.") : !inspection ? (language === "ja" ? "次のステップ:「タイムラインをチェック」をクリックします。この手順は、モデルを呼び出して、ナレッジベースに書き込まないでください。" : zh ? "下一步：点击“检查时间轴”。此步骤不调用模型、不写入知识库。" : "Next: check timelines. No model calls or knowledge writes.") : !values.subject ? (language === "ja" ? "次のステップ:書き出す対象知識項目を選択します。" : zh ? "下一步：选择要写入的目标知识条目。" : "Next: choose a target entry.") : !proposal ? (language === "ja" ? "次のステップ:提案を生成(モデルが呼び出されます)し、内容をレビューします。" : zh ? "下一步：生成提案（会调用模型），然后审阅内容。" : "Next: generate a proposal (model call), then review it.") : knowledgeOutcome(proposal, zh)}</p>
    {inspection ? <details className="knowledge-proposal-review" open><summary>{language === "ja" ? "字幕に一致する行数" : zh ? "已匹配字幕条数" : "Matched cues"}：{String(inspection.count)}</summary><pre>{JSON.stringify(inspection, null, 2)}</pre></details> : null}
    {proposal ? <ProposalReview report={proposal} /> : null}
    {busy ? <p role="status">{language === "ja" ? "処理中です。しばらくお待ちください..." : zh ? "正在处理，请稍候…" : "Working, please wait…"}</p> : null}
    <p className="field-hint">{language === "ja" ? "再利用可能な用語、翻訳、および表現の習慣のみを精製し、字幕全体をコピーせず、ASR の誤読の証拠として使用しません。提案ファイルは、モデルを再呼び出しすることなく、Knowledge-proposals に保存されます。" : zh ? "只提炼可复用术语、译名与表达习惯，不复制整份字幕，不作为 ASR 误听证据。提案文件保存在 knowledge-proposals，应用不会重新调用模型。" : "Extracts reusable terms and phrasing, not entire subtitles or ASR error evidence. Drafts are saved in knowledge-proposals; applying makes no model call."}</p>
    <ConfirmDialog config={{ id: "bilingual-apply", title: language === "ja" ? "この提案を提出?" : zh ? "提交这份提案？" : "Commit this proposal?", message: language === "ja" ? "選択した項目に現在のレビュー内容を書き込みます。変更または衝突が強制的に上書きされることはありません。" : zh ? "将按当前审阅的内容写入所选条目。已有变更或冲突不会被强行覆盖。" : "Writes the reviewed changes to the selected entries without forcing conflicts.", allowRemember: false }} open={confirm} onConfirm={() => void apply()} onCancel={() => setConfirm(false)} />
  </section>;
}
