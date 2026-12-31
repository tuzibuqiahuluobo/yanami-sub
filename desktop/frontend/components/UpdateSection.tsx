"use client";
import { localizedNotes } from "@/lib/updateHistory";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "@/lib/formatters";
import type { UpdateCheck, UpdateInstallSnapshot } from "@/lib/types";

import { useLanguage } from "./LanguageProvider";
import { desktopApi } from "@/lib/bridge";
import { ConfirmDialog } from "./ConfirmDialog";
import { UiCheck } from "./Controls";


export interface UpdateSectionProps {
  updateIssue?: string;
  /** What the automatic startup check found, when it ran and found something. */
  startupUpdate: UpdateCheck | null;
  onCheckUpdates: () => Promise<UpdateCheck>;
  onInstallUpdate: (
    kind: "app" | "full",
    version: string,
  ) => Promise<UpdateInstallSnapshot>;
  updateInstall: UpdateInstallSnapshot | null;
  onCloseWindow: () => Promise<unknown>;
  onRestartApplication: () => Promise<unknown>;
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
  startupUpdate,
  onCheckUpdates,
  onInstallUpdate,
  updateInstall: install,
  onCloseWindow,
  onRestartApplication,
  onOpenUpdatePage,
  autoCheck,
  onAutoCheckChange,
  previewUpdates,
  onPreviewUpdatesChange,
}: UpdateSectionProps) {
  const { t, language } = useLanguage();
  const [updateMessage, setUpdateMessage] = useState("");
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheck | null>(
    startupUpdate,
  );
  // The startup check can land after this page is already open -- the initial
  // state above would miss it, and the sidebar dot would be pointing at a
  // panel that says nothing. `?? startupUpdate` so a manual check the user
  // just ran is not overwritten by it.
  useEffect(() => {
    if (startupUpdate !== null) {
      setAvailableUpdate((current) => current ?? startupUpdate);
    }
  }, [startupUpdate]);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [warning, setWarning] = useState<"batch"|"single"|"unknown"|null>(null);
  const checkGeneration = useRef(0);
  const tr = (zh:string, en:string, ja:string) => language === "zh" ? zh : language === "ja" ? ja : en;
  async function finishUpdate(confirmed = false) {
    if (install?.state !== "ready") return;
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
  return (
    <section className="settings-section update-section">
      {warning && <ConfirmDialog open config={{
        id:"update-during-task", allowRemember:false, tone:"danger",
        title:warning==="unknown" ? tr("无法确认任务状态","Could not verify task status","タスクの状態を確認できません")
          : warning==="batch" ? tr("批处理仍在运行","A batch is running","一括処理が進行中です")
          : tr("任务仍在运行","A task is running","タスクが進行中です"),
        message:tr("现在更新可能中断任务，未保存的进度可能丢失。建议等任务完成后再更新。",
          "Updating now may interrupt work and lose unsaved progress. Wait until processing finishes if possible.",
          "今更新すると処理が中断され、未保存の進捗が失われる可能性があります。完了後の更新をおすすめします。"),
        cancelLabel:tr("稍后更新","Update later","後で更新"),
        confirmLabel:install?.exit_required ? t.settings.updates.exitNow : t.settings.updates.restartNow
      }} onCancel={()=>setWarning(null)} onConfirm={()=>{ setWarning(null); void finishUpdate(true); }} />}
      <div className="update-content">
        <h2>{t.settings.updates.title}</h2>
        <p>{t.settings.updates.description}</p>
        {updateIssue ? <p className="update-issue" role="alert">{updateIssue}</p> : null}
        {availableUpdate?.available && availableUpdate.releaseNotes ? (
          <p className="update-notes">{localizedNotes(availableUpdate.version, language) || availableUpdate.releaseNotes}</p>
        ) : null}
        {updateMessage ? <span className="update-message">{updateMessage}</span> : null}
      </div>
      {install?.state === "ready" || install?.state === "failed" ? (
        <div className="update-install" role="status" aria-live="polite">
          {install.state === "ready" ? (
            <span className="update-message">
              {install.exit_required
                ? t.settings.updates.exitRequired
                : t.settings.updates.restartRequired}
            </span>
          ) : null}
          {install.state === "failed" ? (
            <span className="update-message update-message-error">
              {t.settings.updates.installFailed.replace("{error}", install.error)}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="update-actions">
        {install?.state === "ready" ? (
          <button
            type="button"
            className="button button-primary"
            disabled={updateBusy}
            onClick={() => void finishUpdate()}
          >
            <RefreshCw size={14} className={updateBusy ? "spin" : ""} />
            {install.exit_required
              ? t.settings.updates.exitNow
              : t.settings.updates.restartNow}
          </button>
        ) : null}
        {availableUpdate?.available &&
        availableUpdate.kind &&
        install?.state !== "ready" &&
        install?.state !== "running" &&
        install?.state !== "queued" ? (
          <button
            type="button"
            className="button button-primary"
            disabled={updateBusy}
            onClick={async () => {
              const kind = availableUpdate.kind;
              if (!kind) {
                return;
              }
              setUpdateBusy(true);
              setUpdateMessage("");
              try {
                await onInstallUpdate(kind, availableUpdate.version);
              } catch (error) {
                setUpdateMessage(
                  error instanceof Error ? error.message : "Unable to install update",
                );
              } finally {
                setUpdateBusy(false);
              }
            }}
          >
            <RefreshCw size={14} />
            {install?.state === "failed"
              ? t.settings.updates.retryInstall
              : t.settings.updates.install}
          </button>
        ) : null}
        {availableUpdate?.available && availableUpdate.kind ? (
          <button
            type="button"
            className="button button-secondary"
            disabled={updateBusy}
            onClick={async () => {
              setUpdateBusy(true);
              try {
                await onOpenUpdatePage();
                setUpdateMessage(t.settings.updates.openedInBrowser);
              } catch (error) {
                setUpdateMessage(
                  error instanceof Error ? error.message : "Unable to open download page",
                );
              } finally {
                setUpdateBusy(false);
              }
            }}
          >
            <ExternalLink size={14} />
            {t.settings.updates.openDownloadPage}
          </button>
        ) : null}
        <button
          type="button"
          className="button button-secondary"
          disabled={updateBusy}
          onClick={async () => {
            const generation = ++checkGeneration.current;
            setUpdateBusy(true);
            setUpdateMessage(t.settings.updates.checking);
            try {
              const result = await onCheckUpdates();
              if (generation !== checkGeneration.current) return;
              setAvailableUpdate(result);
              setUpdateMessage(
                result.available
                  ? t.settings.updates.available
                      .replace("{version}", result.version)
                      .replace(
                        "{kind}",
                        result.kind === "full"
                          ? t.settings.updates.full
                          : t.settings.updates.patch,
                      )
                      .replace("{size}", formatBytes(result.size))
                  : t.settings.updates.latest,
              );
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
