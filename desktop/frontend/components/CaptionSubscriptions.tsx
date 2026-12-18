"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { desktopApi } from "@/lib/bridge";
import { saveUi, uiValue } from "@/lib/preferences";
import type { CaptionFeed, ChannelVideo } from "@/lib/types";
import { CaptionDialog } from "./ChannelControls";
import { useLanguage } from "./LanguageProvider";
import { SakugaCheck } from "./SakugaControls";

const preferences = () => ({
  automatic: uiValue("captionAutomatic", false),
  notify: uiValue("captionNotify", true),
  refresh: uiValue("captionRefresh", true),
});

function useFeed(enabled: boolean) {
  const [settings, setSettings] = useState(preferences);
  const [feed, setFeed] = useState<CaptionFeed>({ accounts: [] });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [news, setNews] = useState<ChannelVideo[]>([]);
  const [alert, setAlert] = useState<ChannelVideo[]>([]);
  const lock = useRef(false);
  const zh = useLanguage().language === "zh";
  function preference(key: keyof typeof settings, on: boolean) {
    saveUi({ [{automatic:"captionAutomatic", notify:"captionNotify", refresh:"captionRefresh"}[key]]: on });
    setSettings(prev => ({ ...prev, [key]: on }));
    if (key === "automatic" && !on) { setNews([]); setAlert([]); }
  }
  async function run(action: "list" | "check" | "add" | "remove" | "download", account = "", language = "") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setStatus("");
    try {
      const updates: ChannelVideo[] = [];
      const errors: string[] = [];
      for (const key of (action === "check" && !account ? feed.accounts : [account])) {
        try {
          const next = action === "download" ? await desktopApi.configureCaptionDownload(key, language)
            : await desktopApi.captionSubscriptions(action, key, settings.automatic);
          setFeed(next);
          updates.push(...next.updates ?? []);
          errors.push(...next.errors ?? []);
        } catch (error) { errors.push(String(error)); }
      }
      if (updates.length) {
        setNews(prev => Array.from(new Map([...updates, ...prev].map(v => [v.id, v])).values()).slice(0, 100));
        if (uiValue("captionNotify", true)) setAlert(prev => [...updates, ...prev]);
      }
      if (errors.length) setStatus((zh ? "未全部完成，可重试：" : "Incomplete, retry: ") + errors[0]);
      else if (action === "check") setStatus(zh ? `本轮检查完成 · ${updates.length} 个视频有新字幕` : `Checked · ${updates.length} videos with new captions`);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (enabled) { setSettings(preferences()); void run("list"); }
  }, [enabled]);
  const latest = useRef(run);
  latest.current = run;
  const accounts = feed.accounts.join("\n");
  useEffect(() => {
    if (!enabled || !settings.refresh || !accounts) return;
    const check = () => void latest.current("check");
    const first = setTimeout(check, 15000);
    const timer = setInterval(check, 30 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [enabled, settings.refresh, accounts]);
  return { settings, preference, feed, busy, status, run, news, alert, setAlert };
}

const Feed = createContext<ReturnType<typeof useFeed> | null>(null);
export function useCaptions() { return useContext(Feed); }

export function CaptionProvider({ enabled, children, show }: { enabled: boolean; children: ReactNode; show: (v: ChannelVideo) => void }) {
  const model = useFeed(enabled);
  const zh = useLanguage().language === "zh";
  return <Feed.Provider value={model}>{children}
    {!!model.alert.length && <CaptionDialog title={zh ? "有新字幕可下载" : "New captions available"} close={() => model.setAlert([])}>
      {model.alert.map(v => <button key={v.id} className="caption-news" onClick={() => { model.setAlert([]); show(v); }}>{v.title}</button>)}
      <button className="button button-secondary" onClick={() => { model.preference("notify", false); model.setAlert([]); }}>{zh ? "不再提醒" : "Don't remind me"}</button>
    </CaptionDialog>}
  </Feed.Provider>;
}

export function SubscriptionPanel({ browse, show }: { browse: (account: string) => void; show: (v: ChannelVideo) => void }) {
  const model = useCaptions();
  const zh = useLanguage().language === "zh";
  const [language, setLanguage] = useState("ja");
  if (!model) return null;
  const { settings, preference, feed, busy, run, news } = model;
  return <details className="caption-subs">
    <summary>{zh ? "我的订阅" : "Subscriptions"} · {feed.accounts.length} {busy && (zh ? " · 正在处理…" : " · Working…")}</summary>
    <div className="channel-row">
      <SakugaCheck checked={settings.refresh} disabled={busy} onChecked={v => preference("refresh", v)}>{zh ? "运行期间每 30 分钟检查" : "Check every 30 min while running"}</SakugaCheck>
      <SakugaCheck checked={settings.notify} onChecked={v => preference("notify", v)}>{zh ? "新字幕弹窗" : "Notify me"}</SakugaCheck>
      <button className="button button-secondary" disabled={busy || !feed.accounts.length} onClick={() => run("check")}>{zh ? "立即检查" : "Check now"}</button>
    </div>
    <p className="field-help">{zh ? "打开频道后点「订阅」。每轮检查最新视频和一批往期视频。默认只提醒；指定目录后，每轮还会保存匹配的 SRT（含旧视频），不会覆盖已有文件。" : "Open a channel to subscribe. Checks the newest upload and a rotating batch of older videos. Choose a folder to also save matching SRT files, including older videos. Never overwrites."}</p>
    {!!feed.accounts.length && <label className="channel-row">{zh ? "自动保存语言代码" : "Auto-save language"}<input value={language} maxLength={40} placeholder="ja / en / zh-Hans" onChange={e => setLanguage(e.target.value)} /></label>}
    {feed.accounts.map(account => {
      const config = feed.downloads?.[account];
      return <div key={account} className="channel-row">
        <button className="text-button" onClick={() => browse(account)}>{account.split("/").at(-2)}</button>
        <button className="button button-secondary" disabled={busy || (!config && !language.trim())} onClick={() => run("download", account, config ? "" : language.trim())}>
          {config ? (zh ? "停止自动保存" : "Stop auto-save") : (zh ? "选择自动保存目录" : "Auto-save to…")}</button>
        <button className="text-button" disabled={busy} onClick={() => run("remove", account)}>{zh ? "取消订阅" : "Unsubscribe"}</button>
        {config && <small>{config.language} · {config.path}</small>}
      </div>;
    })}
    {news.map(v => <button key={v.id} className="caption-news" onClick={() => show(v)}>{v.title}</button>)}
  </details>;
}
