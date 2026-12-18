"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, Search } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { ChannelVideo } from "@/lib/types";
import { CaptionFilter } from "./ChannelControls";
import { SubscriptionPanel, useCaptions } from "./CaptionSubscriptions";
import { CaptionResults, VideoCaptions } from "./VideoCaptions";
import { useLanguage } from "./LanguageProvider";
import { FlowOcrTool } from "./FlowOcrTool";
import { SakugaButton } from "./SakugaControls";

export function SubtitleTools({ onOpenResources, initialOcrVideo = "" }: { onOpenResources: () => void; initialOcrVideo?: string }) {
  const zh = useLanguage().language === "zh";
  const [view, setView] = useState(initialOcrVideo ? "flowocr" : "captions");
  const [url, setUrl] = useState("");
  const [source, setSource] = useState("");
  const [video, show] = useState<ChannelVideo>();
  const model = useCaptions();
  const presets = [["@Genshin_JP", zh ? "原神" : "Genshin Impact"], ["@Houkaistarrail_jp", zh ? "星铁" : "Star Rail"], ["@ZZZ_JP", zh ? "绝区零" : "Zenless Zone Zero"]];
  const browse = (account: string) => { setView("captions"); setUrl(account); setSource(account); };
  const channel = source && (!source.includes("/") || /^@|(?:^|\.)youtube\.com\/(?:@|channel\/|c\/|user\/)/i.test(source.replace(/^https?:\/\//i, "")));
  return <div className="page page-subtitle-tools">
    <header className="page-header"><div>
      <h1>{zh ? "工具" : "Tools"}</h1>
      <p>{zh ? "下载视频已有字幕，或从本地视频画面识别字幕。" : "Download captions or recognize text in local video."}</p>
    </div></header>
    <div className="tool-switch">
      {[["captions", zh ? "字幕下载" : "Caption download"], ["games", zh ? "米家三姐妹" : "HoYoverse JP"], ["flowocr", "FlowOCR"]].map(([id, name]) =>
        <button key={id} type="button" className={"button button-" + (view === id ? "primary" : "secondary")} aria-pressed={view === id}
          onClick={() => { setView(id); setSource(id === "games" ? presets[0][0] : ""); }}>{name}</button>)}
      {view !== "flowocr" && <CaptionFilter automatic={!!model?.settings.automatic} change={on => model?.preference("automatic", on)} />}
    </div>
    {view === "flowocr" ? <FlowOcrTool initialVideo={initialOcrVideo} onOpenResources={onOpenResources} /> :
    <section className="primary-panel channel-panel">
      <div className="section-heading"><h2><Captions size={19} />{view === "games" ? (zh ? "米家三姐妹" : "HoYoverse JP") : (zh ? "YouTube 字幕下载" : "YouTube subtitle download")}</h2></div>
      {view === "games" ? <div className="channel-row">{presets.map(([id, name]) =>
        <button className={"button button-" + (source === id ? "primary" : "secondary")} key={id} aria-pressed={source === id} onClick={() => setSource(id)}>{name}</button>)}</div> :
      <form className="subtitle-tool-form" onSubmit={event => { event.preventDefault(); setSource(url.trim()); }}>
        <label className="field"><span>{zh ? "视频链接、@账号或频道链接" : "Video URL, @handle or channel URL"}</span>
          <input autoComplete="off" placeholder="https://www.youtube.com/…  /  @Genshin_JP" value={url} required
            onChange={event => { setUrl(event.target.value); setSource(""); }} /></label>
        <SakugaButton type="submit" disabled={!url.trim()}><Search size={16} />{zh ? "识别" : "Look up"}</SakugaButton>
      </form>}
      <p className="field-help">{zh ? "只读取已有字幕，不下载视频、不调用模型。" : "Reads existing captions only. No video downloads or model calls."}</p>
      <SubscriptionPanel browse={browse} show={show} />
      {model?.status && <p className="field-help" role="status">{model.status}</p>}
      {source && (channel ? <Videos key={source} account={source} show={show} /> : <CaptionResults key={source} url={source} />)}
      {video && <VideoCaptions video={video} close={() => show(undefined)} />}
    </section>}
  </div>;
}

function Videos({ account, show }: { account: string; show: (v: ChannelVideo) => void }) {
  const zh = useLanguage().language === "zh";
  const model = useCaptions();
  const [canonical, setCanonical] = useState("");
  const [rows, setRows] = useState<ChannelVideo[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [limit, setLimit] = useState(10);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const subscribed = model?.feed.accounts.includes(canonical);
  async function load() {
    if (pending.current || next === null) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await desktopApi.channelVideos(account, next);
      setCanonical(result.account);
      setRows(prev => Array.from(new Map([...prev, ...result.videos].map(v => [v.id, v])).values()));
      setNext(result.next);
    } catch (e) { setError(String(e)); }
    finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const filtered = rows.filter(v => v.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="channel-browser">
    {canonical && <div className="channel-row">
      <strong>{canonical.split("/").at(-2)}</strong>
      <button type="button" className="button button-secondary" disabled={model?.busy} onClick={() => model?.run(subscribed ? "remove" : "add", canonical)}>
        {subscribed ? (zh ? "取消订阅" : "Unsubscribe") : (zh ? "订阅" : "Subscribe")}</button>
      <input type="search" aria-label={zh ? "筛选视频" : "Filter videos"} placeholder={zh ? "筛选已加载的视频标题" : "Filter loaded titles"} value={query} onChange={e => setQuery(e.target.value)} />
    </div>}
    <div className="channel-grid">
      {filtered.slice(0, limit).map(v => <button className="channel-video" key={v.id} onClick={() => show(v)}>
        <img src={"https://i.ytimg.com/vi/" + v.id + "/mqdefault.jpg"} loading="lazy" alt="" referrerPolicy="no-referrer" />
        <span>{v.title}</span>
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {busy ? <p role="status">{zh ? "正在读取频道…" : "Reading channel…"}</p> :
      error ? <button className="button button-secondary" onClick={load}>{zh ? "重试" : "Retry"}</button> :
      filtered.length > limit || next !== null ? <button className="button button-secondary" onClick={() => {
        if (filtered.length <= limit && next !== null) void load();
        setLimit(Math.min(limit, filtered.length) + 10);
      }}>{zh ? "展开更多 · 每次 10 个" : "Show 10 more"}</button> :
      <small>{zh ? "共 " + filtered.length + " 个视频" : filtered.length + " videos"}</small>}
  </section>;
}
