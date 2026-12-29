"use client";
import { ReviewTimeline } from "./ReviewTimeline";

import {
  Check,
  ExternalLink,
  FileText,
  FolderOpen,
  RotateCcw,
  X,
} from "lucide-react";

import { fileName } from "@/lib/formatters";
import type { TaskState } from "@/lib/state";
import {
  preferredTaskOutput,
  taskOutputEntries,
} from "@/lib/subtitleOutputs";
import { StudioLinks } from "./VideoStudio";
import { useLanguage } from "./LanguageProvider";
import { useEffect, useState } from "react";
import { desktopApi } from "@/lib/bridge";


interface CompletedViewProps {
  onResume: (id: string) => void;
  task: TaskState;
  animateSavedSubtitle: boolean;
  onSavedAnimationEnd: () => void;
  onOpen: (path: string) => void;
  onReset: () => void;
}


export function CompletedView({
  onResume,
  task,
  animateSavedSubtitle,
  onSavedAnimationEnd,
  onOpen,
  onReset,
}: CompletedViewProps) {
  const { t, language } = useLanguage();
  const [logPath, setLogPath] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!task.taskId) return;
    let active = true;
    void desktopApi.getTaskLogPath(task.taskId).then((path) => {
      if (active) setLogPath(path);
    }).catch((caught) => { if (active) setError(String(caught)); });
    return () => { active = false; };
  }, [task.taskId]);
  const outputLabels: Record<string, string> = { ...t.completed.labels, finalAss: "ASS · " + t.completed.labels.finalSrt, rawAss: "ASS · " + t.completed.labels.rawSrt,
    reviewReport: language === "ja" ? "要確認 · 自動アップロード停止" : language === "en" ? "Review required · auto-upload blocked" : "待复核 · 已阻止自动上传" };
  const outputs = taskOutputEntries(task.outputs);
  const speakerOutputs = outputs.filter(([key]) => key.startsWith("speaker:"));
  const outputRow = ([key, path]: [string, string]) => (
    <button type="button" className="output-row" key={key} onClick={() => onOpen(path)}>
      <span className="output-icon"><FileText size={16} /></span>
      <span>
        <strong>{key.startsWith("speaker:") ? `${language === "ja" ? "話者別字幕" : language === "en" ? "Speaker export" : "分轨字幕"} · ${fileName(path)}`
          : key === "speakerTimeline" ? (language === "ja" ? "話し手タイムライン" : language === "en" ? "Speaker timeline" : "说话人时间线")
          : key === "speakerJudge" ? (language === "ja" ? "話し手裁判の記録" : language === "en" ? "Speaker judge report" : "说话人裁判记录")
          : outputLabels[key] ?? key}</strong>
        <small className="result-path">{path}</small>
      </span>
      <ExternalLink size={14} />
    </button>
  );
  const preferred = preferredTaskOutput(task.outputs);
  const rawFallback = ["translated-srt", "final-srt"].includes(task.request.stage)
    && Boolean(task.outputs.rawSrt)
    && !task.outputs.translatedSrt
    && !task.outputs.finalSrt;

  return (
    <div className="page completed-page">
      <header className="page-header">
        <div>
          {/* <p className="page-kicker">COMPLETED</p> */}
          <h1>{t.completed.readyTitle}</h1>
          <p>{task.selectedFile}</p>
        </div>
        <span className={`completion-badge${rawFallback ? " is-partial" : ""}`}>
          {rawFallback ? <X size={14} /> : <Check size={14} />}
          {rawFallback ? t.completed.rawFallbackBadge : t.completed.done}
        </span>
      </header>

      <section className="completed-card">
        {task.outputs.reviewReport && <ReviewTimeline key={task.outputs.reviewReport} path={task.outputs.reviewReport}/> }
        <div className="completed-summary">
          <div className={`success-mark${rawFallback ? " is-partial" : ""}`}
            data-saved-pop={animateSavedSubtitle || undefined}
            onAnimationEnd={onSavedAnimationEnd}>
            {rawFallback ? <X size={24} strokeWidth={2} /> : <Check size={24} strokeWidth={2} />}
          </div>
          <div>
            <p>{t.completed.summary}</p>
            <h2>{preferred ? fileName(preferred) : t.completed.fallbackName}</h2>
            <span>{rawFallback ? t.completed.rawFallback : t.completed.description}</span>
            {rawFallback && task.taskId && <>
              <p role="status">{task.statusMessage}</p>
              <button type="button" className="button button-primary" onClick={() => onResume(task.taskId!)}>
                {language === "ja" ? "翻訳を再試行" : language === "en" ? "Retry translation" : "重试翻译"}
              </button>
            </>}
          </div>
        </div>

        <div className="output-list">
          {task.request.speaker_tracks && task.request.speaker_tracks !== "off" && !outputs.some(([key]) => key.startsWith("speaker:")) ? <p className="inline-note" role="status">{language === "ja" ? "トラックの字幕は生成されません。タスクログを確認してください。通常の字幕はそのまま使用できます。" : language === "en" ? "No speaker export was produced. Review the task log; the normal subtitle result is still available." : "分轨字幕未产出，请检查任务日志；普通字幕结果仍可使用。"}</p> : null}
          {task.request.diarize?.startsWith("judge-") && ["translated-srt", "final-srt"].includes(task.request.stage) && !task.outputs.speakerJudge ? <p className="inline-note" role="status">{language === "ja" ? "今回の話者裁判報告は、オプションのステージログをご覧ください。" : language === "en" ? "No speaker-judge report was produced. Review the optional-stage log." : "本次未生成说话人裁判报告，请查看可选阶段日志。"}</p> : null}
          {outputs.filter(([key]) => !key.startsWith("speaker:")).map(outputRow)}
          {speakerOutputs.length ? <details className="speaker-output-group">
            <summary>{language === "ja" ? `元の話者別トラック（${speakerOutputs.length}）` : language === "en" ? `Raw speaker exports (${speakerOutputs.length})` : `原始说话人分轨（${speakerOutputs.length}）`}</summary>
            {speakerOutputs.map(outputRow)}
          </details> : null}
        </div>

        <div className="result-location"><strong>{language === "ja" ? "タスクログ" : language === "en" ? "Task log" : "任务日志"}</strong><code className="result-path">{logPath || (language === "ja" ? "ログが利用できません" : language === "en" ? "Log not available yet" : "日志暂不可用")}</code><button type="button" className="button button-secondary button-compact" disabled={!task.taskId} onClick={async () => { try { await desktopApi.openTaskLogLocation(task.taskId!); } catch (caught) { setError(String(caught)); } }}>{language === "ja" ? "ログの場所を開く" : language === "en" ? "Open log location" : "打开日志位置"}</button></div>
        {error ? <p role="alert" className="api-key-error">{error}</p> : null}
        <StudioLinks sources={[{origin:task.taskId || "",input:task.selectedFile || "",outputs:task.outputs,raw:rawFallback}]} />
        <div className="completed-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={onReset}
          >
            <RotateCcw size={14} />
            {t.completed.newTask}
          </button>
          {preferred ? (
            <button
              type="button"
              className="button button-primary"
              onClick={() => onOpen(preferred)}
            >
              <FolderOpen size={15} />
              {t.completed.openDirectory}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
