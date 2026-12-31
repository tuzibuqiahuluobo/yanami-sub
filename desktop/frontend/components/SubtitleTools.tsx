"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, Search } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { ChannelVideo } from "@/lib/types";
import { CaptionFilter } from "./ChannelControls";
import { DownloadOptions, SubscriptionPanel, useCaptions } from "./CaptionSubscriptions";
import { CaptionResults, VideoCaptions } from "./VideoCaptions";
import { useLanguage } from "./LanguageProvider";
import {ToolShelf,previewTools,useTools} from "./ToolShelf";
import { PremiereTool } from "./PremiereTool";
import { FlowOcrTool } from "./FlowOcrTool";
import { useStudio, VideoStudio } from "./VideoStudio";
import { UiButton } from "./Controls";

// Share a bounded thumbnail cache across tool switches. Leave HTTP revalidation
// to the browser; a failed image never disables the clickable title.
const covers = new Map<string, string>();
function Cover({ id }: { id: string }) {
  const url = "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg";
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="cover-missing" aria-hidden="true">▶</span>;
  return <img src={covers.get(id) || url} loading="lazy" decoding="async" alt="" crossOrigin="anonymous" referrerPolicy="no-referrer"
    onError={() => setFailed(true)} onLoad={e => {
      if (covers.has(id)) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 320; canvas.height = 180;
        canvas.getContext("2d")?.drawImage(e.currentTarget, 0, 0, 320, 180);
        covers.set(id, canvas.toDataURL("image/jpeg", 0.85));
        if (covers.size > 100) covers.delete(covers.keys().next().value!);
      } catch { /* Cross-origin images can still use the browser's HTTP cache. */ }
    }} />;
}

export function SubtitleTools({ onOpenResources, initialOcrVideo = "" }: { onOpenResources: () => void; initialOcrVideo?: string }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const studio = useStudio();
  const store=useTools();
  const [fallback,localView]=useState("captions");
  const view=studio?.view ?? fallback;
  const setView=studio?.show ?? localView;
  useEffect(()=>{if(initialOcrVideo)setView("flowocr");},[initialOcrVideo,setView]);
  const [url, setUrl] = useState("");
  const [source, setSource] = useState("");
  const [video, show] = useState<ChannelVideo>();
  const model = useCaptions();
  const presets = [["@Genshin_JP", language === "ja" ? "原神" : zh ? "原神" : "Genshin Impact"], ["@Houkaistarrail_jp", language === "ja" ? "崩壊：スターレイル" : zh ? "星铁" : "Star Rail"], ["@ZZZ_JP", language === "ja" ? "ゼンレスゾーンゼロ" : zh ? "绝区零" : "Zenless Zone Zero"]];
  const browse = (account: string) => { setView("captions"); setUrl(account); setSource(account); };
  const channel = source && (!source.includes("/") || /^@|(?:^|\.)youtube\.com\/(?:@|channel\/|c\/|user\/)/i.test(source.replace(/^https?:\/\//i, "")));
  const component=["games","subscriptions"].includes(view)?"captions":view;
  const shelf=store && (!store.ready || (!store.installed.includes(component)&&!(previewTools&&["package","premiere"].includes(view))));
  return <div className="page page-subtitle-tools">
    <header className="page-header"><div>
      <h1>{language === "ja" ? "ツール" : zh ? "工具" : "Tools"}</h1>
      <p>{language==="ja"?"必要な機能だけを選んで導入します。":zh?"选择下方工具查看说明，按需安装。":"Select a tool for instructions and installation."}</p>
    </div></header>
    {shelf?<ToolShelf key={component} initial={component==="shelf"?"captions":component} open={setView} resources={onOpenResources}/>:<>
    <div className="tool-switch">
      <button className="button button-secondary" type="button" onClick={()=>setView("shelf")}>＋ {zh?"管理工具":language==="ja"?"ツール管理":"Manage tools"}</button>
      {[["captions", language === "ja" ? "字幕のダウンロード" : zh ? "字幕下载" : "Caption download"], ["games", language === "ja" ? "HoYoverse 公式" : zh ? "米家三姐妹" : "HoYoverse JP"], ["subscriptions", (language === "ja" ? "登録チャンネル" : zh ? "我的订阅" : "Subscriptions") + (model?.unread.length ? " · " + model.unread.length : "")], ["flowocr", "FlowOCR"], ["premiere", zh?"ASS 字幕导入 PR 工具":language==="ja"?"ASS 字幕を PR に読み込む":"Import ASS into PR"]].filter(([id])=>id==="premiere"?previewTools:!store||store.installed.includes(id==="flowocr"?id:"captions")).map(([id, name]) =>
        <button key={id} type="button" className={"button button-" + (view === id ? "primary" : "secondary")} aria-pressed={view === id}
          onClick={() => { setView(id); setSource(id === "games" ? presets[0][0] : ""); }}>{name}</button>)}
      {["encode","package"].filter(id=>id==="package"?previewTools:!store||store.installed.includes(id)).map((id,i)=><button type="button" key={id} aria-pressed={view===id}
        className={"button button-"+(view===id?"primary":"secondary")} onClick={()=>setView(id)}>
        {(language==="ja"?["動画圧縮","Bilibili 投稿支援"]:zh?["视频压制","B 站投稿助手"]:["Encode video","Bilibili assistant"])[i]}</button>)}
      {["captions","games","subscriptions"].includes(view) && <CaptionFilter automatic={!!model?.settings.automatic} change={on => model?.preference("automatic", on)} />}
    </div>
    {model && ["captions","games","subscriptions"].includes(view) && <details className="caption-options" open={model.feed.session || undefined}>
      <summary>{model.feed.session ? (zh?"已载入 YouTube 会话":language==="ja"?"YouTube セッションを読み込み済み":"YouTube session loaded") :
        (zh?"YouTube 要求登录验证？":language==="ja"?"YouTube のログイン確認が必要な場合":"YouTube requesting sign-in?")}</summary>
      <p>{zh?"可选：选择你自己的 Netscape 格式 cookies.txt。仅本次运行的字幕查询和下载使用，包含后台订阅。文件等同登录凭证，切勿分享。载入后请重试失败项。":
        language==="ja"?"自分の Netscape 形式の cookies.txt を選択してください。今回の字幕取得と購読にのみ使用します。ファイルを共有せず、失敗した項目を再試行してください。":
        "Optional: select your own Netscape cookies.txt for caption requests and subscriptions during this session. Never share this file. Retry failed items after loading."}</p>
      <button className="button button-secondary" disabled={model.busy} onClick={()=>void model.run(model.feed.session?"clearSession":"useSession")}>
        {model.feed.session?(zh?"清除本次授权":language==="ja"?"セッションを解除":"Clear session"):(zh?"选择 cookies.txt":language==="ja"?"cookies.txt を選択":"Choose cookies.txt")}</button>
    </details>}
    {view==="encode"||view==="package" ? <VideoStudio mode={view}/> :
    previewTools && view === "premiere" ? <PremiereTool/> :
    view === "flowocr" ? <FlowOcrTool initialVideo={initialOcrVideo} onOpenResources={onOpenResources} /> :
    <section className="primary-panel channel-panel">
      {view === "subscriptions" ? <SubscriptionPanel browse={browse} show={show} /> : <>
      <div className="section-heading"><h2><Captions size={19} />{view === "games" ? (language === "ja" ? "HoYoverse 公式" : zh ? "米家三姐妹" : "HoYoverse JP") : (language === "ja" ? "YouTube字幕ダウンロード" : zh ? "YouTube 字幕下载" : "YouTube subtitle download")}</h2></div>
      {view === "games" ? <div className="channel-row">{presets.map(([id, name]) =>
        <button className={"button button-" + (source === id ? "primary" : "secondary")} key={id} aria-pressed={source === id} onClick={() => setSource(id)}>{name}</button>)}</div> :
      <form className="subtitle-tool-form" onSubmit={event => { event.preventDefault(); setSource(url.trim()); }}>
        <label className="field"><span>{language === "ja" ? "動画リンク、@アカウント、またはチャンネルリンク" : zh ? "视频链接、@账号或频道链接" : "Video URL, @handle or channel URL"}</span>
          <input autoComplete="off" placeholder="https://www.youtube.com/…  /  @Genshin_JP" value={url} required
            onChange={event => { setUrl(event.target.value); setSource(""); }} /></label>
        <UiButton type="submit" disabled={!url.trim()}><Search size={16} />{language === "ja" ? "認識" : zh ? "识别" : "Look up"}</UiButton>
      </form>}
      <p className="field-help">{language === "ja" ? "既存のキャプションのみを読み取り、ビデオをダウンロードせず、モデルを呼び出さない。" : zh ? "只读取已有字幕，不下载视频、不调用模型。" : "Reads existing captions only. No video downloads or model calls."}</p>
      {source && (channel ? <Videos key={source} account={source} show={show} /> : <CaptionResults key={source} url={source} />)}
      </>}
      {model?.status && <p className="field-help" role="status">{model.status}</p>}
      {video && <VideoCaptions video={video} close={() => show(undefined)} />}
    </section>}
  </>}
  </div>;
}

function Videos({ account, show }: { account: string; show: (v: ChannelVideo) => void }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const model = useCaptions();
  const [canonical, setCanonical] = useState("");
  const [rows, setRows] = useState<ChannelVideo[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [limit, setLimit] = useState(10);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [cid, setCid] = useState("");
  const [selected, setSelected] = useState<ChannelVideo[]>([]);
  const [indexing, setIndexing] = useState(false);
  const subscribed = model?.feed.accounts.find(c => c.url === canonical || (cid && c.cid === cid));
  const accountKey = subscribed?.url || canonical;
  async function load() {
    if (pending.current || next === null) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await desktopApi.channelVideos(account, next);
      setCanonical(result.account);
      setCid(result.channelId || "");
      setRows(prev => Array.from(new Map([...prev, ...result.videos].map(v => [v.id, v])).values()));
      setNext(result.next);
    } catch (e) { setIndexing(false); setError(String(e)); }
    finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!indexing || busy) return;
    if (next === null) { setIndexing(false); return; }
    const timer = setTimeout(() => void load(), 800);
    return () => clearTimeout(timer);
  }, [indexing, next, busy]);
  const filtered = rows.filter(v => v.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="channel-browser">
    {canonical && <div className="channel-row">
      <strong>{canonical.split("/").at(-2)}</strong>
      <button type="button" className="button button-secondary" disabled={model?.busy} onClick={() => model?.run(subscribed ? "remove" : "add", {account:accountKey, cid, initial: rows.slice(0,30)})}>
        {subscribed ? (language === "ja" ? "購読を解除" : zh ? "取消订阅" : "Unsubscribe") : (language === "ja" ? "登録" : zh ? "订阅" : "Subscribe")}</button>
      {next !== null && <button className="text-button" onClick={() => setIndexing(!indexing)}>{indexing ? (language === "ja" ? "読み込みを停止" : zh ? "停止加载" : "Stop loading") : (language === "ja" ? "全チャンネルのタイトルを読み込む" : zh ? "加载全频道标题" : "Load all titles")}</button>}
      <small>{rows.length}</small>
      <input type="search" aria-label={language === "ja" ? "ビデオをフィルタ" : zh ? "筛选视频" : "Filter videos"} placeholder={language === "ja" ? "読み込まれたビデオのタイトルをフィルタします" : zh ? "筛选已加载的视频标题" : "Filter loaded titles"} value={query} onChange={e => setQuery(e.target.value)} />
    </div>}
    {!!selected.length && <div className="batch-captions">
      <DownloadOptions videos={selected} />
      <button className="text-button" onClick={() => setSelected([])}>{language === "ja" ? "選択をクリア" : zh ? "清空选择" : "Clear"}</button>
    </div>}
    <div className="channel-grid">
      {filtered.slice(0, limit).map(v => {
        const watch = !!model?.feed.favorites.some(f => f.id === v.id && f.account === accountKey);
        const checked = selected.includes(v);
        return <article key={v.id}><button className="channel-video" onClick={() => show(v)}>
        <Cover id={v.id} />
        <span>{v.title}</span>
      </button>
      <div className="channel-row">
        <label><input type="checkbox" checked={checked} disabled={!checked && selected.length >= 500}
          onChange={() => setSelected(checked ? selected.filter(r => r !== v) : [...selected,v])} /> {language === "ja" ? "チェック" : zh ? "选中" : "Select"}</label>
        {subscribed && <button className="text-button" disabled={model?.busy} aria-pressed={watch}
          onClick={() => model?.run("watch",{account:accountKey,video:v,watch:!watch})}>{watch ? (language === "ja" ? "★ 気遣い" : zh ? "★ 已关注" : "★ Watching") : (language === "ja" ? "☆特に注意" : zh ? "☆ 特别关注" : "☆ Watch")}</button>}
      </div></article>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    {busy ? <p role="status">{language === "ja" ? "チャンネルを読み込み中..." : zh ? "正在读取频道…" : "Reading channel…"}</p> :
      error ? <button className="button button-secondary" onClick={load}>{language === "ja" ? "再試行" : zh ? "重试" : "Retry"}</button> :
      filtered.length > limit || next !== null ? <button className="button button-secondary" onClick={() => {
        if (filtered.length <= limit && next !== null) void load();
        setLimit(Math.min(limit, filtered.length) + 10);
      }}>{language === "ja" ? "拡大 · 1 回あたり 10 個" : zh ? "展开更多 · 每次 10 个" : "Show 10 more"}</button> :
      <small>{language === "ja" ? "合計 " + filtered.length + " 本の動画" : zh ? "共 " + filtered.length + " 个视频" : filtered.length + " videos"}</small>}
  </section>;
}
