"use client";

import { useEffect, useState } from "react";
import { Check, Download } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { ChannelVideo, LinkMedia } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { UiButton, UiRadio } from "./Controls";
import { CaptionDialog } from "./ChannelControls";
import { captionError, useCaptions } from "./CaptionSubscriptions";

export function VideoCaptions({ video, close }: { video: ChannelVideo; close: () => void }) {
  return <CaptionDialog title={video.title} close={close}>
    <CaptionResults key={video.id} title={video.title} url={"https://www.youtube.com/watch?v=" + video.id} />
  </CaptionDialog>;
}

export function CaptionResults({ url, title }: { url: string; title?: string }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [result, setResult] = useState<LinkMedia>();
  const [track, setTrack] = useState("0");
  const [extension, setExtension] = useState("srt");
  const [busy, setBusy] = useState<"inspect" | "save">();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const automatic = useCaptions()?.settings.automatic ?? false;
  const tracks = result?.tracks.filter(t => automatic || !t.automatic) ?? [];
  const selected = tracks[Number(track)];
  useEffect(() => { setTrack("0"); }, [automatic]);
  useEffect(() => { void inspect(); }, [url]);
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
      const { path } = await desktopApi.saveLinkSubtitle(url.trim(), selected, extension, result?.title || title);
      setSaved(path ?? "");
      if (path) done();
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(undefined); }
  }
  return <>
      {busy === "inspect" && <p role="status">{language === "ja" ? "字幕を読み込み中..." : zh ? "正在读取字幕…" : "Loading captions…"}</p>}
      {result && (tracks.length ? <div className="subtitle-tool-results">
        {!title && <h3>{result.title || (language === "ja" ? "ダウンロード可能な字幕" : zh ? "可下载的字幕" : "Available subtitles")}</h3>}
        <div className="field-grid">
          <div className="field"><span>{language === "ja" ? "字幕トラック" : zh ? "字幕轨道" : "Caption track"}</span>
            <CustomSelect ariaLabel={language === "ja" ? "字幕トラック" : zh ? "字幕轨道" : "Caption track"} disabled={!!busy} value={track} onChange={setTrack}
              options={tracks.map((row, index) => ({ value: String(index), label: `${row.label} (${row.language}) · ${row.automatic ? (language === "ja" ? "自動生成" : zh ? "自动生成" : "Automatic") : (language === "ja" ? "オリジナル字幕" : zh ? "原有字幕" : "Original")}` }))} /></div>
          <div className="field"><FieldHelp label={language === "ja" ? "書式の保存" : zh ? "保存格式" : "Save as"}
            hint={language === "ja" ? "SRT、VTT は時間軸を保持します。テキストが時間軸を必要としないときは TXT を選択します。" : zh ? "SRT、VTT 保留时间轴。只要文字，不需要时间轴时选 TXT。" : "SRT and VTT retain timestamps. Use TXT for plain text without timings."} />
            <UiRadio label={language === "ja" ? "書式の保存" : zh ? "保存格式" : "Save as"} disabled={!!busy} value={extension} onValue={setExtension}
              options={["srt", "vtt", "txt"].map(value => ({ value, label: value.toUpperCase() }))} /></div>
        </div>
        <UiButton disabled={!!busy || !selected} busy={busy === "save"} onClick={save}>
          <Download size={16} aria-hidden="true" />{busy === "save" ? (language === "ja" ? "保存中..." : zh ? "正在保存…" : "Saving…") : (language === "ja" ? "名前を付けて字幕を保存" : zh ? "另存字幕" : "Save subtitle")}</UiButton>
      </div> : <p className="inline-note" role="status">{result.tracks.length ? (language === "ja" ? "自動字幕のみ。自動字幕を含むように切り替えてください。" : zh ? "仅有自动字幕。请切换为「包含自动字幕」。" : "Only automatic captions. Enable them in Tools.") : (language === "ja" ? "この動画には字幕がありません" : zh ? "该视频下无字幕" : "No subtitles for this video.")}</p>)}
      {error ? <div className="error-banner" role="alert"><span>{captionError(error,language)}</span><button type="button" className="text-button" onClick={() => inspect()}>{language === "ja" ? "再試行" : zh ? "重试" : "Retry"}</button></div> : null}
      {saved ? <p className="inline-note caption-saved" role="status"><Check size={16} aria-hidden="true" />{language === "ja" ? "保存しました:" : zh ? "已保存：" : "Saved: "}{saved}</p> : null}
  </>;
}
