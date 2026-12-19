"use client";

import { useEffect, useRef, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { SideResult, TaskRequest } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { RegionPicker, SyncSummary } from "./VisualSync";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { SakugaText, SakugaButton } from "./SakugaControls";

export function SideTrackField({ recording = "", request, disabled, onChange, target, initiallyOpen = false }: {
  recording?: string;
  target?: (locked: boolean) => React.ReactNode;
  initiallyOpen?: boolean;
  request: Omit<TaskRequest, "input">;
  disabled?: boolean;
  onChange: (changes: Partial<TaskRequest>) => void;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(initiallyOpen);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SideResult>();
  const [preview,setPreview] = useState<SideResult>();
  const [automatic,setAutomatic] = useState(false);
  const [original,setOriginal] = useState("");
  const [region,setRegion] = useState("auto");
  const local = !!recording && !/^https?:/i.test(recording);
  const initialDraft = { media: "", chat: "", audio: "present", media_language: "zh",
    chat_language: "zh", media_offset: "0", chat_offset: "0" };
  const [draft, setDraft] = useState(initialDraft);
  const [dirty, setDirty] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const locked = disabled || busy;
  const change = (patch: Partial<typeof draft>) => {
    setError("");
    setPreview(undefined);
    setDirty(true);
    setDraft(old => ({ ...old, ...patch }));
  };
  const choose = async (key: "media" | "chat" | "json") => {
    setBusy(true);
    setError("");
    try {
      const { path } = await desktopApi.selectSubtitleFile();
      if (!mounted.current || !path) return;
      if (key === "json") {
        if (!/\.json$/i.test(path)) throw new Error(zh ? "请选择已打包的 JSON" : "Select a packed JSON");
        setPreview(undefined);
        onChange({ side_track: path });
        setDirty(false);
      } else change({ [key]: path });
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const pack = async (done: () => void) => {
    setBusy(true);
    setError("");
    try {
      const built = await desktopApi.prepareSideTrack({...draft, ...(automatic ? {original, recording, region} : {}), media_offset:draft.media_offset || "0", chat_offset:draft.chat_offset || "0"});
      if (!mounted.current) return;
      if (automatic) { setPreview(built); done(); return; }
      setResult(built);
      setDirty(false);
      onChange({ side_track: built.path });
      done();
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  if (!["translated-srt", "final-srt"].includes(request.stage)) return null;
  const active = result?.path === request.side_track ? result : undefined;
  const needsJudge = active?.heard && !request.diarize?.startsWith("judge-");
  return <div className="field field-wide">
    <FieldHelp label={zh ? "背景字幕与直播弹幕" : "Background subtitles & chat"} hint={zh ? "只在本机转换，保存在任务目录的 .side-tracks。翻译时相关内容会发送给模型。请使用已对齐的文件。" : "Converted locally in .side-tracks. Translation sends relevant content to your model. Supply synced files."} />
    <details className="side-import" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{zh ? "导入旁轨 · 字幕、弹幕或已有 JSON" : "Import subtitles, chat or packed JSON"}
        {request.side_track && <strong>{zh ? " · 已关联" : " · Attached"}</strong>}
        {dirty && <strong>{zh ? " · 未应用" : " · Pending"}</strong>}
      </summary>
      {expanded && <div className="field">
      {target?.(locked || dirty)}
      <span>{zh?"字幕对齐方式":"Subtitle alignment"}</span>
      <CustomSelect ariaLabel={zh?"字幕对齐方式":"Subtitle alignment"} value={automatic?"auto":"manual"} disabled={locked}
        onChange={v=>{setAutomatic(v==="auto");setPreview(undefined);setDirty(!!draft.media||!!draft.chat);}}
        options={[{value:"manual",label:zh?"手动偏移":"Manual offset"},{value:"auto",label:zh?"画面自动对齐（实验）":"Visual sync (experimental)"}]}/>
      {automatic && (!local ? <small role="alert">{zh?"请先选择本地主播录播视频。网络链接需先下载。":"Choose a local recording first."}</small> : <>
        <small>{zh?"本机分析原片与录播的暂停、跳转和回放。仅调整背景字幕，不改变弹幕。请先安装 Python 和 FFmpeg。":"Local analysis of pauses, seeks and replays. Chat is unchanged. Requires Python and FFmpeg."}</small>
        <div className="batch-row-file">
          <div className="field"><SakugaText label={zh?"原节目视频":"Original video"} placeholder={zh?"与背景字幕对应的原视频":"Original video path"} value={original} disabled={locked}
            onChange={e=>{setOriginal(e.target.value);change({});}} /></div>
          <SakugaButton compact variant="secondary" disabled={locked} onClick={async ()=>{
            setBusy(true);
            try {const file=await desktopApi.selectInputFile();if(file.path){setOriginal(file.path);change({});}}
            catch(e){setError(String(e));}finally{setBusy(false);}
          }}>{zh?"选择原视频":"Choose original"}</SakugaButton>
        </div>
        <RegionPicker recording={recording} region={region} disabled={locked} change={v=>{setRegion(v);change({});}}/>
      </>)}
      <div className="field">
        {(["media", "chat"] as const).map(key => {
          const name = key === "media" ? (zh ? "背景字幕" : "Media") : (zh ? "直播弹幕" : "Chat");
          const lang = key === "media" ? "media_language" : "chat_language";
          const offset = key === "media" ? "media_offset" : "chat_offset";
          return <div className="field" key={key}>
            <span>{name} · {key === "media" ? "SRT / VTT / ASS / SSA" : "YouTube .live_chat.json / Bilibili XML / SRT"}</span>
            <div className="batch-row-file">
              <div className="field"><SakugaText label={name} value={draft[key]} disabled={locked} placeholder={zh ? "可选文件路径" : "Optional path"}
                onChange={e => change({ [key]: e.target.value })} /></div>
              <SakugaButton compact variant="secondary" disabled={locked} onClick={() => void choose(key)}>{zh ? "选择" + name : "Choose " + name}</SakugaButton>
            </div>
            {draft[key] && <div className="speaker-model-grid">
              <div className="field"><span>{zh ? "语言" : "Language"}</span>
                <CustomSelect value={draft[lang]} disabled={locked} onChange={v => change({ [lang]: v })}
                  options={["中文", "日本語", "English", "한국어", zh ? "其他" : "Other"].map((label,i) => ({label,value:["zh","ja","en","ko","und"][i]}))} /></div>
              <label className="field"><span>{zh ? "偏移（秒，正数延后）" : "Offset (s, + delays)"}</span>
                <input type="number" step="0.1" min="-86400" max="86400" disabled={locked} value={draft[offset]} onChange={e => change({ [offset]: e.target.value })} /></label>
              {key === "media" && <div className="field"><span>{zh ? "录音里听得到节目声吗？" : "Is media audible?"}</span>
                <CustomSelect value={draft.audio} disabled={locked} onChange={audio => change({ audio })}
                  options={[{value:"present",label:zh?"听得到":"Yes"},{value:"partial",label:zh?"部分":"Partly"},{value:"absent",label:zh?"听不到":"No"}]} /></div>}
            </div>}
          </div>;
        })}
        <div className="knowledge-actions">
          <SakugaButton compact busy={busy} disabled={locked || (automatic ? !local || !original || !draft.media : !(draft.media || draft.chat))} onClick={done => void pack(done)}>{automatic ? (zh?"分析并预览":"Analyze & preview") : (zh ? "生成并使用旁轨" : "Build & use")}</SakugaButton>
          <SakugaButton compact variant="secondary" disabled={locked} onClick={() => void choose("json")}>{zh ? "使用已有 JSON" : "Use existing JSON"}</SakugaButton>
        </div>
      </div>
    {automatic && busy && <small role="status">{zh?"正在本机处理，请勿切换任务。长视频可能需要几分钟。":"Processing locally. Stay on this task."}</small>}
    {preview?.alignment && <>
      <SyncSummary data={preview.alignment}/>
      <SakugaButton compact disabled={locked} onClick={done=>{
        setResult(preview);onChange({side_track:preview.path});setDirty(false);setPreview(undefined);done();
      }}>{zh?"确认使用对齐旁轨":"Apply alignment"}</SakugaButton>
    </>}
    {dirty && <small role="status">{automatic ? (zh?"尚未应用，请预览后确认。":"Preview and confirm first.") : zh ? "更改尚未应用，请点击「生成并使用旁轨」。" : "Changes pending. Click Build & use."} <button type="button" className="button button-secondary button-compact" disabled={locked} onClick={() => { setDraft(initialDraft); setPreview(undefined);setOriginal("");setRegion("auto"); setDirty(false); setError(""); }}>{zh ? "放弃草稿" : "Discard draft"}</button></small>}
    {error && <small role="alert">{error}</small>}
    {request.side_track && <>
      <div className="batch-row-file"><div className="field"><SakugaText label="JSON" value={request.side_track} disabled={locked}
        onChange={e => onChange({side_track:e.target.value || null})} /></div>
        <SakugaButton compact variant="secondary" disabled={locked} onClick={() => onChange({side_track:null})}>{zh?"移除":"Remove"}</SakugaButton></div>
      {active?.alignment && <SyncSummary data={active.alignment}/>}
      {active?.tracks.map(t => <small key={t.kind}>{t.kind === "media" ? (zh?"字幕":"Media") : (zh?"弹幕":"Chat")} · {t.count} · {t.start.toFixed(1)} – {t.end.toFixed(1)} s</small>)}
      {(request.llm_difficulty !== "quality" || needsJudge) && <SakugaButton compact variant="secondary" disabled={locked}
        onClick={() => onChange({ llm_difficulty:"quality", llm_preset_defaults:false, ...(needsJudge ? {diarize:"judge-text"} : {}) })}>
        {zh ? "启用高质量翻译" + (needsJudge ? "和文字裁判（额外调用模型）" : "") : "Use Quality" + (needsJudge ? " + text judge (extra calls)" : "")}
      </SakugaButton>}
      <span>{zh ? "弹幕筛选（模型筛选可能计费）" : "Chat filtering (model calls may cost extra)"}</span>
      <CustomSelect value={request.chat_condense ?? "auto"} disabled={disabled}
        onChange={(value) => onChange({ chat_condense: value as TaskRequest["chat_condense"] })}
        options={[{ value: "auto", label: zh ? "自动" : "Auto" }, { value: "literal", label: zh ? "字面匹配（本地）" : "Literal (local)" }, { value: "decisions", label: "Decisions" }, { value: "llm", label: "LLM" }]} />
    </>}
      </div>}
    </details>
  </div>;
}
