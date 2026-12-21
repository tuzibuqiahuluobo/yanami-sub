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
        if (!/\.json$/i.test(path)) throw new Error(language === "ja" ? "パッケージ化された JSON を選択してください。" : zh ? "请选择已打包的 JSON" : "Select a packed JSON");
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
    <FieldHelp label={language === "ja" ? "背景字幕とライブチャット" : zh ? "背景字幕与直播弹幕" : "Background subtitles & chat"} hint={language === "ja" ? "ネイティブ変換のみ、タスクディレクトリの .side-tracks に保存されます。翻訳時に関連するコンテンツがモデルに送信されます。整列されたファイルを使用してください。" : zh ? "只在本机转换，保存在任务目录的 .side-tracks。翻译时相关内容会发送给模型。请使用已对齐的文件。" : "Converted locally in .side-tracks. Translation sends relevant content to your model. Supply synced files."} />
    <details className="side-import" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{language === "ja" ? "トラックのインポート · 字幕、弾幕、または既存の JSON" : zh ? "导入旁轨 · 字幕、弹幕或已有 JSON" : "Import subtitles, chat or packed JSON"}
        {request.side_track && <strong>{language === "ja" ? " · 連携済み" : zh ? " · 已关联" : " · Attached"}</strong>}
        {dirty && <strong>{language === "ja" ? " · 未適用" : zh ? " · 未应用" : " · Pending"}</strong>}
      </summary>
      {expanded && <div className="field">
      {target?.(locked || dirty)}
      <span>{language === "ja" ? "字幕の同期方法" : zh?"字幕对齐方式":"Subtitle alignment"}</span>
      <CustomSelect ariaLabel={language === "ja" ? "字幕の同期方法" : zh?"字幕对齐方式":"Subtitle alignment"} value={automatic?"auto":"manual"} disabled={locked}
        onChange={v=>{setAutomatic(v==="auto");setPreview(undefined);setDirty(!!draft.media||!!draft.chat);}}
        options={[{value:"manual",label:language === "ja" ? "手動オフセット" : zh?"手动偏移":"Manual offset"},{value:"auto",label:language === "ja" ? "映像で自動同期（試験機能）" : zh?"画面自动对齐（实验）":"Visual sync (experimental)"}]}/>
      {automatic && (!local ? <small role="alert">{language === "ja" ? "ローカルの配信録画を選択してください。リンクの場合は先に動画をダウンロードしてください。" : zh?"请先选择本地主播录播视频。网络链接需先下载。":"Choose a local recording first."}</small> : <>
        <small>{language === "ja" ? "ネイティブで、録画や録画の一時停止、ジャンプ、再生を解析します。バックグラウンドの字幕のみを調整し、弾幕は変更しないでください。最初に Python と FFmpeg をインストールしてください。" : zh?"本机分析原片与录播的暂停、跳转和回放。仅调整背景字幕，不改变弹幕。请先安装 Python 和 FFmpeg。":"Local analysis of pauses, seeks and replays. Chat is unchanged. Requires Python and FFmpeg."}</small>
        <div className="batch-row-file">
          <div className="field"><SakugaText label={language === "ja" ? "オリジナル番組動画" : zh?"原节目视频":"Original video"} placeholder={language === "ja" ? "背景字幕に対応したオリジナル動画" : zh?"与背景字幕对应的原视频":"Original video path"} value={original} disabled={locked}
            onChange={e=>{setOriginal(e.target.value);change({});}} /></div>
          <SakugaButton compact variant="secondary" disabled={locked} onClick={async ()=>{
            setBusy(true);
            try {const file=await desktopApi.selectInputFile();if(file.path){setOriginal(file.path);change({});}}
            catch(e){setError(String(e));}finally{setBusy(false);}
          }}>{language === "ja" ? "元のビデオを選択" : zh?"选择原视频":"Choose original"}</SakugaButton>
        </div>
        <RegionPicker recording={recording} region={region} disabled={locked} change={v=>{setRegion(v);change({});}}/>
      </>)}
      <div className="field">
        {(["media", "chat"] as const).map(key => {
          const name = key === "media" ? (language === "ja" ? "背景の字幕" : zh ? "背景字幕" : "Media") : (language === "ja" ? "ライブのブラケット" : zh ? "直播弹幕" : "Chat");
          const lang = key === "media" ? "media_language" : "chat_language";
          const offset = key === "media" ? "media_offset" : "chat_offset";
          return <div className="field" key={key}>
            <span>{name} · {key === "media" ? "SRT / VTT / ASS / SSA" : "YouTube .live_chat.json / Bilibili XML / SRT"}</span>
            <div className="batch-row-file">
              <div className="field"><SakugaText label={name} value={draft[key]} disabled={locked} placeholder={language === "ja" ? "オプションのファイルパス" : zh ? "可选文件路径" : "Optional path"}
                onChange={e => change({ [key]: e.target.value })} /></div>
              <SakugaButton compact variant="secondary" disabled={locked} onClick={() => void choose(key)}>{language === "ja" ? "選択" + name : zh ? "选择" + name : "Choose " + name}</SakugaButton>
            </div>
            {draft[key] && <div className="speaker-model-grid">
              <div className="field"><span>{language === "ja" ? "言語" : zh ? "语言" : "Language"}</span>
                <CustomSelect value={draft[lang]} disabled={locked} onChange={v => change({ [lang]: v })}
                  options={["中文", "日本語", "English", "한국어", language === "ja" ? "その他" : zh ? "其他" : "Other"].map((label,i) => ({label,value:["zh","ja","en","ko","und"][i]}))} /></div>
              <label className="field"><span>{language === "ja" ? "オフセット(秒、正数遅延)" : zh ? "偏移（秒，正数延后）" : "Offset (s, + delays)"}</span>
                <input type="number" step="0.1" min="-86400" max="86400" disabled={locked} value={draft[offset]} onChange={e => change({ [offset]: e.target.value })} /></label>
              {key === "media" && <div className="field"><span>{language === "ja" ? "録音中に音声は聞こえましたか?" : zh ? "录音里听得到节目声吗？" : "Is media audible?"}</span>
                <CustomSelect value={draft.audio} disabled={locked} onChange={audio => change({ audio })}
                  options={[{value:"present",label:language === "ja" ? "聞こえる" : zh?"听得到":"Yes"},{value:"partial",label:language === "ja" ? "部分" : zh?"部分":"Partly"},{value:"absent",label:language === "ja" ? "聞こえない" : zh?"听不到":"No"}]} /></div>}
            </div>}
          </div>;
        })}
        <div className="knowledge-actions">
          <SakugaButton compact busy={busy} disabled={locked || (automatic ? !local || !original || !draft.media : !(draft.media || draft.chat))} onClick={done => void pack(done)}>{automatic ? (language === "ja" ? "分析とプレビュー" : zh?"分析并预览":"Analyze & preview") : (language === "ja" ? "バイパス生成と使用" : zh ? "生成并使用旁轨" : "Build & use")}</SakugaButton>
          <SakugaButton compact variant="secondary" disabled={locked} onClick={() => void choose("json")}>{language === "ja" ? "既存の JSON を使用する" : zh ? "使用已有 JSON" : "Use existing JSON"}</SakugaButton>
        </div>
      </div>
    {automatic && busy && <small role="status">{language === "ja" ? "タスクを切り替えないでください。長いビデオは数分で処理されます。" : zh?"正在本机处理，请勿切换任务。长视频可能需要几分钟。":"Processing locally. Stay on this task."}</small>}
    {preview?.alignment && <>
      <SyncSummary data={preview.alignment}/>
      <SakugaButton compact disabled={locked} onClick={done=>{
        setResult(preview);onChange({side_track:preview.path});setDirty(false);setPreview(undefined);done();
      }}>{language === "ja" ? "トラックの配置を確認する" : zh?"确认使用对齐旁轨":"Apply alignment"}</SakugaButton>
    </>}
    {dirty && <small role="status">{automatic ? (language === "ja" ? "まだ適用されていません。プレビュー後に確認してください。" : zh?"尚未应用，请预览后确认。":"Preview and confirm first.") : language === "ja" ? "まだ変更が適用されていません。「生成して、使用して」をクリックしてください。" : zh ? "更改尚未应用，请点击「生成并使用旁轨」。" : "Changes pending. Click Build & use."} <button type="button" className="button button-secondary button-compact" disabled={locked} onClick={() => { setDraft(initialDraft); setPreview(undefined);setOriginal("");setRegion("auto"); setDirty(false); setError(""); }}>{language === "ja" ? "下書きを破棄" : zh ? "放弃草稿" : "Discard draft"}</button></small>}
    {error && <small role="alert">{error}</small>}
    {request.side_track && <>
      <div className="batch-row-file"><div className="field"><SakugaText label="JSON" value={request.side_track} disabled={locked}
        onChange={e => onChange({side_track:e.target.value || null})} /></div>
        <SakugaButton compact variant="secondary" disabled={locked} onClick={() => onChange({side_track:null})}>{language === "ja" ? "削除" : zh?"移除":"Remove"}</SakugaButton></div>
      {active?.alignment && <SyncSummary data={active.alignment}/>}
      {active?.tracks.map(t => <small key={t.kind}>{t.kind === "media" ? (language === "ja" ? "字幕" : zh?"字幕":"Media") : (language === "ja" ? "弾幕" : zh?"弹幕":"Chat")} · {t.count} · {t.start.toFixed(1)} – {t.end.toFixed(1)} s</small>)}
      {(request.llm_difficulty !== "quality" || needsJudge) && <SakugaButton compact variant="secondary" disabled={locked}
        onClick={() => onChange({ llm_difficulty:"quality", llm_preset_defaults:false, ...(needsJudge ? {diarize:"judge-text"} : {}) })}>
        {language === "ja" ? "高品質の翻訳を有効にする" + (needsJudge ? "テキスト審判 (追加の呼び出しモデル)" : "") : zh ? "启用高质量翻译" + (needsJudge ? "和文字裁判（额外调用模型）" : "") : "Use Quality" + (needsJudge ? " + text judge (extra calls)" : "")}
      </SakugaButton>}
      <span>{language === "ja" ? "弾幕スクリーニング(モデルスクリーニングは課金可能)" : zh ? "弹幕筛选（模型筛选可能计费）" : "Chat filtering (model calls may cost extra)"}</span>
      <CustomSelect value={request.chat_condense ?? "auto"} disabled={disabled}
        onChange={(value) => onChange({ chat_condense: value as TaskRequest["chat_condense"] })}
        options={[{ value: "auto", label: language === "ja" ? "自動" : zh ? "自动" : "Auto" }, { value: "literal", label: language === "ja" ? "文字どおりに(ローカルで)" : zh ? "字面匹配（本地）" : "Literal (local)" }, { value: "decisions", label: "Decisions" }, { value: "llm", label: "LLM" }]} />
    </>}
      </div>}
    </details>
  </div>;
}
