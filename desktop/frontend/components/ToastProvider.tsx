"use client";

import { Check, CircleAlert, X } from "lucide-react";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { formatBytes, formatPercent } from "@/lib/formatters";
import { motionIsReduced } from "@/lib/useExitPresence";
import type { TaskState } from "@/lib/state";
import type { ProcessingStage, Route, UpdateInstallSnapshot } from "@/lib/types";

import { useLanguage } from "./LanguageProvider";
import { useSakugaMotion } from "./SakugaControls";


interface ToastItem {
  id: string;
  instance: number;
  message: string;
  notice?: boolean;
  leaving?: boolean;
}

interface ToastContextValue {
  toasts: ToastItem[];
  showSuccess: (message: string, id?: string) => void;
  showNotice: (message: string, id?: string) => void;
  dismiss: (instance: number) => void;
  remove: (instance: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);


export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const remove = useCallback((instance: number) => {
    setToasts((current) => current.filter((toast) => toast.instance !== instance));
  }, []);
  const dismiss = useCallback((instance: number) => {
    if (motionIsReduced()) return remove(instance);
    setToasts((current) => current.map((toast) => toast.instance === instance ? { ...toast, leaving: true } : toast));
  }, [remove]);

  const showToast = useCallback((message: string, stableId?: string, notice = false) => {
    const instance = nextId.current += 1;
    const id = stableId ?? `success-${instance}`;
    setToasts((current) => {
      const active = current.filter((toast) => !toast.leaving && toast.id !== id).slice(-2);
      const activeInstances = new Set(active.map((toast) => toast.instance));
      const leaving = current.filter((toast) => !activeInstances.has(toast.instance))
        .map((toast) => ({ ...toast, leaving: true })).slice(-3);
      return [...leaving, ...active, { id, instance, message, notice }];
    });
  }, []);
  const showSuccess = useCallback((message: string, id?: string) => showToast(message, id), [showToast]);
  const showNotice = useCallback((message: string, id?: string) => showToast(message, id, true), [showToast]);

  return (
    <ToastContext.Provider value={{ toasts, showSuccess, showNotice, dismiss, remove }}>
      {children}
    </ToastContext.Provider>
  );
}


export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return { showSuccess: context.showSuccess, showNotice: context.showNotice };
}


function SuccessToast({
  toast,
  onDismiss,
  onRemove,
}: {
  toast: ToastItem;
  onDismiss: (instance: number) => void;
  onRemove: (instance: number) => void;
}) {
  const { t } = useLanguage();

  useEffect(() => {
    if (toast.leaving && motionIsReduced()) {
      onRemove(toast.instance);
      return;
    }
    const timer = toast.leaving
      ? window.setTimeout(() => onRemove(toast.instance), 220)
      : window.setTimeout(() => onDismiss(toast.instance), 4500);
    return () => window.clearTimeout(timer);
  }, [onDismiss, onRemove, toast.instance, toast.leaving]);

  return (
    <div className={`toast-item ${toast.notice ? "toast-notice" : "toast-success"}`} role="status"
      data-leaving={toast.leaving || undefined} inert={toast.leaving} aria-hidden={toast.leaving || undefined}
      onAnimationEnd={(event) => { if (toast.leaving && event.target === event.currentTarget && event.animationName === "toast-leave") onRemove(toast.instance); }}>
      <span className="toast-status-icon" aria-hidden="true">
        {toast.notice ? <CircleAlert size={14} /> : <Check size={14} strokeWidth={2.4} />}
      </span>
      <span className="toast-message">{toast.message}</span>
      <button type="button" className="toast-dismiss" aria-label={t.toast.close} onClick={() => onDismiss(toast.instance)}>
        <X size={14} />
      </button>
    </div>
  );
}

type ToastElement = HTMLElement & { show: (message: string) => void; hide: () => void };

function AnimatedSuccessToast({ toast, onRemove }: {
  toast: ToastItem;
  onRemove: (instance: number) => void;
}) {
  const { t } = useLanguage();
  const element = useRef<ToastElement>(null);

  useLayoutEffect(() => {
    const host = element.current;
    const bubble = host?.shadowRoot?.querySelector('[part="toast"]');
    if (!host || !bubble) return;
    // Both the close button and the upstream duration end by removing "on".
    // Remove our queue entry only after that exit animation finishes.
    const observer = new MutationObserver(() => {
      if (!bubble.classList.contains("on")) onRemove(toast.instance);
    });
    host.show(toast.message);
    observer.observe(bubble, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [onRemove, toast.instance, toast.message]);
  useLayoutEffect(() => {
    if (toast.leaving) element.current?.hide();
  }, [toast.leaving]);
  useLayoutEffect(() => {
    element.current?.shadowRoot?.querySelector('[part="close"]')?.setAttribute("aria-label", t.toast.close);
  }, [t.toast.close]);

  return createElement("sakuga-toast", { ref: element, className: "sakuga-toast", duration: "4.5", inert: toast.leaving });
}


function TaskProgressItem({ task }: { task: TaskState }) {
  const { t, language } = useLanguage();
  const progress = task.stageProgress?.stage === task.currentStage ? task.stageProgress : null;
  const percent = progress ? Math.min(100, Math.max(0, progress.completed / progress.total * 100)) : 0;
  const stageLabels: Record<ProcessingStage, string> = {
    vocal: t.processing.stages.vocal,
    aligned: t.processing.stages.aligned,
    stable: t.processing.stages.stable,
    "raw-srt": t.processing.stages.rawSrt,
    "translated-srt": t.processing.stages.translatedSrt,
    "final-srt": t.processing.stages.finalSrt,
    diarize: language === "ja" ? "話し手タグ" : language === "en" ? "Speaker labels" : "说话人标记",
    "speaker-tracks": language === "ja" ? "トラックのエクスポート" : language === "en" ? "Speaker exports" : "分轨导出",
  };

  return (
    <div className="toast-item update-progress-toast" role="status" aria-live="polite">
      <span className={`update-progress-ring${progress ? "" : " is-indeterminate"}`}
        role="progressbar" aria-label={t.processing.runningTitle}
        aria-valuemin={progress ? 0 : undefined} aria-valuemax={progress ? 100 : undefined}
        aria-valuenow={progress ? Math.round(percent) : undefined}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle className="update-ring-track" cx="12" cy="12" r="9" />
          <circle className="update-ring-value" cx="12" cy="12" r="9" pathLength="100"
            style={{ strokeDashoffset: progress ? 100 - percent : 72 }} />
        </svg>
      </span>
      <span className="update-progress-copy">
        <strong>{t.processing.runningTitle}</strong>
        <small>{(task.currentStage && stageLabels[task.currentStage]) || t.processing.starting}
          {progress ? ` · ${progress.completed}/${progress.total}` : ""}</small>
      </span>
    </div>
  );
}


function UpdateProgressItem({ install }: { install: UpdateInstallSnapshot }) {
  const { t } = useLanguage();
  const ready = install.state === "ready";
  const determinate = install.total > 0;
  const percent = determinate
    ? Math.min(100, Math.max(0, (install.downloaded / install.total) * 100))
    : 0;

  if (ready) {
    return (
      <div className="toast-item update-progress-toast is-ready" role="status" aria-live="polite">
        <span className="toast-status-icon" aria-hidden="true">
          <Check size={14} strokeWidth={2.4} />
        </span>
        <span className="toast-message">{t.toast.updateDownloaded}</span>
      </div>
    );
  }

  const downloading = install.phase === "downloading";
  return (
    <div className="toast-item update-progress-toast">
      <span
        className={`update-progress-ring${determinate ? "" : " is-indeterminate"}`}
        role="progressbar"
        aria-label={downloading ? t.toast.updateDownloading : t.toast.updateInstalling}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={determinate ? Math.round(percent) : undefined}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle className="update-ring-track" cx="12" cy="12" r="9" />
          <circle
            className="update-ring-value"
            cx="12"
            cy="12"
            r="9"
            pathLength="100"
            style={{ strokeDashoffset: determinate ? 100 - percent : 72 }}
          />
        </svg>
      </span>
      <span className="update-progress-copy">
        <strong>{downloading ? t.toast.updateDownloading : t.toast.updateInstalling}</strong>
        <small>
          {downloading && determinate
            ? `${formatPercent(install.downloaded, install.total)} · ${formatBytes(install.downloaded)} / ${formatBytes(install.total)}`
            : install.version}
        </small>
      </span>
    </div>
  );
}


export function ToastViewport({
  updateInstall,
  task,
  route,
}: {
  updateInstall: UpdateInstallSnapshot | null;
  task: TaskState;
  route: Route;
}) {
  const context = useContext(ToastContext);
  const animated = useSakugaMotion();
  const { t } = useLanguage();
  const [showCompletedUpdate, setShowCompletedUpdate] = useState(false);
  const activeUpdate =
    updateInstall?.state === "queued" || updateInstall?.state === "running";

  useEffect(() => {
    if (activeUpdate) {
      setShowCompletedUpdate(true);
      return;
    }
    if (updateInstall?.state !== "ready") {
      setShowCompletedUpdate(false);
      return;
    }
    setShowCompletedUpdate(true);
    const timer = window.setTimeout(() => setShowCompletedUpdate(false), 4500);
    return () => window.clearTimeout(timer);
  }, [activeUpdate, updateInstall?.state, updateInstall?.updated_at]);

  if (!context) {
    return null;
  }

  const showUpdate =
    updateInstall !== null &&
    (activeUpdate || (updateInstall.state === "ready" && showCompletedUpdate));
  const showTask = route !== "new-task" && task.phase === "running";

  if (!context.toasts.length && !showUpdate && !showTask) {
    return null;
  }

  return (
    <aside className="toast-viewport" aria-label={t.toast.notifications}>
      <div className="toast-list">
        {context.toasts.map((toast) => animated && !toast.notice ? (
          <AnimatedSuccessToast key={toast.instance} toast={toast} onRemove={context.remove} />
        ) : (
          <SuccessToast
            key={`${toast.id}-${toast.instance}`}
            toast={toast}
            onDismiss={context.dismiss}
            onRemove={context.remove}
          />
        ))}
      </div>
      {showTask ? <TaskProgressItem task={task} /> : null}
      {showUpdate ? <UpdateProgressItem install={updateInstall} /> : null}
    </aside>
  );
}
