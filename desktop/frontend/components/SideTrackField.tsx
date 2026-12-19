"use client";

import { useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { TaskRequest } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { SakugaText } from "./SakugaControls";

export function SideTrackField({ request, disabled, onChange }: {
  request: Omit<TaskRequest, "input">;
  disabled?: boolean;
  onChange: (changes: Partial<TaskRequest>) => void;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [error, setError] = useState("");
  const label = zh ? "背景字幕与弹幕（旁轨 JSON）" : "Background subtitles & chat (side-track JSON)";
  const choose = async () => {
    setError("");
    try {
      const { path } = await desktopApi.selectSubtitleFile();
      if (path) onChange({ side_track: path });
    } catch {
      setError(zh ? "无法选择文件，请粘贴路径。" : "Could not open picker. Paste a path.");
    }
  };
  if (!["translated-srt", "final-srt"].includes(request.stage)) return null;
  return <div className="field field-wide">
    <FieldHelp label={label} hint={zh ? "用 FineSub side-tracks add 打包已对齐的字幕或弹幕。相关内容会发送给翻译模型；录音含节目声时需开启说话人裁判。" : "Use FineSub side-tracks add to package synced captions or chat. Content goes to the translation model. Audible media needs a speaker judge."} />
    <div className="batch-row-file">
      <div className="field"><SakugaText label={label} value={request.side_track ?? ""} disabled={disabled} placeholder="*.json"
        onChange={(event) => onChange({ side_track: event.target.value || null })} /></div>
      <button type="button" className="button button-secondary button-compact" disabled={disabled} onClick={() => void choose()}>{zh ? "选文件" : "Browse"}</button>
    </div>
    {error && <small role="alert">{error}</small>}
    {request.side_track && <>
      {request.llm_difficulty !== "quality" && <small role="alert">{zh ? "旁轨需要将处理档位改为高质量，或清空文件路径。" : "Choose Quality or clear this path."}</small>}
      <span>{zh ? "弹幕筛选（模型筛选可能计费）" : "Chat filtering (model calls may cost extra)"}</span>
      <CustomSelect value={request.chat_condense ?? "auto"} disabled={disabled}
        onChange={(value) => onChange({ chat_condense: value as TaskRequest["chat_condense"] })}
        options={[{ value: "auto", label: zh ? "自动" : "Auto" }, { value: "literal", label: zh ? "字面匹配（本地）" : "Literal (local)" }, { value: "decisions", label: "Decisions" }, { value: "llm", label: "LLM" }]} />
    </>}
  </div>;
}
