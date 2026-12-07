"use client";

import { useState } from "react";
import { Captions, Check, Download, Search } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { LinkMedia } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { FlowOcrTool } from "./FlowOcrTool";
import { SakugaButton, SakugaRadio } from "./SakugaControls";

export function SubtitleTools({ onOpenResources, initialOcrVideo = "" }: { onOpenResources: () => void; initialOcrVideo?: string }) {
  const zh = useLanguage().language === "zh";
  const [view, setView] = useState(initialOcrVideo ? "flowocr" : "captions");
  const [url, setUrl] = useState("");
  const [result, setResult] = useState<LinkMedia>();
  const [track, setTrack] = useState("0");
  const [extension, setExtension] = useState("srt");
  const [busy, setBusy] = useState<"inspect" | "save">();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const selected = result?.tracks[Number(track)];
  async function inspect() {
    if (busy || !url.trim()) return;
    setBusy("inspect"); setResult(undefined); setError(""); setSaved("");
    try { setResult(await desktopApi.inspectLinkMedia(url.trim(), true)); setTrack("0"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(undefined); }
  }
  async function save(done: () => void) {
    if (busy || !selected) return;
    setBusy("save"); setError(""); setSaved("");
    try {
      const { path } = await desktopApi.saveLinkSubtitle(url.trim(), selected, extension, result?.title);
      setSaved(path ?? "");
      if (path) done();
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(undefined); }
  }
  return <div className="page page-subtitle-tools">
    <header className="page-header"><div>
      <h1>{zh ? "工具" : "Tools"}</h1>
      <p>{zh ? "下载视频已有字幕，或从本地视频画面识别字幕。" : "Download existing captions or recognize text in a local video."}</p>
    </div></header>
    <div className="tool-switch" aria-label={zh ? "选择工具" : "Choose tool"}>
      <button type="button" className={`button button-${view === "captions" ? "primary" : "secondary"}`} aria-pressed={view === "captions"} onClick={() => setView("captions")}>{zh ? "字幕下载" : "Caption download"}</button>
      <button type="button" className={`button button-${view === "flowocr" ? "primary" : "secondary"}`} aria-pressed={view === "flowocr"} onClick={() => setView("flowocr")}>FlowOCR</button>
    </div>
    {view === "flowocr" ? <FlowOcrTool initialVideo={initialOcrVideo} onOpenResources={onOpenResources} /> :
    <section className="primary-panel" aria-label={zh ? "字幕下载" : "Subtitle download"}>
      <div className="section-heading"><h2><Captions size={19} aria-hidden="true" /> {zh ? "YouTube 字幕下载" : "YouTube subtitle download"}</h2></div>
      <form className="subtitle-tool-form" onSubmit={event => { event.preventDefault(); void inspect(); }}>
        <label className="field"><span>{zh ? "视频链接" : "Video link"}</span>
          <input type="url" autoComplete="off" placeholder="https://www.youtube.com/watch?v=…" value={url} disabled={!!busy} required
            onChange={event => { setUrl(event.target.value); setResult(undefined); setError(""); setSaved(""); }} /></label>
        <SakugaButton type="submit" disabled={!!busy || !url.trim()} busy={busy === "inspect"}><Search size={16} aria-hidden="true" />
          {busy === "inspect" ? (zh ? "正在读取…" : "Reading…") : (zh ? "读取字幕" : "List subtitles")}</SakugaButton>
      </form>
      <p className="field-help">{zh ? "使用本机 yt-dlp。只下载所选字幕，不下载视频、不调用模型。" : "Uses local yt-dlp. Downloads the selected subtitle only, without video or model calls."}</p>
      {result && (result.tracks.length ? <div className="subtitle-tool-results">
        <h3>{result.title || (zh ? "可下载的字幕" : "Available subtitles")}</h3>
        <div className="field-grid">
          <div className="field"><span>{zh ? "字幕轨道" : "Caption track"}</span>
            <CustomSelect ariaLabel={zh ? "字幕轨道" : "Caption track"} disabled={!!busy} value={track} onChange={setTrack}
              options={result.tracks.map((row, index) => ({ value: String(index), label: `${row.label} (${row.language}) · ${row.automatic ? (zh ? "自动生成" : "Automatic") : (zh ? "原有字幕" : "Original")}` }))} /></div>
          <div className="field"><FieldHelp label={zh ? "保存格式" : "Save as"}
            hint={zh ? "SRT、VTT 保留时间轴。只要文字，不需要时间轴时选 TXT。" : "SRT and VTT retain timestamps. Use TXT for plain text without timings."} />
            <SakugaRadio label={zh ? "保存格式" : "Save as"} disabled={!!busy} value={extension} onValue={setExtension}
              options={["srt", "vtt", "txt"].map(value => ({ value, label: value.toUpperCase() }))} /></div>
        </div>
        <SakugaButton disabled={!!busy || !selected} busy={busy === "save"} onClick={save}>
          <Download size={16} aria-hidden="true" />{busy === "save" ? (zh ? "正在保存…" : "Saving…") : (zh ? "另存字幕" : "Save subtitle")}</SakugaButton>
      </div> : <p className="inline-note" role="status">{zh ? "这个视频没有找到可下载的字幕轨道。" : "No downloadable subtitle tracks were found."}</p>)}
      {error ? <div className="error-banner" role="alert"><span>{error}</span><button type="button" className="text-button" onClick={onOpenResources}>{zh ? "检查资源" : "Check resources"}</button></div> : null}
      {saved ? <p className="inline-note caption-saved" role="status"><Check size={16} aria-hidden="true" />{zh ? "已保存：" : "Saved: "}{saved}</p> : null}
    </section>}
  </div>;
}
