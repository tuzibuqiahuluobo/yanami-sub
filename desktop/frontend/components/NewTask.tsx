"use client";
import { useState } from "react";
import { TaskPreflight } from "./TaskPreflight";
import {useAutoPost,type AfterTranslation} from "./AutoPost";

import { ArrowRight, FileScan, ShieldCheck } from "lucide-react";

import { invalidOutputName, summarizeTaskError } from "@/lib/formatters";
import { blockingResources } from "@/lib/resources";
import { reusableAsrTask } from "@/lib/reuse";
import type { AppState } from "@/lib/state";
import type { ApiProvider, JobSnapshot, TaskRequest } from "@/lib/types";

import { DropZone } from "./DropZone";
import { EnvironmentPanel } from "./EnvironmentPanel";
import { TaskSettings } from "./TaskSettings";
import { LinkDownloadOptions } from "./LinkDownloadOptions";
import { useLanguage } from "./LanguageProvider";
import { Hint } from "./FieldHelp";
import { SakugaButton } from "./SakugaControls";


interface NewTaskProps {
  state: AppState;
  busy: boolean;
  submittingResources: string[];
  /** The weights are already cached, so the notice must not promise a download. */
  modelsReady?: boolean;
  onSelectFile: () => void;
  onDropPath: (path: string) => void;
  onRequestChange: (
    changes: Partial<Omit<TaskRequest, "input">>,
  ) => void;
  onReuse: (snapshot: JobSnapshot) => void;
  onInstallResource: (resourceId: string) => void;
  onOpenResources: () => void;
  onOpenSettings: (target: ApiProvider | "agents" | "routing") => void;
  onStart: (auto?:AfterTranslation) => void;
  onOpenFlowOcr: (path: string) => void;
}


export function NewTask({
  state,
  busy,
  submittingResources,
  modelsReady,
  onSelectFile,
  onDropPath,
  onRequestChange,
  onReuse,
  onInstallResource,
  onOpenResources,
  onOpenSettings,
  onStart,
  onOpenFlowOcr,
}: NewTaskProps) {
  const { t, language } = useLanguage();
  const [lowSpace, setLowSpace] = useState(false);
  const hasFile = Boolean(state.task.selectedFile);
  const auto=useAutoPost([{download_video_source:state.task.request.download_video_source,llm_video:state.task.request.llm_video,input:state.task.selectedFile||"",stage:state.task.request.stage}],busy);
  // Offering "start" when the run would be refused for a missing component
  // wastes a click and answers with an error banner. The model weights are not
  // in here on purpose: `blockingResources` skips optional rows, and a task
  // that finds them missing downloads them itself.
  const missingResources = blockingResources(state.resources);
  const resourcesBlocked = missingResources.length > 0;
  // A pinned output means this task writes into a previous run's directory,
  // so every stage whose artifact is already there is skipped.
  const reusePinned = Boolean(state.task.request.output);
  const reusable =
    !reusePinned &&
    ["translated-srt", "final-srt"].includes(state.task.request.stage)
      ? reusableAsrTask(state.history, state.task.selectedFile)
      : null;
  // The backend rejects a bad stem with a generic "invalid task parameters",
  // which tells the user nothing. TaskSettings already shows what is wrong;
  // this keeps them from submitting it in the first place.
  const nameRejected = invalidOutputName(state.task.request.name);
  const cloudTranslation = ["translated-srt", "final-srt"].includes(
    state.task.request.stage,
  );
  const cloudAsr = Boolean(state.task.request.asr && !["local", "moss-local"].includes(state.task.request.asr));
  // Nothing has finished on this machine yet, so the first run still has to
  // fetch model weights and warm the compiled separator. Several minutes of
  // that happen before any progress appears, which reads as a hang unless it
  // is said in advance.
  const firstRun = !state.history.some(
    (snapshot) => snapshot.state === "completed",
  );
  return (
    <div className="page page-new-task">
      <header className="page-header">
        <div>
          {/* <p className="page-kicker">{t.newTask.kicker}</p> */}
          <h1>{t.newTask.pageTitle}</h1>
          <p>
            {cloudAsr ? (language === "ja" ? "音声は選択したクラウドに転送され、アカウントの容量を消費したり、コストが発生する可能性があります。" : language === "en" ? "Audio will be sent to the selected transcription provider; account quota and charges may apply." : "音频将发送到所选云端转写服务，可能消耗账号额度或产生费用。") : cloudTranslation
              ? t.newTask.pageDescriptionCloud
              : t.newTask.pageDescription}
          </p>
        </div>
        <div className="privacy-note">
          <ShieldCheck size={15} />
          <span>
            {cloudAsr ? (language === "ja" ? "クラウド転送は音声をアップロードします" : language === "en" ? "Cloud transcription uploads audio" : "云端转写会上传音频") : cloudTranslation
              ? t.newTask.privacyNoteCloud
              : t.newTask.privacyNote}
          </span>
        </div>
      </header>

      <div className="task-layout">
        <section className="primary-panel">
          <div className="section-heading">
            <div>

              {/* <p className="section-kicker">{t.newTask.sourceKicker}</p> */}
              <h2>{t.newTask.sourceSection}</h2>
            </div>
          </div>
          <DropZone
            selectedFile={state.task.selectedFile}
            disabled={busy || state.route !== "new-task"}
            onSelect={onSelectFile}
            onDropPath={onDropPath}
          />
          {/\.(mp4|mkv|mov|webm|avi|m4v|ts|flv|mpg|mpeg|wmv|m2ts)$/i.test(state.task.selectedFile || "") &&
            !/^https?:\/\//i.test(state.task.selectedFile || "") && <div className="flowocr-task-link">
              <SakugaButton variant="secondary" compact disabled={busy}
                onClick={() => onOpenFlowOcr(state.task.selectedFile ?? "")}><FileScan size={16} aria-hidden="true" />
                {language === "ja" ? "字幕の抽出 · FlowOCR" : language === "en" ? "Recognize on-screen subtitles" : "提取画面字幕 · FlowOCR"}</SakugaButton>
              <span className="field-help">{language === "ja" ? "すでに画面に表示されている字幕に適用されます。" : language === "en" ? "For text already displayed in the video." : "适用于已经显示在画面里的字幕。"}</span>
            </div>}

          {state.task.selectedFile && /^https?:\/\//i.test(state.task.selectedFile)
            && state.task.request.download_video_source && !reusePinned ? <LinkDownloadOptions
              key={state.task.selectedFile} url={state.task.selectedFile} choice={state.task.request.link_format}
              locked={busy} onSelect={link_format => onRequestChange({ link_format })} /> : null}

          <div className="panel-divider" />

          <div className="section-heading">
            <div>
              {/* <p className="section-kicker">{t.newTask.outputKicker}</p> */}
              <h2>{t.newTask.outputSection}</h2>
            </div>
            <span className="section-hint">{t.newTask.outputHint}</span>
          </div>
          <TaskSettings recording={state.task.selectedFile ?? ""} key={state.task.selectedFile ?? "empty"}
            request={state.task.request}
            capabilities={state.capabilities}
            routing={state.routing}
            apiKeys={state.settings.api_keys}
            disabled={busy}
            onChange={onRequestChange}
            onOpenSettings={onOpenSettings}
          />

          <TaskPreflight onBlocked={setLowSpace} rows={state.task.selectedFile ? [{ ...state.task.request, input: state.task.selectedFile }] : []} />

          {reusePinned ? (
            <div className="inline-note tab-note" role="note">
              <span>{t.newTask.reuse.active}</span>
              <SakugaButton
                variant="secondary" compact
                disabled={busy}
                onClick={() => onRequestChange({ output: null })}
              >
                {t.newTask.reuse.cancel}
              </SakugaButton>
            </div>
          ) : reusable ? (
            <div className="inline-note tab-note" role="note">
              <span>{t.newTask.reuse.available}</span>
              <SakugaButton
                variant="secondary" compact
                disabled={busy}
                onClick={() => onReuse(reusable)}
              >
                {t.newTask.reuse.use}
              </SakugaButton>
            </div>
          ) : null}

          {state.task.error ? (
            <div className="error-banner" role="alert">
              <strong>
                {summarizeTaskError(state.task.error.message, language)}
              </strong>
              <Hint label={language === "ja" ? "エラーの詳細" : language === "en" ? "Error details" : "错误详情"} hint={state.task.error.message} />
              {state.task.error.code === "api_key_required" ? (
                <button type="button" className="text-button" onClick={() => onOpenSettings("gemini_free")}>{t.newTask.openKeyField}</button>
              ) : state.task.error.action === "open_agents" ? (
                <button type="button" className="text-button" onClick={() => onOpenSettings("agents")}>{t.newTask.settings.agentChoiceSetup}</button>
              ) : state.task.error.code === "route_unavailable" ? (
                <span>{t.newTask.routeError}</span>
              ) : null}
            </div>
          ) : null}

          {firstRun && hasFile ? (
            <div className="inline-note" role="note">
              {modelsReady
                ? t.newTask.firstRunNoticeWarm
                : t.newTask.firstRunNotice}
            </div>
          ) : null}

          {auto.panel}
          <div className="task-actions">
            <div>
              <strong>
                {resourcesBlocked
                  ? t.newTask.resourcesMissing
                  : lowSpace ? (language === "ja" ? "スペース不足が予想されます。" : language === "zh" ? "预计空间不足" : "Low disk space") : hasFile
                    ? t.newTask.canStart
                    : t.newTask.waitingFile}
              </strong>
              <span>
                {resourcesBlocked
                  ? t.newTask.resourcesMissingHint.replace(
                    "{resources}",
                    // Names, not ids: `uv` is the whole managed Python runtime,
                    // and the page this sends the user to calls it that.
                    missingResources
                      .map(
                        (resource) =>
                          t.resources.items[
                            resource.id as keyof typeof t.resources.items
                          ]?.title || resource.id,
                      )
                      .join("、"),
                  )
                  : lowSpace ? (language === "ja" ? "スペースが解放されたらもう一度確認してください。" : language === "zh" ? "释放空间后请重新检查" : "Free space and recheck") : hasFile
                    ? t.newTask.willDownload
                    : t.newTask.supportedFormats}
              </span>
            </div>
            {resourcesBlocked ? (
              // Not disabled: there is something to do about it, and the page
              // that does it is one click away.
              <SakugaButton
                onClick={onOpenResources}
              >
                {t.newTask.goToResources}
                <ArrowRight size={15} />
              </SakugaButton>
            ) : (
              <SakugaButton
                className="task-generate"
                disabled={!hasFile || busy || nameRejected || lowSpace || auto.invalid}
                busy={busy}
                onClick={()=>onStart(auto.after)}
              >
                {busy ? t.newTask.preparing : t.newTask.startGenerate}
                <ArrowRight size={15} />
              </SakugaButton>
            )}
          </div>
        </section>

        <EnvironmentPanel
          resources={state.resources}
          installs={state.resourceInstalls}
          submitting={submittingResources}
          busy={busy}
          onInstall={onInstallResource}
        />
      </div>
    </div>
  );
}
