"use client";

import type { TaskRequest } from "../lib/types";
import { CustomSelect } from "./CustomSelect";
import { SakugaButton, SakugaCheck } from "./SakugaControls";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";

export function Core09Settings({request: r, disabled, onChange}: {
  request: Omit<TaskRequest, "input">; disabled?: boolean;
  onChange: (changes: Partial<Omit<TaskRequest, "input">>) => void;
}) {
  const { language } = useLanguage();
  const t = (zh:string, en:string, ja:string) => language === "zh" ? zh : language === "ja" ? ja : en;
  const translating = ["final-srt","translated-srt"].includes(r.stage);
  const canRetry = r.asr === "moss-pro" || r.asr === "qwen-asr";
  const colours = (r.ass_palette || "#111111,#1e4e8c,#5b3a99,#8c1e3c").split(",");
  const check = (key:"ass"|"accept_flawed"|"small_track_lanes"|"allow_fish_repair", label:string) =>
    <SakugaCheck className="checkbox-row" disabled={disabled} checked={r[key] ?? (key==="ass" || key==="small_track_lanes")}
      onChecked={v=>onChange({[key]:v})}>{label}</SakugaCheck>;
  if (r.stage === "vocal") return null;
  return <div className="field field-wide">
    {["final-srt","raw-srt"].includes(r.stage) && <>
      {check("ass",t("同时导出彩色 ASS 字幕","Also export colour ASS subtitles","色付き ASS 字幕も出力"))}
      {(r.ass !== false || r.speaker_tracks==="ass" || r.speaker_tracks==="both") && <details className="field">
        <summary>{t("说话人描边配色","Speaker outlines","話者の縁取り色")} · {r.ass_palette ? t("自定义","Custom","カスタム") : t("自动","Auto","自動")}</summary>
        <div style={{display:"flex", flexWrap:"wrap",gap:10,alignItems:"center",paddingBlock:8}}>
          {colours.map((color,i)=><input key={i} aria-label={"ASS "+(i+1)} style={{width:36,height:32,padding:3,borderRadius:10}}
            type="color" value={color} disabled={disabled} onChange={e=>onChange({ass_palette:colours.map((v,j)=>i===j?e.target.value:v).join(",")})}/>)}
          <SakugaButton compact variant="secondary" disabled={disabled || !r.ass_palette} onClick={()=>onChange({ass_palette:""})}>{t("恢复自动","Reset","自動に戻す")}</SakugaButton>
        </div>
        <span style={{background:"#182236",color:"white",borderRadius:10,padding:10,display:"flex",flexWrap:"wrap",gap:12}}>
          {colours.map((c,i)=><b key={i} style={{textShadow:[[-1,1],[1,1],[-1,-1],[1,-1]].map(([x,y])=>x+"px "+y+"px 1px "+c).join(",")}}>{t("示例","Sample","例")} {i+1}</b>)}
        </span>
      </details>}
    </>}
    {(r.diarize && r.diarize !== "off" || r.asr && r.asr !== "local") && check("small_track_lanes",t("合并未命名的小轨为「其他」","Group short unnamed tracks as Other","短い無名トラックを「その他」にまとめる"))}
    {translating && <div className="field">
      <FieldHelp label={t("翻译中的语气词","Filler words","相づちの処理")} hint={t("自动按风格或配置，默认标准。效率档和中文仅纠错不受影响。","Auto follows style or config, then Standard. Efficiency and Chinese correction are unaffected.","自動はスタイル・設定を優先し、既定は標準。効率モードと中国語校正は対象外です。")}/>
      <CustomSelect disabled={disabled} value={r.filler_tier || ""} onChange={v=>onChange({filler_tier:(v||null) as TaskRequest["filler_tier"]})}
        options={[{value:"",label:t("自动","Auto","自動")},{value:"保留",label:t("保留附和","Keep responses","相づちを残す")},{value:"标准",label:t("标准","Standard","標準")},{value:"精简",label:t("精简","Concise","簡潔")}]}/>
    </div>}
    {canRetry && <div className="field">
      <FieldHelp label={t("错语种片段备用转写","Fallback for wrong-language segments","言語誤認時の再文字起こし")} hint={t("先指定识别语言。仅失败片段会发给所选服务，可能计费。","Choose a source language first. Only failed clips go to the selected service; fees may apply.","言語を指定してください。失敗部分のみ選択サービスに送信します。料金が発生する場合があります。")}/>
      <CustomSelect disabled={disabled || !r.language} value={r.asr_fallback || ""} onChange={v=>onChange({asr_fallback:(v||null) as TaskRequest["asr_fallback"],allow_fish_repair:false})}
        options={[{value:"",label:r.language?t("关闭","Off","オフ"):t("请先指定识别语言","Choose language first","先に言語を指定")},{value:"mai2",label:"MAI2"},{value:"scribe",label:"Scribe"},{value:"gemini-transcribe",label:"Gemini"}]}/>
    </div>}
    {[r.asr,r.asr_rows,r.asr_fallback].includes("mai2") && r.asr_repair!=="off" && check("allow_fish_repair",t("允许 MAI2 补漏（Vercel 可能另发片段给 Fish Audio，仅本次）","Allow MAI2 repair (Vercel may also send clips to Fish Audio, this run only)","MAI2 の補完を許可（今回のみ。Vercel から Fish Audio にも音声を送る場合があります）"))}
    {(translating || canRetry) && check("accept_flawed",t("重试耗尽后保留可用结果（需复核，停用自动上传）","Keep partial results after retries (review required, auto-upload off)","再試行後も部分結果を保持（要確認、自動アップロード停止）"))}
  </div>;
}
