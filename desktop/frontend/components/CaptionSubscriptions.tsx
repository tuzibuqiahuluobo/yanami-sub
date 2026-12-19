"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { desktopApi } from "@/lib/bridge";
import { saveUi, uiValue } from "@/lib/preferences";
import type { CaptionFeed, ChannelVideo, CaptionAccount } from "@/lib/types";
import { CaptionDialog } from "./ChannelControls";
import { useLanguage } from "./LanguageProvider";
import { SakugaCheck } from "./SakugaControls";

const preferences = () => ({
  automatic: uiValue("captionAutomatic", false),
  notify: uiValue("captionNotify", true),
  refresh: uiValue("captionRefresh", true),
});
const empty: CaptionFeed = { accounts: [], news: [], jobs: [], history: [], favorites: [] };
const when = (seconds: number) => new Date(seconds * 1000).toLocaleString();
const name = (url: string) => url.split("/").at(-2);
function describe(v: CaptionFeed["news"][number], zh: boolean) {
  return v.tracks.map(k => (v.revisions?.includes(k) ? (zh ? "修订 " : "Revised ") : (zh ? "新增 " : "New ")) +
    k.replace("manual:", zh ? "人工 " : "Manual ").replace("auto:", zh ? "自动 " : "Automatic ")).join(" · ");
}

function useFeed(enabled: boolean) {
  const [settings, setSettings] = useState(preferences);
  const [feed, setFeed] = useState(empty);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const lock = useRef(false);
  const zh = useLanguage().language === "zh";
  async function run(action: string, payload: Record<string, unknown> = {}) {
    if (lock.current) return;
    const id = ++sequence.current;
    const quiet = action === "list";
    if (!quiet) { lock.current = true; setBusy(true); setStatus(""); }
    try {
      const data = await desktopApi.captionSubscriptions(action, payload);
      if (id === sequence.current) setFeed(data);
    } catch (e) { setStatus(String(e)); }
    finally { if (!quiet) { lock.current = false; setBusy(false); } }
  }
  function preference(key: keyof typeof settings, on: boolean) {
    if (lock.current) return;
    const names = { automatic: "captionAutomatic", notify: "captionNotify", refresh: "captionRefresh" };
    saveUi({ [names[key]]: on });
    const next = { ...settings, [key]: on };
    setSettings(next);
    void run("settings", next);
  }
  useEffect(() => {
    if (!enabled) return;
    const prefs = preferences();
    setSettings(prefs);
    void run("settings", prefs);
    const timer = setInterval(() => { void run("list"); }, 8000);
    return () => clearInterval(timer);
  }, [enabled]);
  const news = feed.news.filter(v => settings.automatic || v.tracks.some(t => t.startsWith("manual:")));
  const unread = news.filter(v => !v.read);
  return { settings, preference, feed, busy, status: status || feed.fault, run, news, unread, zh };
}

const Feed = createContext<ReturnType<typeof useFeed> | null>(null);
export function useCaptions() { return useContext(Feed); }

export function CaptionProvider({ enabled, children, show }: { enabled: boolean; children: ReactNode; show: (v: ChannelVideo) => void }) {
  const model = useFeed(enabled);
  const { zh, unread, settings, run } = model;
  const dismiss = () => void run("read", { keys: unread.map(v => v.key) });
  return <Feed.Provider value={model}>{children}
    {settings.notify && unread.length > 0 && <CaptionDialog title={zh ? "有新字幕可下载" : "New captions available"} close={dismiss}>
      {unread.map(v => <button key={v.key} className="caption-news" onClick={() => { dismiss(); show(v); }}>
        <small>{name(v.account)} · {describe(v, zh)}</small><br />{v.title}</button>)}
      <button className="button button-secondary" onClick={() => model.preference("notify", false)}>{zh ? "不再提醒" : "Mute"}</button>
    </CaptionDialog>}
  </Feed.Provider>;
}

export function DownloadOptions({ account, videos }: { account?: CaptionAccount; videos?: ChannelVideo[] }) {
  const { run, zh, busy } = useCaptions()!;
  const cfg = account?.download;
  const [langs, setLangs] = useState(cfg?.languages ?? ["ja"]);
  const [custom, setCustom] = useState("");
  const [all, setAll] = useState(cfg?.all ?? false);
  const [fill, setFill] = useState(cfg ? !cfg.since : false);
  const choices = [["ja","日语"],["zh-Hans","简中"],["zh-Hant","繁中"],["en","英语"]];
  const languages = [...new Set([...langs,...custom.split(/[,，\s]+/).filter(Boolean)])];
  return <details className="caption-options">
    <summary>{videos ? (zh ? "批量下载" : "Batch download") + " · " + videos.length : (zh ? "自动保存设置" : "Auto-save")}</summary>
    <div className="channel-row">{choices.map(([id,label]) =>
      <SakugaCheck key={id} checked={langs.includes(id)} onChecked={on => setLangs(old => on ? [...old,id] : old.filter(x => x !== id))}>
        {zh ? label : id}</SakugaCheck>)}
      <input aria-label="Language codes" value={custom} placeholder={zh ? "其他语言代码，如 ko, de" : "Other codes, e.g. ko, de"} onChange={e => setCustom(e.target.value)} />
    </div>
    <p>{zh ? "按勾选顺序优先，优先人工字幕：" : "Selection order, prefer manual: "}{languages.join(" → ")}</p>
    <div className="channel-row">
      <SakugaCheck checked={all} onChecked={setAll}>{zh ? "下载所有选中语言" : "All selected languages"}</SakugaCheck>
      <SakugaCheck checked={fill} onChecked={setFill}>{videos ? (zh ? "重新下载，保留旧文件" : "Save another copy") :
        (zh ? "补齐历史和缺失文件" : "Include past and missing files")}</SakugaCheck>
      <button className="button button-primary" disabled={busy || !languages.length || videos?.length === 0}
        onClick={() => run(videos ? "batch" : "download", {account: account?.url, videos, languages, all, fill, force: fill})}>
        {zh ? "选择目录并保存 SRT" : "Choose SRT folder"}</button>
      {cfg && <button className="text-button" disabled={busy} onClick={() => run("stop",{account:account?.url})}>{zh ? "停止自动保存" : "Stop auto-save"}</button>}
    </div>
  </details>;
}

export function SubscriptionPanel({ browse, show }: { browse: (account: string) => void; show: (v: ChannelVideo) => void }) {
  const { settings, preference, feed, busy, run, news, unread, zh } = useCaptions()!;
  const [tab, setTab] = useState(0);
  const labels = zh ? ["订阅账号","特别关注","字幕更新","下载队列"] : ["Channels","Watching","Updates","Downloads"];
  const counts = [feed.accounts.length, feed.favorites.length, unread.length, feed.jobs.length];
  return <section className="caption-manager">
    <div className="channel-row">
      <SakugaCheck checked={settings.refresh} disabled={busy} onChecked={v => preference("refresh", v)}>{zh ? "运行时自动检查" : "Check while running"}</SakugaCheck>
      <SakugaCheck checked={settings.notify} disabled={busy} onChecked={v => preference("notify", v)}>{zh ? "新字幕弹窗" : "Notify me"}</SakugaCheck>
    </div>
    <div className="channel-row">{labels.map((label,i) => <button className={"button button-" + (tab === i ? "primary" : "secondary")}
      key={label} aria-pressed={tab === i} onClick={() => setTab(i)}>{label} · {counts[i]}</button>)}</div>
    {feed.active && <p role="status">{zh ? "正在处理：" : "Working: "}{feed.active}</p>}
    {tab === 0 && <>
      <p className="field-help">{zh ? "从频道页订阅。每 15 分钟查新视频，往期分批复查。历史首次检查不弹窗。暂停和取消在当前批次结束后生效。" : "Subscribe on a channel. New uploads every 15 min, older uploads in batches. Existing captions start silently. Pause and cancel take effect after this batch."}</p>
      {feed.accounts.map(c => <article key={c.url}>
        <div className="channel-row"><button className="text-button" onClick={() => browse(c.url)}>{name(c.url)}</button>
          <small>{c.last ? when(c.last) : (zh ? "等待首次检查" : "Waiting")} · {c.checked}/{c.total} · {zh ? "待查" : "Queued"} {c.pending} · {zh ? "失败" : "Errors"} {c.failures}
            {" · "}{zh ? "未读" : "Unread"} {unread.filter(v => v.account === c.url).length}</small>
        </div>
        {(c.error || c.indexError) && <p role="alert">{c.error || c.indexError}</p>}
        <div className="channel-row">
          {[["latest","检查最新"],["missing","检查缺失"],["retry","重试失败"],["full","完整检查"],
            c.paused ? ["resume","继续"] : ["pause","暂停"], ["cancel","取消扫描"],["remove","取消订阅"]].map(([action,label]) =>
            <button className="button button-secondary" key={action} disabled={busy} onClick={() => run(action,{account:c.url})}>{zh ? label : action}</button>)}
        </div>
        {c.download && <p>{c.download.languages.join(" → ")} · {c.download.path}</p>}
        <DownloadOptions key={JSON.stringify(c.download)} account={c} />
      </article>)}
    </>}
    {tab === 1 && <>
      <p className="field-help">{zh ? "在已订阅频道的视频下点「特别关注」，每 30 分钟优先检查字幕和人工修订。" : "Watch videos on a subscribed channel to prioritize track and revision checks every 30 minutes."}</p>
      {feed.favorites.map(v => <article key={v.account+v.id}>
        <button className="caption-news" onClick={() => show(v)}>{v.title}</button>
        <button className="text-button" disabled={busy} onClick={() => run("watch",{account:v.account,video:v,watch:false})}>{zh ? "取消关注" : "Unwatch"}</button>
      </article>)}
    </>}
    {tab === 2 && <>
      <button className="button button-secondary" disabled={busy || !unread.length} onClick={() => run("read",{keys:unread.map(v => v.key)})}>{zh ? "全部已读" : "Mark all read"}</button>
      {news.map(v => <button key={v.key} className="caption-news" onClick={() => { void run("read",{keys:[v.key]}); show(v); }}>
        <small>{v.read ? "" : "● "}{when(v.time)} · {name(v.account)} · {describe(v, zh)}</small><br/>{v.title}</button>)}
    </>}
    {tab === 3 && <>
      {feed.jobs.map(j => <article key={j.key}>
        <strong>{j.title} · {j.track || "SRT"}</strong>
        {j.error && <p>{j.error} · {(j.tries ?? 0) < 4 ? when(j.due) : (zh ? "需手动重试" : "Retry manually")}</p>}
        <div className="channel-row">
          {j.error && <button className="text-button" disabled={busy} onClick={() => run("retryJob",{key:j.key})}>{zh ? "重试" : "Retry"}</button>}
          <button className="text-button" disabled={busy} onClick={() => run("cancelJob",{key:j.key})}>{zh ? "取消" : "Cancel"}</button>
        </div>
      </article>)}
      <div className="channel-row"><h3>{zh ? "下载记录" : "History"}</h3>
        <button className="button button-secondary" disabled={busy} onClick={() => run("export")}>{zh ? "备份记录" : "Export"}</button>
        <button className="button button-secondary" disabled={busy} onClick={() => run("import")}>{zh ? "导入记录" : "Import"}</button>
      </div>
      {feed.history.map((r,i) => <button key={i} className="caption-news" onClick={() => show(r)}>{r.file} · {when(r.time)}</button>)}
    </>}
  </section>;
}
