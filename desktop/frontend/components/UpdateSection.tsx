"use client";
import { createPortal } from "react-dom";
import { UpdateAnnouncement } from "./UpdateAnnouncement";

import { History, RefreshCw } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import type { UpdateCheck, UpdateInstallSnapshot } from "@/lib/types";

import { useLanguage } from "./LanguageProvider";
import { desktopApi } from "@/lib/bridge";
import { ConfirmDialog } from "./ConfirmDialog";
import { UiCheck } from "./Controls";


export interface UpdateSectionProps {
  updateIssue?: string;
  onShowReady: () => void;
  onCheckUpdates: () => Promise<UpdateCheck>;
  onInstallUpdate: (
    kind: "app" | "full",
    version: string,
  ) => Promise<UpdateInstallSnapshot>;
  updateInstall: UpdateInstallSnapshot | null;
  onOpenUpdatePage: () => Promise<unknown>;
  autoCheck: boolean;
  onAutoCheckChange: (enabled: boolean) => void;
  previewUpdates: boolean;
  onPreviewUpdatesChange: (enabled: boolean) => void;
}

/**
 * The settings page's update panel: what is available, what is downloading,
 * and the one switch that decides whether we look on startup.
 *
 * Download state is controlled by the app root so its compact progress card
 * survives navigation; this panel keeps the actionable restart/retry controls.
 */
export function UpdateSection({
  updateIssue,
  onCheckUpdates,
  onInstallUpdate,
  updateInstall: install,
  onShowReady,
  onOpenUpdatePage,
  autoCheck,
  onAutoCheckChange,
  previewUpdates,
  onPreviewUpdatesChange,
}: UpdateSectionProps) {
  const { t, language } = useLanguage();
  const [updateMessage, setUpdateMessage] = useState("");
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheck | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const closeDialog = useCallback(()=>{ setAvailableUpdate(null); setHistoryOpen(false); }, []);
  const [updateBusy, setUpdateBusy] = useState(false);
  const checkGeneration = useRef(0);
  const tr = (zh:string, en:string, ja:string) => language === "zh" ? zh : language === "ja" ? ja : en;
  return (
    <section className="settings-section update-section">
      <div className="update-content">
        <h2>{t.settings.updates.title}</h2>
        <p>{t.settings.updates.description}</p>
        {updateIssue ? <p className="update-issue" role="alert">{updateIssue}</p> : null}
        {(historyOpen || availableUpdate?.available) && createPortal(<UpdateAnnouncement open historyOnly={historyOpen} update={availableUpdate}
            onClose={closeDialog} onOpenUpdatePage={onOpenUpdatePage}
            onDisableAnnouncements={()=>{ onAutoCheckChange(false); closeDialog(); }}
            onInstall={async()=>{
              if (!availableUpdate?.kind) return;
              await onInstallUpdate(availableUpdate.kind, availableUpdate.version);
              closeDialog();
            }} />, document.body)}
        {updateMessage ? <span className="update-message">{updateMessage}</span> : null}
      </div>
      {install?.state === "failed" && <span className="update-message update-message-error">
        {t.settings.updates.installFailed.replace("{error}", install.error)}
      </span>}
      <div className="update-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={updateBusy || install?.state === "queued" || install?.state === "running"}
          onClick={async () => {
            if (install?.state === "ready") { onShowReady(); return; }
            const generation = ++checkGeneration.current;
            setUpdateBusy(true);
            setUpdateMessage(t.settings.updates.checking);
            try {
              const result = await onCheckUpdates();
              if (generation !== checkGeneration.current) return;
              setAvailableUpdate(result.available ? result : null);
              setUpdateMessage(result.available ? "" : t.settings.updates.latest);
            } catch (error) {
              if (generation !== checkGeneration.current) return;
              setAvailableUpdate(null);
              setUpdateMessage(
                error instanceof Error
                  ? error.message
                  : t.settings.updates.noUpdateSource,
              );
            } finally {
              setUpdateBusy(false);
            }
          }}
        >
          <RefreshCw size={14} className={updateBusy ? "spin" : ""} />
          {t.settings.updates.checkUpdate}
        </button>
        <button type="button" className="button button-secondary" disabled={updateBusy} onClick={()=>setHistoryOpen(true)}>
          <History size={14} />{tr("历史版本","Version history","バージョン履歴")}
        </button>
      </div>
      <UiCheck className="switch-row update-auto-check" checked={autoCheck} onChecked={onAutoCheckChange}>
        <span>
          <strong>{t.settings.updates.autoCheck}</strong>
          <small>{t.settings.updates.autoCheckHint}</small>
        </span>
      </UiCheck>
      <UiCheck className="switch-row" checked={previewUpdates} onChecked={(checked) => {
        ++checkGeneration.current;
        setAvailableUpdate(null);
        setUpdateMessage("");
        onPreviewUpdatesChange(checked);
      }}>
        <span>
          <strong>{t.settings.updates.previewUpdates}</strong>
          <small>{t.settings.updates.previewUpdatesHint}</small>
        </span>
      </UiCheck>
    </section>
  );
}


export function UpdateReadyDialog({ install, onLater }: { install: UpdateInstallSnapshot; onLater: () => void }) {
  const { t, language } = useLanguage();
  const [warning, setWarning] = useState<"batch"|"single"|"unknown"|null>(null);
  const [updateMessage, setUpdateMessage] = useState("");
  const [updateBusy, setUpdateBusy] = useState(false);
  const tr = (zh:string, en:string, ja:string) => language === "zh" ? zh : language === "ja" ? ja : en;
  const onCloseWindow = () => desktopApi.closeWindow();
  const onRestartApplication = () => desktopApi.restartApplication();
  async function finishUpdate(confirmed = false) {
    if (updateBusy || install?.state !== "ready") return;
    setUpdateBusy(true);
    setUpdateMessage("");
    try {
      if (!confirmed) {
        const [task,batch] = await Promise.allSettled([desktopApi.getTaskSnapshot(),desktopApi.getBatchSnapshot()]);
        const reason = task.status === "fulfilled" && task.value?.state === "running" ? "single"
          : batch.status === "fulfilled" && batch.value?.state === "running" ? "batch"
          : task.status === "rejected" || batch.status === "rejected" ? "unknown" : null;
        if (reason) { setWarning(reason); return; }
      }
      if (install.exit_required) {
        await onCloseWindow();
      } else {
        await onRestartApplication();
      }
    } catch (error) {
      setUpdateMessage(error instanceof Error ? error.message : t.settings.updates.restartFailed);
    } finally {
      setUpdateBusy(false);
    }
  }
  return <>
      {warning && <ConfirmDialog open config={{
        id:"update-during-task", allowRemember:false, tone:"danger",
        title:warning==="unknown" ? tr("无法确认任务状态","Could not verify task status","タスクの状態を確認できません")
          : warning==="batch" ? tr("批处理仍在运行","A batch is running","一括処理が進行中です")
          : tr("任务仍在运行","A task is running","タスクが進行中です"),
        message:updateMessage || tr("现在更新可能中断任务，未保存的进度可能丢失。建议等任务完成后再更新。",
          "Updating now may interrupt work and lose unsaved progress. Wait until processing finishes if possible.",
          "今更新すると処理が中断され、未保存の進捗が失われる可能性があります。完了後の更新をおすすめします。"),
        cancelLabel:tr("稍后更新","Update later","後で更新"),
        confirmLabel:install?.exit_required ? t.settings.updates.exitNow : t.settings.updates.restartNow
      }} onCancel={()=>{ if (!updateBusy) onLater(); }} onConfirm={()=>{ void finishUpdate(true); }} />}

    {!warning && <ConfirmDialog open config={{
      id:"update-ready", allowRemember:false,
      title:tr("更新已下载","Update downloaded","ダウンロード完了") + " · v" + install.version,
      message:updateMessage || (install.exit_required ? t.settings.updates.exitRequired : t.settings.updates.restartRequired),
      cancelLabel:tr("稍后","Later","後で"),
      confirmLabel:install.exit_required ? t.settings.updates.exitNow : tr("重启并更新","Restart and update","再起動して更新")
    }} onCancel={()=>{ if (!updateBusy) onLater(); }} onConfirm={()=>void finishUpdate()} />}
  </>;
}
