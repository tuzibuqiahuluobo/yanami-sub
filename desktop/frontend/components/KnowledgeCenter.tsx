"use client";
import { KnowledgeSignals } from "./KnowledgeSignals";

import {
  BookOpenText,
  Download,
  FilePenLine,
  FolderOpen,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Upload,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { BridgeCallError, desktopApi } from "@/lib/bridge";
import { runInterfaceTransition } from "@/lib/viewTransition";
import { saveUi, uiValue } from "@/lib/preferences";
import type {
  JobSnapshot,
  KnowledgeEntryDocument,
  KnowledgeFeedback,
  KnowledgeMaintenanceCommand,
  KnowledgeShareCommand,
  KnowledgeSnapshot,
  KnowledgeTaskSource,
  TaskRequest,
  RefinedKnowledgeUpdateReport,
  RoutingSettings,
} from "@/lib/types";

import { useLanguage } from "./LanguageProvider";
import { SakugaButton, SakugaText } from "./SakugaControls";
import { useToast } from "./ToastProvider";
import { ConfirmDialog } from "./ConfirmDialog";
import { KnowledgeStructure } from "./KnowledgeStructure";
import { KnowledgeDocument } from "./KnowledgeDocument";
import { KnowledgeRecovery } from "./KnowledgeRecovery";
import { CoreToolsPanel } from "./CoreToolsPanel";
import { KnowledgeFileExchange } from "./KnowledgeFileExchange";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { BilingualKnowledgeImport, ProposalReview, canApplyProposal, knowledgeOutcome } from "./BilingualKnowledgeImport";


type KnowledgeTab = "library" | "feedback" | "maintenance" | "sharing";

interface KnowledgeCenterProps {
  tasks: JobSnapshot[];
  routing?: RoutingSettings;
}

type CompletedKnowledgeTask = JobSnapshot & {
  task_id: string;
  request: TaskRequest & { output: string };
};

const ENTRY_TYPES = ["游戏", "动画", "社区", "其他"] as const;


function errorMessage(error: unknown): string {
  if (error instanceof BridgeCallError || error instanceof Error) {
    return error.message;
  }
  return String(error);
}


function isCompletedKnowledgeTask(task: JobSnapshot): task is CompletedKnowledgeTask {
  return (
    task.state === "completed" &&
    typeof task.task_id === "string" &&
    typeof task.request?.output === "string" &&
    task.request.output.length > 0
  );
}


function taskLabel(task: CompletedKnowledgeTask): string {
  const source = task.request.input.split(/[\\/]/).pop() || task.request.input;
  return `${source} · ${task.task_id}`;
}


export function KnowledgeCenter({ tasks, routing }: KnowledgeCenterProps) {
  const { t, language } = useLanguage();
  const { showSuccess } = useToast();
  const [tab, setTab] = useState<KnowledgeTab>(() => uiValue("rememberLastSettings", true) ? uiValue<KnowledgeTab>("knowledgeTab", "library") : "library");
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | null>(null);
  const [document, setDocument] = useState<KnowledgeEntryDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [selectedName, setSelectedName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [output, setOutput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState(() => uiValue("rememberLastSettings", true) ? uiValue("knowledgeCategory", "all") : "all");
  useEffect(() => { if (uiValue("rememberLastSettings", true)) saveUi({ knowledgeTab: tab, knowledgeCategory: category }); }, [tab, category]);
  const selectTab = (next: KnowledgeTab) => {
    if (next === tab || busy) return;
    setError(""); setOutput("");
    if (next === "feedback") setBatchOffset(0);
    runInterfaceTransition(() => setTab(next));
  };

  const [newEntry, setNewEntry] = useState({
    category: "common",
    key: "",
    intro: "",
    entryType: "其他",
    aliases: "",
  });
  const [showCreate, setShowCreate] = useState(false);

  const [batchSources, setBatchSources] = useState<KnowledgeTaskSource[]>([]);
  const [batchOffset, setBatchOffset] = useState(0);
  const [batchReload, setBatchReload] = useState(0);
  const [batchMore, setBatchMore] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchSourceError, setBatchSourceError] = useState("");
  const completedTasks = useMemo(() => [
    ...tasks.filter(isCompletedKnowledgeTask).map((task) => ({
      task_id: task.task_id, label: taskLabel(task),
      subtitle: task.outputs?.finalSrt || task.outputs?.translatedSrt || task.request.output,
    })),
    ...batchSources.map((task) => ({ ...task, label: `${t.knowledge.feedback.batchItem} · ${task.label}` })),
  ], [tasks, batchSources, t.knowledge.feedback.batchItem]);
  const [feedbackTaskId, setFeedbackTaskId] = useState("");
  const [feedback, setFeedback] = useState<KnowledgeFeedback | null>(null);
  const [refinedPath, setRefinedPath] = useState("");
  const [sourcePath, setSourcePath] = useState("");
  const [refinedError, setRefinedError] = useState("");
  const [feedbackError, setFeedbackError] = useState("");
  const [refinedProposal, setRefinedProposal] = useState<RefinedKnowledgeUpdateReport | null>(null);
  const [confirmation, setConfirmation] = useState<{ message: string; action: () => void } | null>(null);
  const confirmAction = (message: string, action: () => void) => setConfirmation({ message, action });

  useEffect(() => {
    if (tab !== "feedback") return;
    let active = true;
    setBatchLoading(true);
    setBatchSourceError("");
    void desktopApi.listBatchKnowledgeSources(batchOffset).then(({ items, has_more }) => {
      if (!active) return;
      setBatchSources(current => batchOffset === 0 ? items : [...current, ...items]);
      setBatchMore(has_more);
    }).catch(reason => { if (active) setBatchSourceError(errorMessage(reason)); })
      .finally(() => { if (active) setBatchLoading(false); });
    return () => { active = false; };
  }, [tab, batchOffset, batchReload]);
  useEffect(() => {
    setFeedbackTaskId(current => completedTasks.some(task => task.task_id === current) ? current : completedTasks[0]?.task_id || "");
  }, [completedTasks]);
  useEffect(() => { setRefinedProposal(null); setRefinedError(""); }, [refinedPath, sourcePath, feedbackTaskId]);
  useEffect(() => { setSourcePath(""); setRefinedPath(""); setFeedback(null); setFeedbackError(""); }, [feedbackTaskId]);

  const [candidateReason, setCandidateReason] = useState("");
  const [restoreId, setRestoreId] = useState("");
  const [ingest, setIngest] = useState({ subject: "", material: "", prompt: "" });

  const [remote, setRemote] = useState("");
  const remoteArgs = remote.trim() ? ["--remote", remote.trim()] : [];
  const [shareKinds, setShareKinds] = useState("");
  const [shareMatch, setShareMatch] = useState("");
  const [queueId, setQueueId] = useState("");
  const [conflictReason, setConflictReason] = useState("");
  const [maintainer, setMaintainer] = useState({ token: "", queueId: "", override: "" });

  const loadSnapshot = async (keepSelection = true) => {
    setError("");
    const next = await desktopApi.getKnowledgeSnapshot();
    setSnapshot(next);
    if (!keepSelection || !next.entries.some((entry) => entry.qualified_name === selectedName)) {
      setSelectedName(next.entries[0]?.qualified_name || "");
      setDocument(null);
      setDraft("");
    }
    return next;
  };

  useEffect(() => {
    let active = true;
    void desktopApi.getKnowledgeSnapshot()
      .then((next) => {
        if (!active) return;
        setSnapshot(next);
        setSelectedName(next.entries[0]?.qualified_name || "");
        setRemote(next.registered_remotes[0] || "");
      })
      .catch((reason) => active && setError(errorMessage(reason)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedName) {
      setDocument(null);
      setDraft("");
      return;
    }
    let active = true;
    void desktopApi.getKnowledgeEntry(selectedName)
      .then((next) => {
        if (!active) return;
        setDocument(next);
        setDraft(next.text);
      })
      .catch((reason) => active && setError(errorMessage(reason)));
    return () => {
      active = false;
    };
  }, [selectedName]);

  const visibleEntries = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (snapshot?.entries || []).filter((entry) => {
      if (category !== "all" && entry.category !== category) return false;
      if (!needle) return true;
      return [entry.key, entry.qualified_name, entry.intro, ...entry.aliases]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [snapshot, search, category]);

  const runMaintenance = async (
    command: KnowledgeMaintenanceCommand,
    args: string[] = [],
    content = "",
  ) => {
    setBusy(true);
    setError("");
    try {
      const result = await desktopApi.runKnowledgeMaintenance({ command, args, content });
      setOutput(result.output || `${command}: OK`);
      if (command === "report") return result;
      await loadSnapshot();
      if (selectedName && command === "edit") {
        const next = await desktopApi.getKnowledgeEntry(selectedName);
        setDocument(next);
        setDraft(next.text);
      }
      showSuccess(language === "ja" ? "操作完了、結果の書き込みはレポートをご覧ください" : language === "zh" ? "操作完成，写入结果请查看报告" : "Operation finished; review the report for write results", `knowledge-maintenance-${command}`);
      return result;
    } catch (reason) {
      setError(errorMessage(reason));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runShare = async (command: KnowledgeShareCommand, args: string[] = []) => {
    setBusy(true);
    setError("");
    try {
      const result = await desktopApi.runKnowledgeShare({ command, args });
      setOutput(result.output || `share ${command}: OK`);
      await loadSnapshot();
      showSuccess(language === "ja" ? "共有操作が完了しました。レポートを確認してください。" : language === "zh" ? "共享操作已完成，请查看报告" : "Sharing operation finished; review the report", `knowledge-share-${command}`);
      return result;
    } catch (reason) {
      const raw = errorMessage(reason);
      const hint = /not registered/i.test(raw)
        ? (language === "ja" ? "「初回投稿:登録」をクリックし、再度投稿してください。" : language === "zh" ? "请先点击“首次投稿：注册”，再提交。" : "Register once before submitting.")
        : /no .*shareable|no .*marked|nothing to push/i.test(raw)
          ? (language === "ja" ? "項目を選択して「共有できるマーク」を付けてください。" : language === "zh" ? "请先选择条目并“标记可共享”。" : "Choose an entry and mark it shareable first.")
          : ["register", "pull", "push", "status"].includes(command)
            ? (language === "ja" ? "アドレスとネットワークを確認してください。デフォルトのコミュニティは、後で再試行するか、ローカルファイルと交換することができます。再試行のために知識ベースを空にしないでください。" : language === "zh" ? "请检查地址与网络；默认社区不可用时可稍后重试，或先用本地文件交换。请勿为重试而清空知识库。" : "Check the address and connection. If the community is unavailable, retry later or exchange a local file. Do not clear your library to retry.") : "";
      setError(hint ? `${hint}\n${raw}` : raw);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const createEntry = async () => {
    const args = [newEntry.category, newEntry.key.trim(), "--intro", newEntry.intro.trim()];
    if (newEntry.category === "common") args.push("--type", newEntry.entryType);
    for (const alias of newEntry.aliases.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean)) {
      args.push("--alias", alias);
    }
    const result = await runMaintenance("new", args);
    if (result) {
      const qualified = `${newEntry.category}/${newEntry.key.trim()}`;
      setSelectedName(qualified);
      setNewEntry({ category: "common", key: "", intro: "", entryType: "其他", aliases: "" });
      setShowCreate(false);
    }
  };

  const selectedTask = completedTasks.find((task) => task.task_id === feedbackTaskId);

  const loadFeedback = async () => {
    if (!feedbackTaskId) return;
    setBusy(true);
    setFeedbackError("");
    try {
      setFeedback(await desktopApi.getTaskKnowledgeFeedback(feedbackTaskId));
    } catch (reason) {
      setFeedbackError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const chooseFile = async (target: "refined" | "source" | "material") => {
    try {
      const chosen = await desktopApi.selectSubtitleFile();
      if (!chosen.path) return;
      if (target === "refined") setRefinedPath(chosen.path);
      else if (target === "source") setSourcePath(chosen.path);
      else setIngest((current) => ({ ...current, material: chosen.path || "" }));
    } catch (reason) {
      if (target === "material") setError(errorMessage(reason));
      else setRefinedError(errorMessage(reason));
    }
  };

  const applyRefined = async (apply: boolean) => {
    if (!selectedTask || !refinedPath.trim()) return;
    if (apply && !refinedProposal?.draft_id) return;
    if (!apply) setRefinedProposal(null);
    setBusy(true);
    setRefinedError("");
    try {
      const report = apply && refinedProposal?.draft_id ? await desktopApi.applyKnowledgeProposal(refinedProposal.draft_id) : await desktopApi.runRefinedKnowledgeUpdate({
        task_id: selectedTask.task_id,
        refined_srt: refinedPath.trim(),
        source_srt: sourcePath.trim(),
        apply: false,
        resume: true,
      });
      setRefinedProposal(report);
      setOutput(JSON.stringify(report, null, 2));
      await loadSnapshot();
      if (report.status === "applied" || report.status === "generated" || report.status === "evidence_only") showSuccess(knowledgeOutcome(report, language === "zh", language), "knowledge-refined-update");
    } catch (reason) {
      setRefinedError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: KnowledgeTab; label: string; icon: typeof BookOpenText }> = [
    { id: "library", label: t.knowledge.tabs.library, icon: BookOpenText },
    { id: "feedback", label: t.knowledge.tabs.feedback, icon: FilePenLine },
    { id: "maintenance", label: t.knowledge.tabs.maintenance, icon: Wrench },
    { id: "sharing", label: t.knowledge.tabs.sharing, icon: Share2 },
  ];

  return (
    <div className="page page-knowledge">
      <header className="page-header knowledge-header">
        <div>
          <h1>{t.knowledge.title}</h1>
          <p>{t.knowledge.description}</p>
        </div>
        <div className="knowledge-header-actions">
          {loading ? (
            <span className="knowledge-revision">{t.knowledge.loading}</span>
          ) : snapshot ? (
            <span className="knowledge-revision">{`rev ${snapshot.revision}`}</span>
          ) : null}
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => {
            if (tab === "feedback") { setBatchOffset(0); setBatchReload(current => current + 1); }
            void loadSnapshot();
          }}>
            <RefreshCw size={15} />
            {t.knowledge.refresh}
          </button>
          <button type="button" className="button button-secondary" onClick={() => void desktopApi.openKnowledgeDirectory()}>
            <FolderOpen size={15} />
            {t.knowledge.openFolder}
          </button>
        </div>
      </header>

      <div className="knowledge-tabs" role="tablist" aria-label={t.knowledge.tabs.aria}>
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={tab === item.id ? "is-active" : ""}
              role="tab"
              aria-selected={tab === item.id}
              disabled={busy}
              onClick={() => selectTab(item.id)}
            >
              <Icon size={15} />
              {item.label}
            </button>
          );
        })}
      </div>

      <aside className="knowledge-guide" aria-label={language === "ja" ? "操作ガイド" : language === "zh" ? "操作指南" : "Workflow guide"}>
        <strong>{language === "ja" ? ({ library: "繰り返し使用される用語、翻訳、字幕のスタイルを管理します", feedback: "字幕を手作業で再利用可能な知識に変える", maintenance: "ナレッジベース問題を調査したり、以前の内容を復元したりします。", sharing: "コミュニティと知識を交換し、地域の独立性に影響を与えない" }[tab]) : language === "zh" ? ({ library: "管理会反复用到的术语、译名和字幕风格", feedback: "把人工修订的字幕变成可复用知识", maintenance: "排查知识库问题，或找回之前的内容", sharing: "与社区交换知识；不影响本地独立使用" }[tab]) : ({ library: "Manage reusable terms, names and subtitle styles", feedback: "Learn reusable knowledge from refined subtitles", maintenance: "Check the store or restore earlier content", sharing: "Exchange knowledge with a community server" }[tab])}</strong>
        <p>{language === "ja" ? ({ library: "左側の項目を読み取ります。変更時に「原文の編集」を展開して保存する必要があります。「確認と復元」で無効にできます。新しいタスクの「ナレッジベース」オプションを使用すると、コンテンツの読み取りや更新ができます。", feedback: "2 つのタイムラインのみの字幕。「ダブルキャプションインポート」は、元のタスクを必要としません。このアプリのオリジナルのタスクがある場合は、タスクを選択し、字幕をリマスターできます。どちらの方法でも、提案されてから再度書き込みます。選択したモデルが生成され、同じ提案が再度モデルを呼び出すことはありません。", maintenance: "キャッシュの再構築と確実性の移行は、モデルを呼び出しません。他のツールの「表示プラン」は、作業範囲のみを示します。「推奨事項を生成する」呼び出しモデルが、書き込みを行わない場合、「モデルを生成して書き込みます」は、モデルを呼び出して知識ベースを更新します。プレビュー案は適用されません。", sharing: "友達へ:サーバーが不要、ローカルファイルで送信。コミュニティの知識を取得または貢献する。「ネットワークコミュニティ」のデフォルトアドレスが組み込まれています。オプションとして共有し、本文のプライバシーを確認してください。" }[tab]) : language === "zh" ? ({ library: "先选择左侧条目阅读；需要修改时展开“编辑原文”并保存。停用可在“检查与恢复”中撤销。新建任务的“知识库”选项决定是否读取或更新这些内容。", feedback: "只有两份时间轴一致的字幕？使用“双语字幕导入”，不需要原任务。若有本应用的原任务，可选择任务并导入精修字幕。两种方式都先生成提案，审阅后再写入。生成会调用所选模型，应用同一提案不再次调用模型。", maintenance: "重建缓存和确定性迁移不调用模型。其他工具的“查看计划”只展示工作范围；“生成建议”调用模型但不写入，“生成并写入”会调用模型并更新知识库。它们不是应用同一份预览提案。", sharing: "发给朋友：用下方“本地文件交换”，无需服务器。获取或贡献社区知识：用“联网社区”，默认地址已内置。共享为可选功能，发出前请核对正文隐私。" }[tab]) : ({ library: "Choose an entry to read it. Expand Edit source to make changes, then save. Retired entries can be restored under Check & restore. Each task controls whether this knowledge is read or updated.", feedback: "Two matching subtitle files need no original task: use bilingual import. For an existing app task, import a refined SRT below. Generate a proposal first, review it, then apply that exact proposal without another model call.", maintenance: "Cache rebuilding and deterministic migration make no model calls. View plan shows scope only; Generate suggestions calls models without writing; Generate & write calls models and changes the store. These are separate runs, not application of the same preview proposal.", sharing: "Send to a friend with Local file exchange; no server is needed. Receive or contribute knowledge with Online community; its default address is built in. Sharing is optional. Review text for private content before sending." }[tab])}</p>
      </aside>

      {error ? <div className="inline-error knowledge-error" role="alert">{error}</div> : null}
      {loading ? <div className="primary-panel knowledge-loading">{t.knowledge.loading}</div> : null}

      {!loading && tab === "library" ? (
        <div className="knowledge-library">
          <aside className="primary-panel knowledge-browser">
            <div className="knowledge-browser-tools">
              <label className="knowledge-search">
                <Search size={15} aria-hidden="true" />
                <SakugaText label={t.knowledge.search} type="search" name="knowledge-search" value={search} placeholder={t.knowledge.search} onChange={(event) => setSearch(event.target.value)} />
              </label>
              <CustomSelect value={category} onChange={setCategory} ariaLabel={t.knowledge.category}
                options={["all", "streamer", "common", "style"].map((value) => ({ value, label: t.knowledge.categories[value as keyof typeof t.knowledge.categories] }))} />
              <div className="knowledge-entry-count" role="status">
                {t.knowledge.entryCount.replace("{count}", String(visibleEntries.length))}
              </div>
            </div>
            <div className="knowledge-entry-list">
              {visibleEntries.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={selectedName === entry.qualified_name ? "is-active" : ""}
                  disabled={busy}
                  onClick={() => {
                    if (selectedName === entry.qualified_name) { setShowCreate(false); return; }
                    const select = () => { setSelectedName(entry.qualified_name); setShowCreate(false); };
                    if (document && draft !== document.text) confirmAction(language === "ja" ? "未保存の変更を破棄して、別の項目に切り替えますか？" : language === "zh" ? "当前条目有未保存的修改，切换后将丢弃这些修改。继续切换？" : "This entry has unsaved changes. Switching discards them. Continue?", select);
                    else select();
                  }}
                >
                  <span>
                    <strong>{entry.key}</strong>
                    <small>{t.knowledge.categories[entry.category as "streamer" | "common" | "style"] || entry.category}</small>
                  </span>
                  <span className={`knowledge-visibility is-${entry.visibility}`}>
                    {entry.visibility === "shareable" ? t.knowledge.shareable : t.knowledge.local}
                  </span>
                </button>
              ))}
              {!visibleEntries.length ? <p className="empty-copy">{t.knowledge.empty}</p> : null}
            </div>
            <button type="button" className="button button-secondary knowledge-create-toggle" onClick={() => setShowCreate((value) => !value)}>
              <Plus size={15} />
              {t.knowledge.create.title}
            </button>
          </aside>

          <section className="primary-panel knowledge-editor">
            {showCreate ? (
              <div className="knowledge-create-form">
                <div className="section-heading">
                  <div>
                    <h2><FieldHelp label={t.knowledge.create.title} hint={t.knowledge.create.hint} /></h2>
                  </div>
                </div>
                <div className="knowledge-form-grid">
                  <div className="field">
                    <span>{t.knowledge.category}</span>
                    <CustomSelect value={newEntry.category} ariaLabel={t.knowledge.category} onChange={(value) => setNewEntry((current) => ({ ...current, category: value }))}
                      options={["streamer", "common", "style"].map((value) => ({ value, label: t.knowledge.categories[value as "streamer" | "common" | "style"] }))} />
                  </div>
                  <label className="field">
                    <span>{t.knowledge.create.key}{language === "ja" ? "(必須です)" : language === "en" ? " (required)" : "（必填）"}</span>
                    <input required value={newEntry.key} onChange={(event) => setNewEntry((current) => ({ ...current, key: event.target.value }))} />
                  </label>
                  {newEntry.category === "common" ? (
                    <div className="field">
                      <span>{t.knowledge.create.type}</span>
                      <CustomSelect value={newEntry.entryType} ariaLabel={t.knowledge.create.type} onChange={(value) => setNewEntry((current) => ({ ...current, entryType: value }))}
                        options={ENTRY_TYPES.map((value) => ({ value, label: t.knowledge.entryTypes[value] }))} />
                    </div>
                  ) : null}
                  <label className="field">
                    <span>{t.knowledge.create.aliases}</span>
                    <SakugaText label={t.knowledge.create.aliasesPlaceholder} value={newEntry.aliases} placeholder={t.knowledge.create.aliasesPlaceholder} onChange={(event) => setNewEntry((current) => ({ ...current, aliases: event.target.value }))} />
                  </label>
                  <label className="field field-span-all">
                    <span>{t.knowledge.create.intro}{language === "ja" ? "(必須です)" : language === "en" ? " (required)" : "（必填）"}</span>
                    <textarea required rows={3} value={newEntry.intro} onChange={(event) => setNewEntry((current) => ({ ...current, intro: event.target.value }))} />
                  </label>
                </div>
                <div className="knowledge-actions">
                  <button type="button" className="button button-secondary" onClick={() => setShowCreate(false)}>{t.knowledge.cancel}</button>
                  <button type="button" className="button button-primary" disabled={busy || !newEntry.key.trim() || !newEntry.intro.trim()} onClick={() => void createEntry()}>
                    <Plus size={15} />
                    {t.knowledge.create.action}
                  </button>
                </div>
              </div>
            ) : document ? (
              <>
                <div className="section-heading knowledge-editor-heading">
                  <div>
                    <span className="section-kicker">{t.knowledge.categories[document.category as "common" | "streamer" | "style"] || document.category} · rev {document.valid_from_rev}</span>
                    <h2>{document.key}</h2>
                    <p>{document.qualified_name}</p>
                  </div>
                  <div className="knowledge-actions">
                    <button
                      type="button"
                      className="button button-secondary button-danger-text"
                      disabled={busy}
                      onClick={() => {
                        confirmAction(`${document.key}\n\n${t.knowledge.editor.retireConfirm}`, () => {
                          void runMaintenance("retire", [document.qualified_name, "--reason", "desktop"]);
                        });
                      }}
                    >
                      {t.knowledge.editor.retire}
                    </button>
                    <button type="button" className="button button-primary" disabled={busy || draft === document.text} onClick={() => void runMaintenance("edit", [document.qualified_name], draft)}>
                      <Save size={15} />
                      {t.knowledge.editor.save}
                    </button>
                  </div>
                </div>
                <KnowledgeDocument text={draft} empty={language === "ja" ? "本文はまだ表示されていませんので、下から編集できます。" : language === "zh" ? "条目还没有正文，可展开下方编辑原文。" : "No content yet. Expand Edit source below."} />
                <details className="knowledge-source-editor" key={document.id}>
                  <summary>{language === "ja" ? "原文の編集(上級)" : language === "zh" ? "编辑原文（高级）" : "Edit source (advanced)"}{draft !== document.text ? (language === "ja" ? " · 未保存の変更" : language === "zh" ? " · 有未保存的修改" : " · Unsaved changes") : ""}</summary>
                  <p className="field-hint">{t.knowledge.editor.hint}</p>
                  <textarea className="knowledge-document" aria-label={language === "ja" ? "項目の原文" : language === "zh" ? "条目原文" : "Entry source"} disabled={busy} value={draft} spellCheck={false} onChange={(event) => setDraft(event.target.value)} />
                </details>
                {document.category === "common" ? <details className="knowledge-source-editor"><summary>{language === "ja" ? "分割、移動、関連項目 (詳細)" : language === "zh" ? "拆分、移动与关联条目（高级）" : "Split, move and link entries (advanced)"}</summary><KnowledgeStructure key={document.id} document={document} entries={snapshot?.entries ?? []} disabled={busy || draft !== document.text}
                  onChanged={async () => { await loadSnapshot(); const next = await desktopApi.getKnowledgeEntry(document.qualified_name); setDocument(next); setDraft(next.text); }} /></details> : null}
              </>
            ) : (
              <div className="knowledge-empty-editor">{t.knowledge.selectEntry}</div>
            )}
          </section>
        </div>
      ) : null}

      {!loading && tab === "feedback" ? (
        <div className="knowledge-stack">
          <BilingualKnowledgeImport snapshot={snapshot} tasks={tasks} routing={routing} onApplied={() => loadSnapshot()} />
          <section className="primary-panel knowledge-section">
            <div className="section-heading">
              <div><h2>{t.knowledge.feedback.title}</h2><p>{t.knowledge.feedback.hint}</p></div>
            </div>
            <div className="knowledge-action-grid">
              <div className="field">
                <span>{t.knowledge.feedback.task}</span>
                <CustomSelect disabled={busy || !completedTasks.length} value={feedbackTaskId} ariaLabel={t.knowledge.feedback.task} onChange={setFeedbackTaskId}
                  options={completedTasks.length ? completedTasks.map((task) => ({ value: task.task_id, label: task.label }))
                    : [{ value: "", label: t.knowledge.feedback.noTask }]} />
              </div>
              <button type="button" className="button button-secondary knowledge-form-action" disabled={busy || !feedbackTaskId} onClick={() => void loadFeedback()}>
                <BookOpenText size={15} />{t.knowledge.feedback.inspect}
              </button>
            </div>
            {batchSourceError ? <p className="knowledge-error" role="alert">{t.knowledge.feedback.batchError}: {batchSourceError}</p> : null}
            {batchMore || batchSourceError ? <button className="button button-secondary button-compact" type="button" disabled={busy || batchLoading}
              onClick={() => { if (batchSourceError) setBatchReload(current => current + 1); else setBatchOffset(batchSources.length); }}>
              {batchSourceError ? t.knowledge.feedback.retryBatch : t.knowledge.feedback.moreBatch}
            </button> : null}
            {feedbackError ? <p className="knowledge-error" role="alert">{feedbackError}</p> : null}
            {feedback ? (
              <div className="feedback-summary-grid">
                <article><strong>{feedback.merged_hints.length}</strong><span>{t.knowledge.feedback.hints}</span></article>
                <article><strong>{feedback.asr_corrections.length}</strong><span>{t.knowledge.feedback.corrections}</span></article>
                <article><strong>{feedback.uncertainties.length}</strong><span>{t.knowledge.feedback.uncertainties}</span></article>
                <article><strong>{feedback.windows.length}</strong><span>{t.knowledge.feedback.windows}</span></article>
                <div className="feedback-detail field-span-all">
                  {feedback.merged_hints.map((hint, index) => (
                    <div key={`${hint.category}-${hint.entry}-${index}`}>
                      <strong>{hint.category}/{hint.entry}</strong>
                      <span>{hint.focus || hint.reason || hint.direction || "—"}</span>
                    </div>
                  ))}
                  {[...feedback.asr_corrections, ...feedback.uncertainties, ...feedback.warnings].map((row, index) => <p key={`${row}-${index}`}>{row}</p>)}
                  {!feedback.merged_hints.length && !feedback.asr_corrections.length && !feedback.uncertainties.length ? <p>{t.knowledge.feedback.empty}</p> : null}
                </div>
              </div>
            ) : null}
          </section>

          <section className="primary-panel knowledge-section">
            <div className="section-heading">
              <div><h2>{t.knowledge.feedback.refinedTitle}</h2><p>{t.knowledge.feedback.refinedHint}</p></div>
            </div>
            <ol className="knowledge-steps" aria-label={language === "ja" ? "改善学習のステップ" : language === "zh" ? "精修学习步骤" : "Refinement steps"}>
              <li>{language === "ja" ? "上の元のタスクを選択" : language === "zh" ? "选择上方原任务" : "Select the task above"}</li>
              <li>{language === "ja" ? "人工的な修練 SRT を選択" : language === "zh" ? "选择人工精修 SRT" : "Choose the refined SRT"}</li>
              <li>{language === "ja" ? "提案の生成とレビュー" : language === "zh" ? "生成并审阅提案" : "Generate and review"}</li>
              <li>{language === "ja" ? "ナレッジベースへの書き込み確認" : language === "zh" ? "确认写入知识库" : "Apply to knowledge"}</li>
            </ol>
            <div className="knowledge-source-info">
              <strong>{language === "ja" ? "オリジナルの字幕(自動配置)" : language === "zh" ? "原任务字幕（自动定位）" : "Original task subtitle (automatic)"}</strong>
              <p>{selectedTask?.subtitle ?? (language === "ja" ? "先に完了したジョブを選択してください" : language === "zh" ? "请先在上方选择已完成任务" : "Select a completed task above")}</p>
              <details className="knowledge-source-editor"><summary>{language === "ja" ? "元ファイルは移動しましたか?元のタスクの字幕をリセット" : language === "zh" ? "原文件已移动？补选原任务字幕" : "Original moved? Select the task subtitle"}</summary>
                <p className="field-hint">{language === "ja" ? "このアプリが元々エクスポートした、手作業で変更されていない字幕を選択します。以下のリビジョンファイルを繰り返し選択しないでください。タスク認識の素材は、元のタスクディレクトリから読み込まれます。" : language === "zh" ? "选择本应用原先导出的、未经人工修改的字幕。不要重复选择下方的精修文件；任务识别材料仍从原任务目录读取。" : "Choose the app's unedited exported subtitle, not the refined file below. Evidence is still read from the original task folder."}</p>
                <div className="knowledge-file-row"><SakugaText value={sourcePath} disabled={busy} aria-label={language === "ja" ? "元のタスクのキャプションをリセット" : language === "zh" ? "补选原任务字幕" : "Original task subtitle override"} placeholder={language === "ja" ? "空白:元のタスクとエクスポート位置を自動的に検索" : language === "zh" ? "留空：自动查找原任务与导出位置" : "Empty: locate original/export automatically"} onChange={(event) => setSourcePath(event.target.value)} /><button type="button" className="button button-secondary" disabled={busy} onClick={() => void chooseFile("source")}>{t.knowledge.browse}</button></div>
              </details>
            </div>
            <div className="knowledge-workflow-row">
              <label className="field field-span-all"><span>{language === "ja" ? "人工的な補修後のSRT (必須)" : language === "zh" ? "人工精修后的 SRT（必填）" : "Manually refined SRT (required)"}</span>
              <div className="knowledge-file-row">
                <SakugaText disabled={busy} value={refinedPath} placeholder={t.knowledge.feedback.refinedPlaceholder} aria-label={t.knowledge.feedback.refinedPlaceholder} onChange={(event) => setRefinedPath(event.target.value)} />
                <button type="button" disabled={busy} className="button button-secondary" onClick={() => void chooseFile("refined")}>{t.knowledge.browse}</button>
              </div>
              </label>
              {refinedError ? <div className="knowledge-error field-span-all" role="alert"><strong>{language === "ja" ? "未生成または適用" : language === "zh" ? "未生成或应用提案" : "Proposal not generated or applied"}</strong><p>{refinedError}</p></div> : null}
              <div className="knowledge-actions">
                <button type="button" className="button button-secondary" disabled={busy || !selectedTask || !refinedPath.trim()} onClick={() => void applyRefined(false)}>{t.knowledge.feedback.propose}</button>
                <button type="button" className="button button-primary" disabled={busy || !canApplyProposal(refinedProposal)} onClick={() => confirmAction(t.knowledge.feedback.applyConfirm, () => void applyRefined(true))}>{language === "ja" ? "アプリのレビュー提案" : language === "zh" ? "应用已审阅提案" : "Apply reviewed proposal"}</button>
              </div>
              <p className="field-hint field-span-all" role="status">{busy ? (language === "ja" ? "処理中です。しばらくお待ちください..." : language === "zh" ? "正在处理，请稍候…" : "Working, please wait…") : !selectedTask ? (language === "ja" ? "提案が作成される前に、上記で完了したタスクを選択します。" : language === "zh" ? "先在上方选择已完成任务，才能生成提案。" : "Select a completed task above first.") : !refinedPath.trim() ? (language === "ja" ? "人工的なスリムの SRT を選択してください。生成はモデルを呼び出します。レビュー後に同じ提案を適用し、モデルを呼び出さないようにします。" : language === "zh" ? "请选择人工精修的 SRT。生成会调用模型；审阅后应用同一份提案，不再调用模型。" : "Choose a refined SRT. Generation calls a model; applying the reviewed proposal does not.") : (language === "ja" ? "ファイルが選択されました。「提案の作成」をクリックして、以下の項目を確認してから、「申請の審査済み」をタップします。" : language === "zh" ? "文件已选择。点击“生成提案”，检查下方内容后再点击“应用已审阅提案”。" : "File selected. Generate a proposal, review it below, then apply it.")}</p>
              {refinedProposal ? <ProposalReview report={refinedProposal} /> : null}
            </div>
          </section>
        </div>
      ) : null}

      {!loading && tab === "maintenance" ? (
        <div className="knowledge-maintenance-grid">
          <KnowledgeRecovery onChanged={() => loadSnapshot(false)} />
          <CoreToolsPanel />
          <section className="primary-panel knowledge-section">
            <div className="section-heading"><div><h2>{t.knowledge.maintenance.healthTitle}</h2><p>{t.knowledge.maintenance.healthHint}</p></div></div>
            <div className="knowledge-command-row">
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("refresh")}><RefreshCw size={15} />{t.knowledge.maintenance.rebuild}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("report")}>{language === "ja" ? "命中およびスタイルレポート(読み取り専用)" : language === "zh" ? "命中与风格报告（只读）" : "Usage & style report (read-only)"}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("phase-b")}>{t.knowledge.maintenance.phasePreview}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => confirmAction(t.knowledge.maintenance.phaseConfirm, () => void runMaintenance("phase-b", ["--execute"]))}>{t.knowledge.maintenance.phaseApply}</button>
            </div>
            <KnowledgeSignals text={output} />
            <div className="knowledge-command-group">
              <strong>{language==="zh"?"迁移字幕风格":language==="en"?"Migrate subtitle styles":"字幕スタイルの移行"}</strong>
              <SakugaButton variant="secondary" compact disabled={busy} onClick={()=>void runMaintenance("migrate-style")}>{t.knowledge.preview}</SakugaButton>
              {[[false,t.knowledge.run],[true,t.knowledge.runAndApply]].map(([apply,label])=>
                <SakugaButton key={String(apply)} variant="secondary" compact disabled={busy} onClick={()=>confirmAction(
                  (language==="zh"?"将对所有待迁移风格重新调用模型，可能计费。":language==="ja"?"未移行の全スタイルでモデルを再実行します。料金が発生する場合があります。":"Run the model again on all pending styles. Charges may apply. ")+
                  (apply?(language==="zh"?"本次会写入新结果，不是应用之前的预览。":language==="ja"?"前のプレビューではなく新しい結果を書き込みます。":"New results will be written, not the earlier preview."):""),
                  ()=>void runMaintenance("migrate-style",apply?["--execute","--apply"]:["--execute"]))}>{label}</SakugaButton>)}
            </div>
            <div className="knowledge-command-group">
              <strong>{t.knowledge.maintenance.verify}</strong>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("verify")}>{t.knowledge.preview}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("verify", ["--execute"])}>{t.knowledge.run}</button>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void runMaintenance("verify", ["--execute", "--apply"])}>{t.knowledge.runAndApply}</button>
            </div>
            <div className="knowledge-command-group">
              <strong>{t.knowledge.maintenance.repair}</strong>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("repair")}>{t.knowledge.preview}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("repair", ["--execute"])}>{t.knowledge.run}</button>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void runMaintenance("repair", ["--execute", "--apply"])}>{t.knowledge.runAndApply}</button>
            </div>
          </section>

          <section className="primary-panel knowledge-section">
            <div className="section-heading"><h2><FieldHelp label={t.knowledge.maintenance.candidates} hint={t.knowledge.maintenance.candidatesHint} /></h2></div>
            <SakugaText value={candidateReason} placeholder={t.knowledge.reason} onChange={(event) => setCandidateReason(event.target.value)} />
            <div className="knowledge-list compact">
              {(snapshot?.pending_candidates || []).map((candidate) => (
                <article key={candidate.candidate_key}>
                  <div><strong>{candidate.candidate_key}</strong><p>{String(candidate.reason || candidate.candidate || "")}</p></div>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runMaintenance("candidates", ["--resolve", candidate.candidate_key, "--reason", candidateReason])}>{t.knowledge.resolve}</button>
                </article>
              ))}
              {!snapshot?.pending_candidates.length ? <p className="empty-copy">{t.knowledge.maintenance.noCandidates}</p> : null}
            </div>
          </section>

          <section className="primary-panel knowledge-section">
            <div className="section-heading"><div><h2 id="knowledge-revision-heading">{t.knowledge.maintenance.revisions}</h2><p>{t.knowledge.maintenance.revisionsHint}</p></div></div>
            {(snapshot?.revisions.length ?? 0) > 0 ? <div className="knowledge-list revision-list" role="region" aria-labelledby="knowledge-revision-heading" tabIndex={0}>
              {(snapshot?.revisions || []).map((revision) => (
                <article key={revision.rev}>
                  <div><strong>rev {revision.rev} · {revision.kind}</strong><p>{revision.note || revision.task_id || revision.created_at}</p></div>
                  <button type="button" className="button button-secondary button-danger-text" disabled={busy} onClick={() => confirmAction(t.knowledge.maintenance.revertConfirm.replace("{rev}", String(revision.rev)), () => void runMaintenance("revert", [String(revision.rev)]))}>{t.knowledge.maintenance.revert}</button>
                </article>
              ))}
            </div> : <p className="empty-copy">{t.knowledge.maintenance.noRevisions}</p>}
            <section className="knowledge-restore" aria-labelledby="knowledge-restore-heading">
              <h3 id="knowledge-restore-heading">{t.knowledge.maintenance.restoreTitle}</h3>
              <p className="field-hint">{t.knowledge.maintenance.restoreHint}</p>
              <div className="knowledge-inline-form">
                <SakugaText label={t.knowledge.maintenance.restorePlaceholder} value={restoreId} placeholder={t.knowledge.maintenance.restorePlaceholder} onChange={(event) => setRestoreId(event.target.value)} />
                <button type="button" className="button button-secondary" disabled={busy || !restoreId.trim()} onClick={() => void runMaintenance("restore", [restoreId.trim()])}>{t.knowledge.maintenance.restore}</button>
              </div>
            </section>
          </section>

          <section className="primary-panel knowledge-section">
            <div className="section-heading"><div><h2>{t.knowledge.maintenance.ingest}</h2><p>{t.knowledge.maintenance.ingestHint}</p></div></div>
            <div className="knowledge-form-grid">
              <div className="field field-span-all"><span>{t.knowledge.maintenance.subject}</span><CustomSelect disabled={busy} ariaLabel={t.knowledge.maintenance.subject} value={ingest.subject} onChange={(value) => setIngest((current) => ({ ...current, subject: value }))} options={[{ value: "", label: t.common.select }, ...(snapshot?.entries || []).map((entry) => ({ value: entry.qualified_name, label: entry.qualified_name }))]} /></div>
              <label className="field field-span-all"><span>{t.knowledge.maintenance.material}</span><div className="knowledge-file-row"><SakugaText label={t.knowledge.maintenance.material} value={ingest.material} onChange={(event) => setIngest((current) => ({ ...current, material: event.target.value }))} /><button type="button" className="button button-secondary" onClick={() => void chooseFile("material")}>{t.knowledge.browse}</button></div></label>
              <label className="field field-span-all"><span>{t.knowledge.maintenance.prompt}</span><textarea rows={3} value={ingest.prompt} onChange={(event) => setIngest((current) => ({ ...current, prompt: event.target.value }))} /></label>
            </div>
            <div className="knowledge-actions">
              <button type="button" className="button button-secondary" disabled={busy || !ingest.subject || !ingest.material} onClick={() => void runMaintenance("ingest", ["--subject", ingest.subject, "--material", ingest.material, "--prompt", ingest.prompt])}>{t.knowledge.preview}</button>
              <button type="button" className="button button-secondary" disabled={busy || !ingest.subject || !ingest.material} onClick={() => void runMaintenance("ingest", ["--subject", ingest.subject, "--material", ingest.material, "--prompt", ingest.prompt, "--execute"])}>{t.knowledge.run}</button>
              <button type="button" className="button button-primary" disabled={busy || !ingest.subject || !ingest.material} onClick={() => void runMaintenance("ingest", ["--subject", ingest.subject, "--material", ingest.material, "--prompt", ingest.prompt, "--execute", "--apply"])}>{t.knowledge.runAndApply}</button>
            </div>
          </section>
        </div>
      ) : null}

      {!loading && tab === "sharing" ? (
        <div className="knowledge-stack">
          <KnowledgeFileExchange snapshot={snapshot} selected={selectedName} onSelect={setSelectedName} busy={busy} setBusy={setBusy} onChanged={async () => {
            await loadSnapshot();
            const next = await desktopApi.getKnowledgeEntry(selectedName);
            setDocument(next); setDraft(next.text);
          }} />
          <section className="primary-panel knowledge-section">
            <div className="section-heading"><div><h2>{t.knowledge.sharing.connection}</h2><p>{t.knowledge.sharing.connectionHint}</p></div></div>
            <p className="field-hint">{language === "ja" ? "現在の住所:" : language === "zh" ? "当前地址：" : "Current address: "}<span className="knowledge-server-address">{remote.trim() || snapshot?.default_remote || (language === "ja" ? "上流のデフォルトのコミュニティ" : language === "zh" ? "上游默认社区" : "Upstream default community")}</span></p>
            <details className="knowledge-source-editor"><summary>{language === "ja" ? "その他のサーバー (オプション)" : language === "zh" ? "其他服务器（可选）" : "Other server (optional)"}</summary><p className="field-hint">{language === "ja" ? "共有ライブラリのメンテナが提供する完全な HTTP(S) アドレスのみを記入してください。GitHub リポジトリリンクまたはローカルフォルダではありません。上流の設定/組み込みアドレスは空のままにしてください。サーバーがオンラインおよびいつ審査されるかは、コミュニティのメンテナによって決定されます。" : language === "zh" ? "仅填写共享库维护者提供的完整 HTTP(S) 地址，不是 GitHub 仓库链接或本机文件夹。留空使用上游配置 / 内置地址。服务器是否在线及何时审核，由该社区维护者决定。" : "Use the complete HTTP(S) address from the library maintainer, not a GitHub repository URL or local folder. Leave blank for the configured/built-in default. Availability and review timing depend on that community."}</p><label className="field"><span>{t.knowledge.sharing.remote}</span><input disabled={busy} list="knowledge-remotes" value={remote} placeholder={language === "ja" ? "デフォルトのコミュニティを空にする" : language === "zh" ? "留空使用默认社区" : "Leave blank for the default community"} onChange={(event) => setRemote(event.target.value)} /><datalist id="knowledge-remotes">{snapshot?.registered_remotes.map((value) => <option value={value} key={value} />)}</datalist></label></details>
              <div className="knowledge-command-row">
                <button type="button" className="button button-primary" disabled={busy} onClick={() => confirmAction(language === "ja" ? "コミュニティの知識をダウンロードし、ローカルに結合しますか?同じフィールドの双方が変更された場合、ローカルバージョンを維持し、競合を記録し、ローカルエントリをアップロードしません。" : language === "zh" ? "下载社区知识并合并到本地？同一字段双方都修改时保留本地版本并记录冲突，不会上传本地条目。" : "Download and merge community knowledge? Conflicting local changes are preserved and recorded. No local entries are uploaded.", () => void runShare("pull", remoteArgs))}><Download size={15} />{t.knowledge.sharing.pull}</button>
                <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runShare("register", remoteArgs)}><ShieldCheck size={15} />{t.knowledge.sharing.register}</button>
              </div>
          </section>

          <section className="primary-panel knowledge-section">
            <div className="section-heading"><div><h2>{t.knowledge.sharing.publish}</h2><p>{t.knowledge.sharing.publishHint}</p></div></div>
            <div className="knowledge-form-grid knowledge-form-grid-three">
              <div className="field"><span>{t.knowledge.sharing.subject}</span><CustomSelect disabled={busy} ariaLabel={t.knowledge.sharing.subject} value={selectedName} onChange={setSelectedName} options={[{ value: "", label: t.common.select }, ...(snapshot?.entries || []).map((entry) => ({ value: entry.qualified_name, label: entry.qualified_name }))]} /></div>
              <details className="knowledge-source-editor field-span-all"><summary>{language === "ja" ? "共有コンテンツにフィルタを適用する (オプション)" : language === "zh" ? "筛选共享内容（可选）" : "Filter shared content (optional)"}</summary><div className="knowledge-form-grid"><label className="field"><span>{t.knowledge.sharing.kinds}</span><SakugaText label={t.knowledge.sharing.kinds} disabled={busy} value={shareKinds} placeholder="note,rule" onChange={(event) => setShareKinds(event.target.value)} /></label>
              <label className="field"><span>{t.knowledge.sharing.match}</span><SakugaText label={t.knowledge.sharing.match} disabled={busy} value={shareMatch} onChange={(event) => setShareMatch(event.target.value)} /></label></div></details>
            </div>
            <div className="knowledge-split-actions">
              <div className="knowledge-command-row">
                <button type="button" className="button button-secondary" disabled={busy || !selectedName} onClick={() => void runShare("mark", [selectedName, ...(shareKinds ? ["--kinds", shareKinds] : []), ...(shareMatch ? ["--match", shareMatch] : [])])}>{t.knowledge.sharing.mark}</button>
                <button type="button" className="button button-secondary" disabled={busy || !selectedName} onClick={() => void runShare("unmark", [selectedName, ...(shareKinds ? ["--kinds", shareKinds] : []), ...(shareMatch ? ["--match", shareMatch] : [])])}>{t.knowledge.sharing.unmark}</button>
                <button type="button" className="button button-primary" disabled={busy || !selectedName} onClick={() => confirmAction(language === "ja" ? `将 「${selectedName}」で共有可能なコンテンツが現在のコミュニティのレビューにアップロードされましたか?まず、本文に個人情報が含まれているか確認してください。投稿は承認されるか、または鍵またはタスクログをアップロードするものではありません。` : language === "zh" ? `将「${selectedName}」中已标记可共享的内容上传至当前社区审核？请先检查正文是否含私人信息。提交不代表审核通过，也不会上传密钥或任务日志。` : `Upload marked content in ${selectedName} for community review? Check for private text first. Submission is not approval; keys and task logs are not uploaded.`, () => void runShare("push", [selectedName, ...remoteArgs]))}><Upload size={15} />{t.knowledge.sharing.push}</button>
              </div>
              <div className="knowledge-inline-form">
                <SakugaText value={queueId} inputMode="numeric" placeholder={t.knowledge.sharing.queueId} aria-label={t.knowledge.sharing.queueId} onChange={(event) => setQueueId(event.target.value)} />
                <button type="button" className="button button-secondary" disabled={busy || !/^\d+$/.test(queueId)} onClick={() => void runShare("status", [...remoteArgs, "--queue-id", queueId])}>{t.knowledge.sharing.status}</button>
              </div>
            </div>
          </section>

          <details className="primary-panel knowledge-section knowledge-sharing-advanced"><summary>{language === "ja" ? "詳細: 衝突処理およびメンテナの審査" : language === "zh" ? "高级：冲突处理与维护者审核" : "Advanced: conflicts and maintainer review"}</summary>
          <section className="knowledge-advanced-section">
            <div className="section-heading"><div><h2>{t.knowledge.sharing.conflicts}</h2><p>{t.knowledge.sharing.conflictsHint}</p></div></div>
            <SakugaText value={conflictReason} placeholder={t.knowledge.reason} onChange={(event) => setConflictReason(event.target.value)} />
            <div className="knowledge-list compact">
              {snapshot?.conflicts.map((conflict) => (
                <article key={conflict.conflict_id}>
                  <div><strong>{conflict.conflict_id}</strong><p>{conflict.description}</p></div>
                  <div className="knowledge-actions">
                    <button type="button" className="button button-secondary" disabled={busy || !conflictReason.trim()} onClick={() => void runShare("conflicts", ["--resolve", conflict.conflict_id, "--reason", conflictReason])}>{t.knowledge.resolve}</button>
                    <button type="button" className="button button-secondary" disabled={busy || !conflictReason.trim()} onClick={() => void runShare("conflicts", ["--dismiss", conflict.conflict_id, "--reason", conflictReason])}>{t.knowledge.dismiss}</button>
                  </div>
                </article>
              ))}
              {!snapshot?.conflicts.length ? <p className="empty-copy">{t.knowledge.sharing.noConflicts}</p> : null}
            </div>
            <div className="knowledge-command-row">
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runShare("conflicts", ["--repair", ...(remote ? ["--remote", remote] : [])])}>{t.knowledge.preview}</button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void runShare("conflicts", ["--repair", "--execute", ...(remote ? ["--remote", remote] : [])])}>{t.knowledge.run}</button>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void runShare("conflicts", ["--repair", "--execute", "--apply", ...(remote ? ["--remote", remote] : [])])}>{t.knowledge.runAndApply}</button>
            </div>
          </section>

          <section className="knowledge-advanced-section">
            <div className="section-heading"><div><h2>{t.knowledge.sharing.review}</h2><p>{t.knowledge.sharing.reviewHint}</p></div></div>
            <div className="knowledge-form-grid knowledge-form-grid-three">
              <label className="field"><span>{t.knowledge.sharing.maintainerToken}</span><SakugaText label={t.knowledge.sharing.maintainerToken} type="password" value={maintainer.token} onChange={(event) => setMaintainer((current) => ({ ...current, token: event.target.value }))} /></label>
              <label className="field"><span>{t.knowledge.sharing.queueId}</span><SakugaText label={t.knowledge.sharing.queueId} inputMode="numeric" value={maintainer.queueId} onChange={(event) => setMaintainer((current) => ({ ...current, queueId: event.target.value }))} /></label>
              <label className="field"><span>{t.knowledge.sharing.override}</span><SakugaText label={t.knowledge.sharing.override} value={maintainer.override} onChange={(event) => setMaintainer((current) => ({ ...current, override: event.target.value }))} /></label>
            </div>
            <div className="knowledge-command-row">
              {(["preview", "run", "post"] as const).map((mode) => {
                const args = ["--remote", remote.trim() || snapshot?.default_remote || "", "--maintainer-token", maintainer.token];
                if (maintainer.queueId) args.push("--queue-id", maintainer.queueId);
                if (mode !== "preview") args.push("--execute");
                if (mode === "post") args.push("--post");
                if (maintainer.override) args.push("--override-thresholds", maintainer.override);
                return <button type="button" key={mode} className={`button ${mode === "post" ? "button-primary" : "button-secondary"}`} disabled={busy || !(remote.trim() || snapshot?.default_remote) || !maintainer.token} onClick={() => void runShare("review", args)}>{mode === "preview" ? t.knowledge.preview : mode === "run" ? t.knowledge.run : t.knowledge.sharing.post}</button>;
              })}
            </div>
          </section>
          </details>
        </div>
      ) : null}

      {output ? (
        <section className="primary-panel knowledge-output">
          <div className="section-heading"><div><h2>{t.knowledge.output}</h2><p>{t.knowledge.outputHint}</p></div><button type="button" className="button button-secondary" onClick={() => setOutput("")}>{t.knowledge.clear}</button></div>
          <pre>{output}</pre>
        </section>
      ) : null}
      <ConfirmDialog config={{ id: "knowledge-action", title: language === "ja" ? "ナレッジベース操作の確認" : language === "zh" ? "确认知识库操作" : "Confirm knowledge operation", message: confirmation?.message || "", allowRemember: false, tone: "danger" }} open={Boolean(confirmation)} onCancel={() => setConfirmation(null)} onConfirm={() => { const action = confirmation?.action; setConfirmation(null); action?.(); }} />
      {busy ? <div className="knowledge-busy" role="status"><RefreshCw size={15} />{t.knowledge.running}</div> : null}
    </div>
  );
}
