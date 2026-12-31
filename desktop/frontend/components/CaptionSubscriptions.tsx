"use client";
import { interfaceMessage } from "@/lib/interfaceMessages";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { desktopApi } from "@/lib/bridge";
import { saveUi, uiValue } from "@/lib/preferences";
import type { CaptionFeed, ChannelVideo, CaptionAccount } from "@/lib/types";
import { CaptionDialog } from "./ChannelControls";
import { useLanguage } from "./LanguageProvider";
import { UiCheck } from "./Controls";

const preferences = () => ({
  automatic: uiValue("captionAutomatic", false),
  notify: uiValue("captionNotify", true),
  refresh: uiValue("captionRefresh", true),
});
const empty: CaptionFeed = { accounts: [], news: [], jobs: [], history: [], favorites: [] };
const when = (seconds: number) => new Date(seconds * 1000).toLocaleString();
const name = (url: string) => url.split("/").at(-2);
function describe(v: CaptionFeed["news"][number], zh: boolean, language: string) {
  return v.tracks.map(k => (v.revisions?.includes(k) ? (language === "ja" ? "リビジョン " : zh ? "修订 " : "Revised ") : (language === "ja" ? "追加 " : zh ? "新增 " : "New ")) +
    k.replace("manual:", language === "ja" ? "手動 " : zh ? "人工 " : "Manual ").replace("auto:", language === "ja" ? "自動 " : zh ? "自动 " : "Automatic ")).join(" · ");
}

export function captionError(error: string, language: string) {
  if (/sign in to confirm|not a bot/i.test(error)) return language==="zh"?"YouTube 要求登录验证，请在上方载入会话后重试。":language==="ja"?"YouTube のログイン確認が必要です。セッションを読み込んで再試行してください。":"YouTube requires sign-in. Load a session above and retry.";
  if (/no matching manual/i.test(error)) return language==="zh"?"没有匹配的人工字幕，可尝试包含自动字幕。":language==="ja"?"一致する手動字幕がありません。自動字幕もお試しください。":"No matching manual track. Try including automatic captions.";
  if (/no matching track/i.test(error)) return language==="zh"?"没有所选语言的字幕":language==="ja"?"選択した言語の字幕がありません":"No captions in the selected languages";
  return error;
}

function useFeed(enabled: boolean) {
  const [settings, setSettings] = useState(preferences);
  const [feed, setFeed] = useState(empty);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const lock = useRef(false);
  const { language } = useLanguage();
  const zh = language === "zh";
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
  return { settings, preference, feed, busy, status: interfaceMessage(status || feed.fault || "", language), run, news, unread, zh, language };
}

const Feed = createContext<ReturnType<typeof useFeed> | null>(null);
export function useCaptions() { return useContext(Feed); }

export function CaptionProvider({ enabled, children, show }: { enabled: boolean; children: ReactNode; show: (v: ChannelVideo) => void }) {
  const model = useFeed(enabled);
  const { zh, language, unread, settings, run } = model;
  const dismiss = () => void run("read", { keys: unread.map(v => v.key) });
  return <Feed.Provider value={model}>{children}
    {settings.notify && unread.length > 0 && <CaptionDialog title={language === "ja" ? "新しい字幕がダウンロードできます" : zh ? "有新字幕可下载" : "New captions available"} close={dismiss}>
      {unread.map(v => <button key={v.key} className="caption-news" onClick={() => { dismiss(); show(v); }}>
        <small>{name(v.account)} · {describe(v, zh, language)}</small><br />{v.title}</button>)}
      <button className="button button-secondary" onClick={() => model.preference("notify", false)}>{language === "ja" ? "今後通知しない" : zh ? "不再提醒" : "Mute"}</button>
    </CaptionDialog>}
  </Feed.Provider>;
}

export function DownloadOptions({ account, videos }: { account?: CaptionAccount; videos?: ChannelVideo[] }) {
  const { run, zh, language, busy, feed } = useCaptions()!;
  const selected = new Set(videos?.map(v=>v.id));
  const jobs = feed.jobs.filter(job=>selected.has(job.id));
  const errors = jobs.filter(job=>job.error);
  const saved = feed.history.filter(row=>selected.has(row.id));
  const tr = (cn:string,en:string,ja:string)=>zh?cn:language==="ja"?ja:en;
  const cfg = account?.download;
  const [langs, setLangs] = useState(cfg?.languages ?? ["ja"]);
  const [custom, setCustom] = useState("");
  const [all, setAll] = useState(cfg?.all ?? false);
  const [fill, setFill] = useState(cfg ? !cfg.since : false);
  const choices = [["ja","日语"],["zh-Hans","简中"],["zh-Hant","繁中"],["en","英语"]];
  const languages = [...new Set([...langs,...custom.split(/[,，\s]+/).filter(Boolean)])];
  return <details className="caption-options">
    <summary>{videos ? (language === "ja" ? "一括ダウンロード" : zh ? "批量下载" : "Batch download") + " · " + videos.length : (language === "ja" ? "自動保存の設定" : zh ? "自动保存设置" : "Auto-save")}</summary>
    <div className="channel-row">{choices.map(([id,label]) =>
      <UiCheck key={id} checked={langs.includes(id)} onChecked={on => setLangs(old => on ? [...old,id] : old.filter(x => x !== id))}>
        {zh ? label : (new Intl.DisplayNames([language], { type: "language" }).of(id) ?? id)}</UiCheck>)}
      <input aria-label={zh ? "语言代码" : language === "ja" ? "言語コード" : "Language codes"} value={custom} placeholder={language === "ja" ? "他の言語コード (例: ko, de)" : zh ? "其他语言代码，如 ko, de" : "Other codes, e.g. ko, de"} onChange={e => setCustom(e.target.value)} />
    </div>
    <p>{language === "ja" ? "選択順に取得します。手動字幕を優先：" : zh ? "按勾选顺序优先，优先人工字幕：" : "Selection order, prefer manual: "}{languages.join(" → ")}</p>
    <div className="channel-row">
      <UiCheck checked={all} onChecked={setAll}>{language === "ja" ? "選択したすべての言語をダウンロード" : zh ? "下载所有选中语言" : "All selected languages"}</UiCheck>
      <UiCheck checked={fill} onChecked={setFill}>{videos ? (language === "ja" ? "古いファイルを再ダウンロードして保存する" : zh ? "重新下载，保留旧文件" : "Save another copy") :
        (language === "ja" ? "補足履歴と不足ファイル" : zh ? "补齐历史和缺失文件" : "Include past and missing files")}</UiCheck>
      <button className="button button-primary" disabled={busy || !languages.length || videos?.length === 0}
        onClick={() => run(videos ? "batch" : "download", {account: account?.url, videos, languages, all, fill, force: fill})}>
        {language === "ja" ? "ディレクトリを選択して SRT を保存" : zh ? "选择目录并保存 SRT" : "Choose SRT folder"}</button>
      {cfg && <button className="text-button" disabled={busy} onClick={() => run("stop",{account:account?.url})}>{language === "ja" ? "自動保存を停止" : zh ? "停止自动保存" : "Stop auto-save"}</button>}
    </div>
    {videos && <div role="status" aria-live="polite">
      <small>{tr("所选视频 · 队列","Selected · Queue","選択中 · キュー")} {jobs.length-errors.length} · {tr("异常","Errors","エラー")} {errors.length} · {tr("保存记录","Saved records","保存履歴")} {saved.length}</small>
      {errors.slice(0,5).map(job=><div className="channel-row" key={job.key}>
        <span style={{flex:"1 1 240px",overflowWrap:"anywhere"}}>{job.title} · {captionError(job.error!,language)}</span>
        <button type="button" className="button button-secondary button-compact" disabled={busy} onClick={()=>void run("retryJob",{key:job.key})}>{tr("重试","Retry","再試行")}</button>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void run("cancelJob",{key:job.key})}>{tr("移除","Remove","削除")}</button>
      </div>)}
      {jobs.length>0 && <p>{tr("全部记录：我的订阅 → 下载队列","See Subscriptions → Downloads","登録チャンネル → ダウンロードキュー")}</p>}
    </div>}
  </details>;
}

export function SubscriptionPanel({ browse, show }: { browse: (account: string) => void; show: (v: ChannelVideo) => void }) {
  const { settings, preference, feed, busy, run, news, unread, zh, language } = useCaptions()!;
  const [tab, setTab] = useState(0);
  const labels = language === "ja" ? ["アカウントを登録","お気に入り","字幕の更新","ダウンロードキュー"] : zh ? ["订阅账号","特别关注","字幕更新","下载队列"] : ["Channels","Watching","Updates","Downloads"];
  const counts = [feed.accounts.length, feed.favorites.length, unread.length, feed.jobs.length];
  return <section className="caption-manager">
    <div className="channel-row">
      <UiCheck checked={settings.refresh} disabled={busy} onChecked={v => preference("refresh", v)}>{language === "ja" ? "実行時に自動チェックする" : zh ? "运行时自动检查" : "Check while running"}</UiCheck>
      <UiCheck checked={settings.notify} disabled={busy} onChecked={v => preference("notify", v)}>{language === "ja" ? "新しい字幕のポップアップ" : zh ? "新字幕弹窗" : "Notify me"}</UiCheck>
    </div>
    <div className="channel-row">{labels.map((label,i) => <button className={"button button-" + (tab === i ? "primary" : "secondary")}
      key={label} aria-pressed={tab === i} onClick={() => setTab(i)}>{label} · {counts[i]}</button>)}</div>
    {feed.active && <p role="status">{language === "ja" ? "処理中:" : zh ? "正在处理：" : "Working: "}{feed.active}</p>}
    {tab === 0 && <>
      <p className="field-help">{language === "ja" ? "チャンネルページから購読します。15 分ごとに新しいビデオがチェックされます。過去のレビューは、初めて確認されます。現在のバッチが終了すると、一時停止およびキャンセルが有効になります。" : zh ? "从频道页订阅。每 15 分钟查新视频，往期分批复查。历史首次检查不弹窗。暂停和取消在当前批次结束后生效。" : "Subscribe on a channel. New uploads every 15 min, older uploads in batches. Existing captions start silently. Pause and cancel take effect after this batch."}</p>
      {feed.accounts.map(c => <article key={c.url}>
        <div className="channel-row"><button className="text-button" onClick={() => browse(c.url)}>{name(c.url)}</button>
          <small>{c.last ? when(c.last) : (language === "ja" ? "最初のチェックを待つ" : zh ? "等待首次检查" : "Waiting")} · {c.checked}/{c.total} · {language === "ja" ? "未確認" : zh ? "待查" : "Queued"} {c.pending} · {language === "ja" ? "失敗" : zh ? "失败" : "Errors"} {c.failures}
            {" · "}{language === "ja" ? "未読" : zh ? "未读" : "Unread"} {unread.filter(v => v.account === c.url).length}</small>
        </div>
        {(c.error || c.indexError) && <p role="alert">{interfaceMessage(c.error || c.indexError || "", language)}</p>}
        <div className="channel-row">
          {[["latest","检查最新"],["missing","检查缺失"],["retry","重试失败"],["full","完整检查"],
            c.paused ? ["resume","继续"] : ["pause","暂停"], ["cancel","取消扫描"],["remove","取消订阅"]].map(([action,label]) =>
            <button className="button button-secondary" key={action} disabled={busy} onClick={() => run(action,{account:c.url})}>{zh ? label : (language === "ja" ? { latest: "最新を確認", missing: "未取得分を確認", retry: "失敗分を再試行", full: "全件確認", resume: "再開", pause: "一時停止", cancel: "確認を中止", remove: "登録解除" } : { latest: "Check latest", missing: "Check missing", retry: "Retry failed", full: "Full scan", resume: "Resume", pause: "Pause", cancel: "Cancel scan", remove: "Unsubscribe" })[action]}</button>)}
        </div>
        {c.download && <p>{c.download.languages.join(" → ")} · {c.download.path}</p>}
        <DownloadOptions key={JSON.stringify(c.download)} account={c} />
      </article>)}
    </>}
    {tab === 1 && <>
      <p className="field-help">{language === "ja" ? "サブスクライバー チャンネルのビデオで「特別な注意」をタップすると、30 分ごとに字幕と手作業による修正が優先されます。" : zh ? "在已订阅频道的视频下点「特别关注」，每 30 分钟优先检查字幕和人工修订。" : "Watch videos on a subscribed channel to prioritize track and revision checks every 30 minutes."}</p>
      {feed.favorites.map(v => <article key={v.account+v.id}>
        <button className="caption-news" onClick={() => show(v)}>{v.title}</button>
        <button className="text-button" disabled={busy} onClick={() => run("watch",{account:v.account,video:v,watch:false})}>{language === "ja" ? "ウォッチを外す" : zh ? "取消关注" : "Unwatch"}</button>
      </article>)}
    </>}
    {tab === 2 && <>
      <button className="button button-secondary" disabled={busy || !unread.length} onClick={() => run("read",{keys:unread.map(v => v.key)})}>{language === "ja" ? "すべて既読" : zh ? "全部已读" : "Mark all read"}</button>
      {news.map(v => <button key={v.key} className="caption-news" onClick={() => { void run("read",{keys:[v.key]}); show(v); }}>
        <small>{!v.read && <span className="unread-dot" aria-hidden="true" />}{when(v.time)} · {name(v.account)} · {describe(v, zh, language)}</small><br/>{v.title}</button>)}
    </>}
    {tab === 3 && <>
      {feed.jobs.map(j => <article key={j.key}>
        <strong>{j.title} · {j.track || "SRT"}</strong>
        {j.error && <p>{captionError(j.error,language)} · {(j.tries ?? 0) < 4 ? when(j.due) : (language === "ja" ? "手動で再試行する" : zh ? "需手动重试" : "Retry manually")}</p>}
        <div className="channel-row">
          {j.error && <button className="text-button" disabled={busy} onClick={() => run("retryJob",{key:j.key})}>{language === "ja" ? "再試行" : zh ? "重试" : "Retry"}</button>}
          <button className="text-button" disabled={busy} onClick={() => run("cancelJob",{key:j.key})}>{language === "ja" ? "キャンセル" : zh ? "取消" : "Cancel"}</button>
        </div>
      </article>)}
      <div className="channel-row"><h3>{language === "ja" ? "ダウンロード履歴" : zh ? "下载记录" : "History"}</h3>
        <button className="button button-secondary" disabled={busy} onClick={() => run("export")}>{language === "ja" ? "バックアップログ" : zh ? "备份记录" : "Export"}</button>
        <button className="button button-secondary" disabled={busy} onClick={() => run("import")}>{language === "ja" ? "レコードをインポート" : zh ? "导入记录" : "Import"}</button>
      </div>
      {feed.history.map((r,i) => <button key={i} className="caption-news" onClick={() => show(r)}>{r.file} · {when(r.time)}</button>)}
    </>}
  </section>;
}
