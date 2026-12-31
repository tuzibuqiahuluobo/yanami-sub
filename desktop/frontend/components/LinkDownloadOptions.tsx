"use client";

import { useEffect, useState } from "react";
import { Film, RotateCcw } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { LinkFormat, LinkVideoFormat } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { useLanguage } from "./LanguageProvider";

import { createProbeCache } from "@/lib/mediaProbe";
const probe = createProbeCache(async url => (await desktopApi.inspectLinkMedia(url)).formats);

export function formatChoices(formats: LinkVideoFormat[], choice?: LinkFormat | null) {
  const current = formats.find(row => row.format_id === choice?.format_id && row.container === choice.container)
    ?? formats.find(row => row.container === "mp4" && row.height <= 720) ?? formats[0];
  const containers = [...new Set(formats.map(row => row.container))];
  const containerRows = formats.filter(row => row.container === current?.container);
  const heights = [...new Set(containerRows.map(row => row.height))];
  const heightRows = containerRows.filter(row => row.height === current?.height);
  const frameRates = [...new Set(heightRows.flatMap(row => row.fps === null ? [] : [row.fps]))];
  return { current, containers, containerRows, heights, heightRows, frameRates };
}

export function LinkDownloadOptions({ url, choice, locked, onSelect }: {
  url: string;
  choice?: LinkFormat | null;
  locked?: boolean;
  onSelect: (choice: LinkFormat | null) => void;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [formats, setFormats] = useState<LinkVideoFormat[]>();
  const [failed, setFailed] = useState("");
  const [automatic, setAutomatic] = useState(false);
  const tr = (cn:string, en:string, ja:string) => zh ? cn : language === "ja" ? ja : en;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (locked) return;
    let active = true;
    if (automatic) return;
    setFailed(''); setFormats(undefined);
    probe(url)
      .then(data => { if (active) setFormats(data); })
      .catch(error => { if (active) setFailed(String(error?.message || error || "Unknown error")); });
    return () => { active = false; };
  }, [url, attempt, locked, automatic]);

  if (locked) return null;
  const resetFormat = choice ? <button type="button" className="button button-secondary button-compact" onClick={() => onSelect(null)}>
    <RotateCcw size={14} aria-hidden="true" />{language === "ja" ? "自動に戻す" : zh ? "恢复自动" : "Use automatic"}
  </button> : null;
  const retry = <button type="button" className="button button-secondary button-compact" onClick={() => { setAutomatic(false); setFailed(""); setAttempt(x => x + 1); }}>{tr("重新读取","Retry","再読み込み")}</button>;
  if (automatic) return <div className="link-format-status" role="status">{tr("已选自动画质","Automatic quality","画質は自動です")}{retry}</div>;
  if (failed) return <div className="link-format-status probe-error" role="status">
    <strong>{tr("无法读取视频画质","Cannot read video quality","画質を取得できません")}</strong>
    <span>{/timeout|timed out|超时/i.test(failed) ? tr("请求超时，请检查网络","Request timed out. Check your connection.","タイムアウトしました。接続を確認してください。") :
      /yt-dlp|python|运行环境/i.test(failed) ? tr("请检查运行资源","Check runtime resources","リソースを確認してください") :
      tr("请检查链接与访问权限","Check the link and access permissions","リンクと視聴権限を確認してください")}</span>
    {retry}
    <button type="button" className="button button-secondary button-compact" onClick={() => {onSelect(null); setAutomatic(true);}}>{tr("使用自动画质","Use automatic quality","自動画質を使用")}</button>
    <details><summary>{tr("详情","Details","詳細")}</summary>{failed}</details>
  </div>;
  if (!formats) return <p className="link-format-status field-help" role="status">{language === "ja" ? "利用できる画質を取得中…" : zh ? "正在读取视频画质…" : "Checking available video formats…"}</p>;
  const { current, containers, containerRows, heights, heightRows, frameRates } = formatChoices(formats, choice);
  const stale = choice && !formats.some(row => row.format_id === choice.format_id && row.container === choice.container);
  if (!choice && (!current || Math.max(containers.length, heights.length, frameRates.length) < 2)) return null;
  const select = (row: LinkVideoFormat | undefined) => {
    if (row) onSelect({ container: row.container, format_id: row.format_id });
  };
  return <section className="link-download-options" aria-label={language === "ja" ? "リンクのダウンロードオプション" : zh ? "链接下载选项" : "Link download options"}>
    <div className="link-format-heading">
      <span><Film size={16} aria-hidden="true" /> {language === "ja" ? "ダウンロード画質" : zh ? "下载画质" : "Download quality"}</span>
      {resetFormat ?? <span className="field-help">{language === "ja" ? "自動 · 選択すると画質を指定できます" : zh ? "自动 · 调整任一项后使用所选档位" : "Automatic · Change a field to use that format"}</span>}
    </div>
    {stale ? <p className="field-help" role="status">{language === "ja" ? "前回選択したファイルの場所は使用できなくなりました。再度選択するか、復元してください。" : zh ? "上次选择的档位已不可用，请重新选择或恢复自动。" : "The previous format is no longer available. Select again or use automatic."}</p> : null}
    <div className="field-grid">
      {containers.length > 1 && <div className="field"><span>{language === "ja" ? "ビデオフォーマット" : zh ? "视频格式" : "Container"}</span>
        <CustomSelect ariaLabel={language === "ja" ? "ビデオフォーマット" : zh ? "视频格式" : "Container"} value={current?.container ?? ""}
          options={containers.map(value => ({ value, label: value.toUpperCase() }))}
          onChange={value => select(formats.find(row => row.container === value && row.height === current?.height && row.fps === current?.fps)
            ?? formats.find(row => row.container === value && row.height === current?.height)
            ?? formats.find(row => row.container === value))} /></div>}
      {heights.length > 1 && <div className="field"><span>{language === "ja" ? "画質" : zh ? "画质" : "Resolution"}</span>
        <CustomSelect ariaLabel={language === "ja" ? "画質" : zh ? "画质" : "Resolution"} value={String(current?.height ?? "")}
          options={heights.map(height => ({ value: String(height), label: `${height}p` }))}
          onChange={value => select(containerRows.find(row => row.height === Number(value) && row.fps === current?.fps)
            ?? containerRows.find(row => row.height === Number(value)))} /></div>}
      {frameRates.length > 1 && <div className="field"><span>{language === "ja" ? "フレームレート" : zh ? "帧率" : "Frame rate"}</span>
        <CustomSelect ariaLabel={language === "ja" ? "フレームレート" : zh ? "帧率" : "Frame rate"} value={String(current?.fps ?? "")}
          options={frameRates.map(fps => ({ value: String(fps), label: `${fps} fps` }))}
          onChange={value => select(heightRows.find(row => row.fps === Number(value)))} /></div>}
    </div>
    {choice && !stale && current ? <small className="field-help">
      {language === "ja" ? "選択済み:" : zh ? "已选：" : "Selected: "}{current.container.toUpperCase()} · {current.height}p{current.fps ? ` · ${current.fps} fps` : ""}
    </small> : null}
  </section>;
}
