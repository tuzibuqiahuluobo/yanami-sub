"use client";
import { useEffect, useRef } from "react";
import { desktopApi } from "@/lib/bridge";
import { playNotification } from "@/lib/notificationSound";
import { useLanguage } from "./LanguageProvider";
import { useToast } from "./ToastProvider";

/** One global observer, even when the queue page is unmounted. */
export function BatchCompletionObserver({ enabled }: { enabled: boolean }) {
  const { language } = useLanguage();
  const { showSuccess, showNotice } = useToast();
  const lastRun = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false, inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const current = await desktopApi.getBatchCompletion(lastRun.current);
        if (stopped || !current) return;
        lastRun.current = current.run_id;
        const { done, failed, skipped } = current;
        const succeeded = current.state === "completed" && done > 0 && !failed && !skipped;
        const message = language === "ja" ? `一括処理終了：完了 ${done}、失敗 ${failed}、一部完了・スキップ ${skipped}。ログ：${current.log_path}` : language === "en" ? `Batch ended: ${done} complete, ${failed} failed, ${skipped} partial/skipped. Log: ${current.log_path}` : `批处理结束：完成 ${done}，失败 ${failed}，部分完成/跳过 ${skipped}。日志：${current.log_path}`;
        (succeeded ? showSuccess : showNotice)(message, `batch-ended-${current.batch_id}-${current.run_id}`);
        if (succeeded) void playNotification("batch");
      } catch { /* Keep observed state through bridge failures. */ }
      finally { inFlight = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [enabled, language, showSuccess, showNotice]);
  return null;
}
