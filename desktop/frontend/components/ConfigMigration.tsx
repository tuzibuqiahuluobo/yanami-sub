"use client";

import { useRef, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { ConfigMigrationPlan, ConfigMigrationResult } from "@/lib/types";
import { ConfirmDialog, type ConfirmDialogConfig } from "./ConfirmDialog";
import { useLanguage } from "./LanguageProvider";

export function migrationConfirmation(plan: ConfigMigrationPlan, language: string): ConfirmDialogConfig {
  const zh = language === "zh";
  return {
    id: "core-media-migration",
    allowRemember: false,
    title: language === "ja" ? "この設定をバックアップして変換しますか?" : zh ? "备份并转换这份配置？" : "Back up and convert this configuration?",
    message: (language === "ja" ? "元の構成と既存のカスタムモデルのリストをバックアップしてから、以下の変更を適用します。モデルを切り替えたり、タスクを開始したりしません。\n" : zh ? "先备份原配置及现有的自定义模型清单，再应用以下更改；不切换模型、不启动任务。\n" :
      "Back up the config and any custom model catalog, then apply only these changes. No model switch or task run.\n") +
      plan.config_path + "\n" + plan.changes.join("; "),
    confirmLabel: language === "ja" ? "バックアップと適用" : zh ? "备份并应用" : "Back up and apply",
    cancelLabel: language === "ja" ? "キャンセル" : zh ? "取消" : "Cancel",
  };
}

export function ConfigMigration({ onApplied }: { onApplied?: () => Promise<void> }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [plan, setPlan] = useState<ConfigMigrationPlan | null>(null);
  const [result, setResult] = useState<ConfigMigrationResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function preview() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setResult(null); setPlan(null);
    try { setPlan(await desktopApi.previewConfigMigration()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function apply() {
    if (inFlight.current || !plan || plan.status !== "ready") return;
    inFlight.current = true; setBusy(true); setConfirm(false); setError("");
    try {
      const applied = await desktopApi.applyConfigMigration(plan.token, true);
      setResult(applied); setPlan(null);
      try { await onApplied?.(); }
      catch { setError(language === "ja" ? "設定は更新されましたが、インターフェイスの更新に失敗しました。アプリを再起動してください。" : zh ? "配置已更新，但界面刷新失败；请重启应用。" : "Config updated, but the view could not refresh. Restart the app."); }
    } catch (failure) {
      setPlan(null);  // A stale or blocked preview must be regenerated.
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { inFlight.current = false; setBusy(false); }
  }

  return <div className="routing-config-migration">
    <div className="routing-actions">
      <span>{language === "ja" ? "旧設定の変換 · Decision 1 → 2" : zh ? "旧版配置转换 · Decision 1 → 2" : "Legacy configuration conversion · Decision 1 → 2"}</span>
      <button type="button" className="button button-secondary button-compact" disabled={busy} onClick={() => void preview()}>
        {busy ? (language === "ja" ? "処理中..." : zh ? "正在处理…" : "Working…") : (language === "ja" ? "プレビュー変換" : zh ? "预览转换" : "Preview conversion")}
      </button>
    </div>
    <p className="field-hint">{language === "ja" ? "古いメディア設定を変換し、モデル ID と PSV モデル ディレクトリが変更されます。プレビューはファイルを変更せず、前のバックアップが適用されます。オフラインモデル、SOCKS エージェント、または競合は、手作業で審査されます。" : zh ? "转换旧媒体设置、已改名的模型标识与 PSV 模型目录；预览不改文件，应用前备份。已下线模型、SOCKS 代理或冲突仍需人工审阅。" :
      "Convert legacy media settings, renamed model IDs and PSV catalogs. Preview is read-only and Apply keeps backups. Retired models, SOCKS proxies and conflicts still need review."}</p>
    {plan ? <div aria-live="polite">
      <code style={{ overflowWrap: "anywhere" }}>{plan.config_path}</code>
      {plan.changes.length ? <><p>{language === "ja" ? "変更予定 (未書き込み)" : zh ? "拟更改（尚未写入）" : "Proposed changes (not applied)"}</p>
        <ul>{plan.changes.map((change,i) => <li key={i}>{change}</li>)}</ul></> : null}
      {plan.issues.map((issue) => <p className="routing-error" key={issue}>{issue}</p>)}
      {plan.status === "ready" ? <button type="button" className="button button-primary button-compact" disabled={busy} onClick={() => setConfirm(true)}>
        {language === "ja" ? "変更を確認..." : zh ? "确认更改…" : "Review and confirm…"}
      </button> : plan.status === "current" ? <p>{language === "ja" ? "変換する古い設定はありません。" : zh ? "没有需要转换的旧设置。" : "No legacy settings to convert."}</p>
        : plan.status === "legacy" ? <p>{language === "ja" ? "現在のカーネルでは、この変換は有効になっていません。" : zh ? "当前内核尚不启用此转换。" : "Conversion is not enabled for this core."}</p> : null}
    </div> : null}
    {result ? <p role="status">{language === "ja" ? "設定が更新されました。プライベートバックアップ:" : zh ? "配置已更新。私有备份：" : "Configuration updated. Private backup: "}<code style={{ overflowWrap: "anywhere" }}>{result.backup_path}</code>
      {result.restart_required ? (language === "ja" ? " アプリを再起動して実行設定を更新してください。" : zh ? " 请重启应用以刷新运行配置。" : " Restart the app to refresh the runtime configuration.") : null}</p> : null}
    {error ? <p className="routing-error" role="alert">{error}</p> : null}
    {plan ? <ConfirmDialog config={migrationConfirmation(plan, language)} open={confirm} onConfirm={() => void apply()} onCancel={() => setConfirm(false)} /> : null}
  </div>;
}
