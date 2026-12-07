"use client";

import { useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { CoreToolResult, DesktopApi } from "@/lib/types";
import { useLanguage } from "./LanguageProvider";

export function CoreToolsPanel() {
  const zh = useLanguage().language === "zh";
  const [data, setData] = useState<CoreToolResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: Parameters<DesktopApi["coreTool"]>[0], item?: string) {
    setBusy(true); setError("");
    try { setData(await desktopApi.coreTool(action, item)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  return <details className="primary-panel core-tools-panel">
    <summary>{zh ? "官方游戏术语表" : "Official game glossaries"}</summary>
    <p className="field-help">{zh ? "下载后，核心会按任务语境匹配相关游戏专名。下载术语表不调用模型。" : "The core matches installed terms to the task context. Fetching a glossary does not call a model."}</p>
    <button type="button" className="button button-secondary" disabled={busy} onClick={() => void run("glossaries")}>
      {busy ? (zh ? "处理中…" : "Working…") : (zh ? "读取列表" : "Load list")}
    </button>
    {data?.games?.map(row => <div className="core-tool-row" key={row.name}><span>{row.name}</span>
      <button type="button" className="button button-secondary button-compact" disabled={busy || row.installed}
        onClick={() => void run("fetch_glossary", row.name)}>{row.installed ? (zh ? "已安装" : "Installed") : (zh ? "下载" : "Download")}</button>
    </div>)}
    {data && !data.games?.length ? <p className="field-help" role="status">{zh ? "暂无术语表。" : "No glossaries available."}</p> : null}
    {error ? <p className="api-key-error" role="alert">{error}</p> : null}
  </details>;
}
