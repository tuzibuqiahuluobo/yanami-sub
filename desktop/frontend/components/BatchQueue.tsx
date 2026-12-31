"use client";
import { TaskMonitor } from "./TaskMonitor";
import { ConfirmDialog } from "./ConfirmDialog";
import { BatchOutputs } from "./ReviewTimeline";
import { TaskPreflight } from "./TaskPreflight";
import { CustomSelect } from "./CustomSelect";
import { SideTrackField } from "./SideTrackField";

import {
  ArrowDown,
  ArrowUp,
  FileDown,
  FilePlus2,
  FileUp,
  FolderOpen,
  Link2,
  ListRestart,
  Play,
  SlidersHorizontal,
  ScrollText,
  Square,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { BridgeCallError, desktopApi } from "@/lib/bridge";
import { batchNumberRange, batchRowForSubmit, batchSourceKey, clampBatchNumber, countBatchResults, sharedBatchSettings } from "@/lib/batchItemSettings";
import { invalidOutputName } from "@/lib/formatters";
import { nativeDropPaths } from "@/lib/fileDrop";
import { readProcessingDevice, requestDeviceFields } from "@/lib/processingDevice";
import { saveUi, uiValue } from "@/lib/preferences";
import type {
  ApiProvider,
  BatchItemRequest,
  BatchRequest,
  BatchSnapshot,
  CapabilityState,
  RoutingSettings,
  TaskRequest,
} from "@/lib/types";

import { useLanguage } from "./LanguageProvider";
import { StudioLinks } from "./VideoStudio";
import {useAutoPost} from "./AutoPost";
import { UiText } from "./Controls";
import { Hint } from "./FieldHelp";
import { TaskSettings } from "./TaskSettings";
import { LinkDownloadOptions } from "./LinkDownloadOptions";
import { useToast } from "./ToastProvider";


interface BatchQueueProps {
  visible: boolean;
  request: Omit<TaskRequest, "input">;
  capabilities: CapabilityState;
  routing?: RoutingSettings;
  onRequestChange: (changes: Partial<Omit<TaskRequest, "input">>) => void;
  onOpenResources: (ids?: string[]) => void;
  apiKeys: Record<ApiProvider, "configured" | "missing">;
  onOpenSettings: (target: ApiProvider | "agents" | "routing" | "credentials") => void;
  onBlocked: (error: BridgeCallError) => void;
  onStarted: () => void;
  onReuseItem: (request: TaskRequest) => void;
}


function sourceLabel(source: string): string {
  if (/^https?:\/\//i.test(source)) {
    try {
      const url = new URL(source);
      return url.hostname + (url.pathname === "/" ? "" : url.pathname);
    } catch {
      // Fall back to a filename for malformed URLs.
    }
  }
  return source.split(/[\\/]/).pop() || source;
}


export function BatchQueue({
  visible,
  request,
  capabilities,
  routing,
  onRequestChange,
  onOpenResources,
  apiKeys,
  onOpenSettings,
  onBlocked,
  onStarted,
  onReuseItem,
}: BatchQueueProps) {
  const { t, language } = useLanguage();
  const { showSuccess } = useToast();
  const [lowSpace, setLowSpace] = useState(false);
  const [items, setItems] = useState<BatchItemRequest[]>([]);
  const [trackSource, setTrackSource] = useState("");
  const trackItem = items.find(row => row.input === trackSource) ?? items[0];
  const invalidNames = items.some((item) => invalidOutputName(item.name));
  const [editingSource, setEditingSource] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState("");
  const dismissedBatch = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<BatchSnapshot | null>(null);
  const [history, setHistory] = useState<BatchSnapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const auto=useAutoPost(items,busy);
  const [error, setError] = useState<{ message: string; code?: string; action?: string | null; resourceIds?: string[] | null } | null>(null);
  const [workers, setWorkers] = useState(() => {
    const defaults = { download: 2, asr: 1, llm: 2 };
    if (!uiValue("rememberLastSettings", true)) return defaults;
    const saved = uiValue<Record<string, unknown>>("batchWorkers", {});
    for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
      defaults[key] = clampBatchNumber(key, saved[key], defaults[key]);
    }
    return defaults;
  });
  useEffect(() => { if (uiValue("rememberLastSettings", true)) saveUi({ batchWorkers: workers }); }, [workers]);
  const [asrQueueSize, setAsrQueueSize] = useState(4);
  const [retryFailed, setRetryFailed] = useState(1);
  const [manifestBusy, setManifestBusy] = useState(false);
  const [approval, askApproval] = useState<{message:string;resolve:(yes:boolean)=>void}>();
  const tr=(zh:string,en:string,ja:string)=>language==="zh"?zh:language==="ja"?ja:en;
  const [manifestNotice, setManifestNotice] = useState("");
  const [intakeDraft, setIntakeDraft] = useState("");
  const [dragging, setDragging] = useState(false);

  const reportError = (caught: unknown, fallback: string) => {
    setError({
      message: caught instanceof Error ? caught.message : fallback,
      code: caught instanceof BridgeCallError ? caught.code : undefined,
      action: caught instanceof BridgeCallError ? caught.action : null,
      resourceIds: caught instanceof BridgeCallError ? caught.resourceIds : undefined,
    });
    if (caught instanceof BridgeCallError) onBlocked(caught);
  };

  const appendRunning = async (chooseFiles = false) => {
    if (!snapshot || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sources = chooseFiles ? (await desktopApi.selectBatchFiles()).paths : intakeDraft.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
      if (!sources.length) return;
      setSnapshot(await desktopApi.appendBatch(snapshot.batch_id, sources));
      onStarted();
      setIntakeDraft("");
      showSuccess(language === "ja" ? "保存され、スケジューラの受信待ち; ホイールが終了している場合は、バッチを続行できます。" : language === "en" ? "Saved; awaiting scheduler admission. Resume if this run finishes first." : "已保存，等待调度器接收；若本轮已结束，可继续批次。");
    } catch (caught) {
      reportError(caught, t.batch.errors.start);
    } finally { setBusy(false); }
  };

  const appendSources = (incoming: string[]) => {
    const device = requestDeviceFields(readProcessingDevice());
    setItems((current) => {
      const seen = new Set(current.map((item) => batchSourceKey(item.input)));
      const inputs = incoming
        .map((item) => item.trim())
        .filter(Boolean)
        .filter((item) => {
          const key = batchSourceKey(item);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      const nextPriority = current.length
        ? Math.min(...current.map((item) => item.priority)) - 1
        : inputs.length;
      const added = inputs.map((input, index) => ({
        ...request,
        ...device,
        input,
        output: null,
        name: "",
        llm_video: null,
        side_track: null,
        refined_srt: null,
        link_format: null,
        group: "",
        priority: nextPriority - index,
      }));
      return [...current, ...added];
    });
  };

  useEffect(() => {
    if (!visible || snapshot !== null || busy || manifestBusy) return;
    const receive = (event: Event) => {
      const paths = nativeDropPaths(event);
      setDragging(false);
      if (paths.length) { appendSources(paths); setError(null); }
    };
    window.addEventListener("finesub:file-drop", receive);
    return () => window.removeEventListener("finesub:file-drop", receive);
  }, [visible, snapshot, busy, manifestBusy, request]);

  const batchRequest = (rows: BatchItemRequest[]): BatchRequest => {
    const device = requestDeviceFields(readProcessingDevice());
    return {
      items: rows.map((item) => batchRowForSubmit({
        ...item,
        ...device,
        output: null,
      })),
      workers,
      asr_queue_size: asrQueueSize,
      retry_failed: retryFailed,
    };
  };

  const changeItem = (input: string, patch: Partial<BatchItemRequest>) =>
    setItems((rows) => rows.map((row) => row.input === input ? { ...row, ...patch } : row));

  const selectItemFile = async (input: string, field: "llm_video" | "refined_srt") => {
    try {
      const result = await (field === "llm_video" ? desktopApi.selectInputFile() : desktopApi.selectSubtitleFile());
      if (result.path) changeItem(input, { [field]: result.path });
    } catch (caught) {
      reportError(caught, language === "ja" ? "ファイルを選択できません。" : language === "en" ? "Could not choose a file." : "无法选择文件。");
    }
  };

  const reuseItem = async (batchId: string, index: number) => {
    setBusy(true);
    setError(null);
    try {
      onReuseItem(await desktopApi.prepareBatchTranslation(batchId, index));
    } catch (caught) {
      reportError(caught, t.batch.errors.resume);
    } finally { setBusy(false); }
  };

  const refreshHistory = async () => {
    try {
      setHistory(await desktopApi.listBatches());
    } catch {
      // History is ancillary. Keep the last useful view if one poll fails.
    }
  };

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void Promise.all([desktopApi.getBatchSnapshot(), desktopApi.listBatches()])
      .then(([current, rows]) => {
        if (active) {
          if (current?.state === "running" || current?.batch_id !== dismissedBatch.current) setSnapshot(current);
          setHistory(rows);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || snapshot?.state !== "running") return;
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const current = await desktopApi.getBatchSnapshot();
        if (active && current) {
          setSnapshot(current);
          if (current.state !== "running") void refreshHistory();
        }
      } catch {
        // A transient bridge failure must not erase visible progress.
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 700);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [visible, snapshot?.state, snapshot?.batch_id]);

  const counts = useMemo(() => countBatchResults(snapshot?.items ?? [], snapshot?.state === "running"), [snapshot]);

  const selectFiles = async () => {
    setError(null);
    try {
      const result = await desktopApi.selectBatchFiles();
      appendSources(result.paths);
    } catch (caught) {
      setError({ message: caught instanceof Error ? caught.message : t.batch.errors.select });
    }
  };

  const addUrls = () => {
    const rows = urlDraft.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    appendSources(rows);
    setUrlDraft("");
  };

  const move = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= items.length) return;
    setItems((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((item, rowIndex) => ({
        ...item,
        priority: next.length - rowIndex,
      }));
    });
  };

  const importManifest = async () => {
    auto.reset();
    setManifestBusy(true);
    setError(null);
    setManifestNotice("");
    try {
      const result = await desktopApi.importBatchManifest();
      if (result.cancelled || !result.request) return;
      const pending=result.review_options || [];
      if(pending.length){
        const message=tr("备用转写会把错误片段发给所列服务，可能付费。容错任务不自动上传。","Fallback sends failed clips to the listed providers and may cost extra. Tolerant tasks skip auto-upload.","失敗区間を表示サービスに送信し、料金が発生する場合があります。エラー許容時は自動送信しません。")
          +"\n"+pending.map(o=>"#"+(o.index+1)+" · "+[o.asr_fallback,o.accept_flawed?tr("容错","Partial results","エラー許容"):""].filter(Boolean).join(" + ")).join("\n");
        const accepted=await new Promise<boolean>(resolve=>askApproval({message,resolve}));
        if(accepted) for(const {index,...options} of pending) Object.assign(result.request.items[index],options);
      }
      setItems(result.request.items);
      setEditingSource(null);
      setWorkers(result.request.workers);
      setAsrQueueSize(result.request.asr_queue_size);
      setRetryFailed(result.request.retry_failed);
      const { input, group, priority, ...shared } = result.request.items[0];
      onRequestChange(sharedBatchSettings(shared));
      const notice =
        result.ignored_fields.length
          ? t.batch.manifestImportedIgnored
              .replace("{count}", String(result.request.items.length))
              .replace("{fields}", result.ignored_fields.join(", "))
          : t.batch.manifestImported.replace("{count}", String(result.request.items.length));
      setManifestNotice(notice);
      showSuccess(notice, "batch-manifest-imported");
      void input;
      void group;
      void priority;
    } catch (caught) {
      setError({ message: caught instanceof Error ? caught.message : t.batch.errors.manifestImport });
    } finally {
      setManifestBusy(false);
    }
  };

  const exportManifest = async (payload: BatchRequest) => {
    setManifestBusy(true);
    setError(null);
    setManifestNotice("");
    try {
      const result = await desktopApi.exportBatchManifest(payload);
      if (!result.cancelled) {
        const notice = t.batch.manifestExported.replace("{path}", result.path ?? "");
        setManifestNotice(notice);
        showSuccess(notice, "batch-manifest-exported");
      }
    } catch (caught) {
      setError({ message: caught instanceof Error ? caught.message : t.batch.errors.manifestExport });
    } finally {
      setManifestBusy(false);
    }
  };

  const start = async () => {
    if (!items.length || invalidNames) return;
    setBusy(true);
    setError(null);
    try {
      const payload = batchRequest(items);
      await auto.after?.verify();
      const started=await desktopApi.startBatch(payload);
      setSnapshot(started);
      auto.after?.follow(started);
      onStarted();
      void refreshHistory();
    } catch (caught) {
      reportError(caught, t.batch.errors.start);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!snapshot) return;
    setBusy(true);
    try {
      setSnapshot(await desktopApi.cancelBatch(snapshot.batch_id));
      void refreshHistory();
    } catch (caught) {
      setError({ message: caught instanceof Error ? caught.message : t.batch.errors.cancel });
    } finally {
      setBusy(false);
    }
  };

  const resume = async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      setSnapshot(await desktopApi.resumeBatch(snapshot.batch_id));
      onStarted();
    } catch (caught) {
      reportError(caught, t.batch.errors.resume);
    } finally {
      setBusy(false);
    }
  };

  const showBuilder = snapshot === null;
  return (
    <div className="page page-batch">
      {approval && <ConfirmDialog open config={{id:"import-retry-options",allowRemember:false,
        title:tr("恢复清单中的重试设置？","Restore retry settings?","再試行設定を復元しますか？"),
        message:approval.message,confirmLabel:tr("确认恢复","Restore","復元"),cancelLabel:tr("保持关闭并导入","Import with options off","オフで読み込む")}}
        onCancel={()=>{approval.resolve(false);askApproval(undefined)}} onConfirm={()=>{approval.resolve(true);askApproval(undefined)}}/>}
      <header className="page-header">
        <div>
          <h1>{t.batch.title}</h1>
          <p>{t.batch.description}</p>
        </div>
        {snapshot ? (
          <div className="batch-heading-actions">
            <button type="button" className="button button-secondary" disabled={manifestBusy} onClick={() => void exportManifest(snapshot.request)}>
              <FileUp size={15} />
              {t.batch.exportManifest}
            </button>
            <button type="button" className="button button-secondary" onClick={() => void desktopApi.openBatchDirectory(snapshot.batch_id)}>
              <FolderOpen size={15} />
              {t.batch.openFolder}
            </button>
          </div>
        ) : null}
      </header>

      {manifestNotice ? <div className="batch-manifest-notice" role="status">{manifestNotice}</div> : null}
      {error ? (
        <div className="error-banner" role="alert">
          <strong>{error.message}</strong>
          {error.action === "open_resources" ? <button type="button" className="text-button" onClick={() => onOpenResources(error.resourceIds ?? undefined)}>{t.batch.openResources}</button> : null}
          {error.code === "api_key_required" ? <button type="button" className="text-button" onClick={() => onOpenSettings("gemini_free")}>{t.newTask.openKeyField}</button> : null}
          {error.action === "open_settings" && error.code !== "api_key_required" ? <button type="button" className="button button-secondary button-compact" onClick={() => onOpenSettings(error.code === "asr_credentials_required" ? "credentials" : "routing")}>{error.code === "asr_credentials_required" ? (language === "ja" ? "クラウド転送の認証情報を入力" : language === "en" ? "Configure cloud credentials" : "填写云端转写凭据") : t.settings.routing.title}</button> : null}
          {error.action === "open_agents" ? <button type="button" className="text-button" onClick={() => onOpenSettings("agents")}>{t.newTask.settings.agentChoiceSetup}</button> : null}
        </div>
      ) : null}

      {showBuilder ? (
        <div className="batch-layout">
          <section className={`primary-panel batch-builder${dragging ? " is-dragging" : ""}`}
            onDragEnter={(event) => { event.preventDefault(); if (!busy && !manifestBusy) setDragging(true); }}
            onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = busy || manifestBusy ? "none" : "copy"; }}
            onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
            onDrop={(event) => { event.preventDefault(); setDragging(false); }}>
            <div className="section-heading">
              <div>
                <h2>{t.batch.sourcesTitle}</h2>
                <p>{t.batch.sourcesHint}</p>
              </div>
              <div className="batch-heading-actions">
                <button type="button" className="button button-secondary" disabled={manifestBusy} onClick={() => void importManifest()}>
                  <FileDown size={15} />
                  {t.batch.importManifest}
                </button>
                <button type="button" className="button button-secondary" disabled={!items.length || manifestBusy} onClick={() => void exportManifest(batchRequest(items))}>
                  <FileUp size={15} />
                  {t.batch.exportManifest}
                </button>
                <button type="button" className="button button-secondary" onClick={() => void selectFiles()}>
                  <FilePlus2 size={15} />
                  {t.batch.addFiles}
                </button>
              </div>
            </div>

            <div className="batch-drop-hint"><UploadCloud size={20} aria-hidden="true" /><span>{language === "ja" ? "オーディオファイルまたはビデオファイルをここにドロップすると、キューに参加できます" : language === "en" ? "Drop audio or video files here to add them to the queue" : "将音频或视频文件拖到这里，即可加入队列"}</span></div>
            <div className="batch-url-row">
              <textarea
                value={urlDraft}
                rows={2}
                aria-label={t.batch.urlPlaceholder}
                placeholder={t.batch.urlPlaceholder}
                onChange={(event) => setUrlDraft(event.target.value)}
              />
              <button type="button" className="button button-secondary" disabled={!urlDraft.trim()} onClick={addUrls}>
                <Link2 size={15} />
                {t.batch.addUrls}
              </button>
            </div>

            {items.length ? (
              <ol className="batch-source-list">
                {items.map((item, index) => (
                  <li key={item.input}>
                    <span className="batch-source-index">{index + 1}</span>
                    <span className="batch-source-name">
                      <strong>{sourceLabel(item.input)}{item.side_track && (language === "ja" ? " · トラック連携済み" : language === "en" ? " · Track attached" : " · 已关联旁轨")}</strong>
                      <small>{item.input}</small>
                    </span>
                    <span className="batch-source-actions">
                      <Hint label={language === "ja" ? "完全入力パス" : language === "en" ? "Full source path" : "完整输入路径"} hint={item.input} />
                      <button type="button" className="batch-row-toggle" disabled={busy}
                        aria-expanded={editingSource === item.input} aria-controls={`batch-item-settings-${index}`}
                        onClick={() => setEditingSource(editingSource === item.input ? null : item.input)}>
                        <SlidersHorizontal size={14} aria-hidden="true" />{language === "ja" ? "個別設定" : language === "en" ? "Item settings" : "单项设置"}
                      </button>
                      <button type="button" aria-label={t.batch.moveUp} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
                      <button type="button" aria-label={t.batch.moveDown} disabled={index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
                      <button type="button" aria-label={t.batch.remove} disabled={busy} onClick={() => {
                        if (editingSource === item.input) setEditingSource(null);
                        setItems((rows) => rows.filter((row) => row.input !== item.input));
                      }}><Trash2 size={14} /></button>
                    </span>
                    {editingSource === item.input ? <div className="batch-row-panel" id={`batch-item-settings-${index}`}>
                      <small className="field-help">{language === "ja" ? "下記のオプションは、この項目にのみ適用されます。" : language === "en" ? "Applies only to this item." : "下列选项只对这一条生效。"}</small>
                      <label className="field">
                        <span>{t.newTask.settings.outputName}</span>
                        <UiText label={t.newTask.settings.outputName} value={item.name} disabled={busy} aria-invalid={invalidOutputName(item.name)}
                          placeholder={language === "ja" ? "空白のとき、自動的に名前付け" : language === "en" ? "Leave blank to name automatically" : "留空则自动命名"}
                          onChange={(event) => changeItem(item.input, { name: event.target.value })} />
                        {invalidOutputName(item.name) ? <small className="field-error">{t.newTask.settings.outputNameError}</small> : null}
                      </label>
                      {/^https?:\/\//i.test(item.input) && item.download_video_source ? <LinkDownloadOptions
                        key={`quality:${item.input}`} url={item.input} choice={item.link_format} locked={busy}
                        onSelect={(link_format) => changeItem(item.input, { link_format })} /> : null}
                      {(item.stage === "translated-srt" || item.stage === "final-srt") ? (["llm_video", "refined_srt"] as const).map((field) => (
                        <div className="batch-row-file" key={field}>
                          <label className="field">
                            <span>{field === "llm_video" ? t.newTask.settings.llmVideo : t.newTask.settings.refinedSrt}</span>
                            <UiText label={field === "llm_video" ? t.newTask.settings.llmVideo : t.newTask.settings.refinedSrt} value={item[field] ?? ""} disabled={busy} placeholder={t.newTask.settings.optionalPath}
                              onChange={(event) => changeItem(item.input, { [field]: event.target.value || null })} />
                          </label>
                          <button className="button button-secondary button-compact" type="button" disabled={busy}
                            onClick={() => void selectItemFile(item.input, field)}>{language === "ja" ? "ファイルを選択" : language === "en" ? "Choose file" : "选文件"}</button>
                        </div>
                      )) : null}
                    </div> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="batch-empty">{t.batch.empty}</div>
            )}

            <TaskPreflight onBlocked={setLowSpace} rows={items} />
            <div className="panel-divider" />
            <div className="section-heading"><h2>{t.batch.settingsTitle}</h2></div>
            <TaskSettings
              request={request}
              capabilities={capabilities}
              routing={routing}
              apiKeys={apiKeys}
              disabled={busy}
              batchMode
              batchSideTracks={trackItem ? (
                <SideTrackField recording={trackItem.input} key={trackItem.input} request={trackItem} disabled={busy}
                  initiallyOpen={trackSource === trackItem.input}
                  target={locked => <div className="field">
                    <span>{language === "ja" ? "ターゲット動画 · 選択した動画のみ有効" : language === "en" ? "Target video · applies only to this item" : "目标视频 · 仅对所选视频生效"}</span>
                    <CustomSelect ariaLabel={language === "ja" ? "ターゲット動画" : language === "en" ? "Target video" : "目标视频"}
                      value={trackItem.input} disabled={locked} onChange={setTrackSource}
                      options={items.map((row, i) => ({
                        value: row.input,
                        label: (i + 1) + ". " + sourceLabel(row.input) + (row.side_track ? (language === "ja" ? " · トラック連携済み" : language === "en" ? " · Attached" : " · 已关联") : ""),
                      }))} />
                  </div>}
                  onChange={(patch) => {
                    if (patch.llm_preset_defaults === false && trackItem.llm_preset_defaults) {
                      onRequestChange({llm_preset_defaults:false});
                      setItems(current => current.map(row => ({ ...row, llm_preset_defaults:false, ...(row.input === trackItem.input ? patch : {}) })));
                    } else changeItem(trackItem.input, patch);
                  }} />
              ) : <small className="field field-wide">{language === "ja" ? "サイドトラックをインポート:まずビデオを追加して、字幕や弾幕を一つずつ関連付けてください。" : language === "en" ? "Add a video to import side tracks." : "导入旁轨：请先添加视频，再逐条关联字幕或弹幕。"}</small>}
              onOpenSettings={onOpenSettings}
              onChange={(changes) => {
                const shared = sharedBatchSettings(changes);
                onRequestChange(shared);
                setItems((current) => current.map((item) => ({
                  ...item, ...shared, ...(shared.download_video_source === false ? { link_format: null } : {}),
                })));
              }}
            />

            <div className="batch-workers">
              {(["download", "asr", "llm"] as const).map((name) => (
                <label className="field" key={name}>
                  <span>{t.batch.workers[name]}</span>
                  <input
                    type="number"
                    {...batchNumberRange(name)}
                    value={workers[name]}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      setWorkers((current) => ({ ...current, [name]: clampBatchNumber(name, value, current[name]) }));
                    }}
                  />
                </label>
              ))}
              <label className="field">
                <span>{t.batch.retryFailed}</span>
                <input type="number" {...batchNumberRange("retry")} value={retryFailed} onChange={(event) => setRetryFailed(clampBatchNumber("retry", Number(event.target.value), 0))} />
              </label>
            </div>

            {auto.panel}
            <div className="task-actions">
              <div><strong>{lowSpace ? (language === "ja" ? "スペース不足が予想されます。" : language === "zh" ? "预计空间不足" : "Low disk space") : t.batch.ready.replace("{count}", String(items.length))}</strong><span>{t.batch.priorityHint}</span></div>
              <button type="button" className="button button-primary task-generate" aria-busy={busy}
                disabled={!items.length || busy || invalidNames || lowSpace || auto.invalid} onClick={() => void start()}>
                <Play size={15} />
                {busy ? t.batch.starting : t.batch.start}
              </button>
            </div>
            {invalidNames ? <p className="field-error" role="status">{language === "ja" ? "プロジェクトのキャプション名が無効です。「単一設定」に変更をオンにしてください。" : language === "en"
              ? "An item has an invalid subtitle name. Open Item settings to fix it."
              : "有项目的字幕名不合法，请打开「单项设置」修改。"}</p> : null}
          </section>
        </div>
      ) : snapshot ? (
        <section className="primary-panel batch-progress">
          {snapshot.state === "running" ? <div className="field field-wide">
            <span>{language === "ja" ? "現在のバッチに追加" : language === "en" ? "Add to this running batch" : "追加到当前批次"}</span>
            <textarea rows={2} value={intakeDraft} disabled={busy} onChange={(event) => setIntakeDraft(event.target.value)}
              placeholder={language === "ja" ? "行あたりのファイルパスまたは URL" : language === "en" ? "One file path or URL per line" : "每行一个文件路径或 URL"} />
            <small className="field-help">{language === "ja" ? "追加項目は、このバッチで保存されたパラメータに従い、他のページの新しい設定を読み込まず、実行中のアイテムを中断しません。" : language === "en" ? "New items use this batch’s saved settings, not changes made elsewhere. Work already running is not interrupted." : "追加项目沿用本批次保存的参数，不读取其他页面的新设置；不会中断正在执行的项目。"}</small>
            <div className="task-actions">
              <button className="button button-secondary" disabled={busy} onClick={() => void appendRunning(true)}><FilePlus2 size={15} />{t.batch.addFiles}</button>
              <button className="button button-primary" disabled={busy || !intakeDraft.trim()} onClick={() => void appendRunning()}>{language === "ja" ? "追加項目を保存" : language === "en" ? "Save additional items" : "保存追加项目"}</button>
            </div>
          </div> : null}
          <div className="batch-summary">
            <div>
              <span className={`batch-state is-${snapshot.state}`}>{t.batch.states[snapshot.state]}</span>
              <h2>{t.batch.summary.replace("{done}", String(counts.done)).replace("{total}", String(snapshot.items.length))}</h2>
              {counts.partial > 0 ? <p>{t.batch.partialCount.replace("{count}", String(counts.partial))}</p> : null}
              {counts.failed > 0 ? <p>{t.batch.failedCount.replace("{count}", String(counts.failed))}</p> : null}
              {counts.active > 0 ? <p>{t.batch.runningHint.replace("{count}", String(counts.active))}</p> : null}
              {counts.unfinished > 0 ? <p>{t.batch.unfinishedCount.replace("{count}", String(counts.unfinished))}</p> : null}
            </div>
            <div className="batch-summary-actions">
              <button type="button" className="button button-secondary" onClick={() => void desktopApi.openBatchLog(snapshot.batch_id)}><ScrollText size={15} />{t.batch.openLog}</button>
              {snapshot.state === "running" ? (
                <button type="button" className="button button-danger" disabled={busy} onClick={() => void cancel()}><Square size={14} />{t.batch.cancel}</button>
              ) : (
                <button type="button" className="button button-secondary" disabled={busy || (snapshot.state === "completed" && counts.failed + counts.unfinished === 0)} onClick={() => void resume()}><ListRestart size={15} />{t.batch.resume}</button>
              )}
            </div>
          </div>

          {snapshot.error ? <div className="error-banner" role="alert"><strong>{snapshot.error}</strong></div> : null}
          {error ? <div className="error-banner" role="alert"><strong>{error.message}</strong></div> : null}

          {snapshot.state!=="running" && <StudioLinks sources={snapshot.items.filter(x=>x.state==="done").map(x=>({...x,origin:snapshot.batch_id+":"+x.index,raw:x.correction_skipped}))}/>}
          <div className="batch-item-list">
            {snapshot.items.map((item) => (
              <article className={`batch-item is-${item.state}`} key={`${snapshot.batch_id}-${item.index}`}>
                <span className="batch-source-index">{item.index + 1}</span>
                <div className="batch-item-main">
                  {item.state==="done" && snapshot.state!=="running" && <StudioLinks sources={[{...item,origin:snapshot.batch_id+":"+item.index,raw:item.correction_skipped}]} />}
                  <strong>{item.label}</strong>
                  <TaskMonitor events={item.activity} running={item.state === "running"} batch />
                  <small>{item.error || item.skip_reason || (item.stage ? `${t.batch.stage}: ${({
                    asr:language==="zh"?"语音识别":language==="ja"?"音声認識":"Speech recognition",
                    download:language==="zh"?"获取媒体":language==="ja"?"メディアの取得":"Fetching media",
                    llm:language==="zh"?"纠错翻译":language==="ja"?"翻訳":"Translation"
                  } as Record<string,string>)[item.stage] ?? item.stage}` : item.input)}</small>
                  {item.state === "done" && snapshot.request.items[item.index]?.diarize && snapshot.request.items[item.index]?.diarize !== "off" && !item.outputs.speakerTimeline ? <small>{language === "ja" ? "スピーカータグが生成されませんでした。共有ログを確認してください。通常の字幕は引き続き使用できます。" : language === "en" ? "Speaker labels were not produced; see the shared log. Ordinary subtitles remain available." : "说话人标签未生成，请查看共享日志；普通字幕仍可使用。"}</small> : null}
                  {item.state === "done" ? <><BatchOutputs batchId={snapshot.batch_id} outputs={item.outputs}/><code className="result-path">{snapshot.log_path}</code><button type="button" className="button button-secondary button-compact" onClick={() => void desktopApi.openBatchLog(snapshot.batch_id)}>{language === "ja" ? "共有バッチログ" : language === "en" ? "Shared batch log" : "共享批次日志"}</button></> : null}
                  {snapshot.state !== "running" && item.state === "done" && item.outputs.rawSrt &&
                    !item.outputs.translatedSrt && !item.outputs.finalSrt ? <button type="button"
                      className="button button-secondary button-compact" disabled={busy}
                      onClick={() => void reuseItem(snapshot.batch_id, item.index)}>
                      {language === "ja" ? "これのみを補完する" : language === "en" ? "Translate this item" : "仅补译这条"}
                    </button> : null}
                </div>
                <span className={`resource-label is-${item.correction_skipped ? "advisory" : item.state === "done" ? "ready" : item.state === "failed" ? "failed" : "neutral"}`}>
                  {item.correction_skipped ? <><X size={12} />{t.batch.correctionSkipped}</> : t.batch.itemStates[item.state]}
                </span>

              </article>
            ))}
          </div>

          <div className="task-actions">
            <button type="button" className="button button-secondary" disabled={snapshot.state === "running"} onClick={() => { dismissedBatch.current = snapshot.batch_id; setSnapshot(null); setItems([]); setAsrQueueSize(4); setError(null); setManifestNotice(""); }}>
              <FilePlus2 size={15} />{t.batch.newBatch}
            </button>
          </div>
        </section>
      ) : null}

      {history.length ? (
        <section className="batch-history">
          <div className="section-heading"><h2>{t.batch.recent}</h2></div>
          <div className="batch-history-list">
            {history.slice(0, 8).map((row) => (
              <button type="button" key={row.batch_id} className={snapshot?.batch_id === row.batch_id ? "is-active" : ""} onClick={() => setSnapshot(row)}>
                <span><strong>{row.batch_id}</strong><small>{row.items.length} {t.batch.items}</small></span>
                <span className={`batch-state is-${row.state}`}>{t.batch.states[row.state]}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
