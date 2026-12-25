"use client";
import { useState } from "react";
import { desktopApi } from "@/lib/bridge";
import { useLanguage } from "./LanguageProvider";
import { SakugaButton } from "./SakugaControls";

export function ReviewTimeline({path,batchId=""}:{path:string;batchId?:string}) {
  const {language}=useLanguage();
  const t=(zh:string,en:string,ja:string)=>language==="zh"?zh:language==="ja"?ja:en;
  const [rows,setRows]=useState<{kind:string;time:string}[]>();
  const [failed,setFailed]=useState(false);
  return <details className="review-times" onToggle={async event=>{
    if(!event.currentTarget.open || rows) return;
    setFailed(false);
    try { setRows((await desktopApi.reviewTimeline(path,batchId)).rows); }
    catch { setFailed(true); }
  }}>
    <summary>{t("待复核 · 查看时间码（未自动上传）","Review timecodes · auto-upload skipped","要確認 · タイムコードを表示（自動送信なし）")}</summary>
    {failed ? t("无法读取，请打开报告","Open the report to check","レポートを開いてください") :
      !rows ? "…" : !rows.length ? t("无精确时间码，请查看报告","No timecodes. Check the report.","時刻情報なし。レポートを確認してください。") :
      <ol>{rows.map(({kind,time},i)=><li key={i}><b>{kind}</b> <code>{time}</code></li>)}</ol>}
  </details>;
}

export function BatchOutputs({outputs,batchId}:{outputs:Record<string,string>;batchId:string}) {
  const {language,t}=useLanguage();
  const tr=(zh:string,en:string,ja:string)=>language==="zh"?zh:language==="ja"?ja:en;
  const labels:Record<string,string>={...t.completed.labels,finalAss:"ASS · "+t.completed.labels.finalSrt,
    rawAss:"ASS · "+t.completed.labels.rawSrt,reviewReport:tr("复核报告","Review report","確認レポート"),
    speakerTimeline:tr("说话人时间线","Speaker timeline","話者タイムライン"),speakerJudge:tr("说话人裁判","Speaker judge","話者判定"),
    speakerRows:tr("说话人标注","Speaker labels","話者ラベル"),downloadedVideo:tr("源视频","Source video","元動画")};
  const entries=Object.entries(outputs);
  const list=(speaker:boolean)=>entries.filter(([k])=>k.startsWith("speaker:")===speaker).map(([k,path])=>
    <div className="batch-deliverable" key={k}>
      <SakugaButton compact variant="secondary" onClick={()=>void desktopApi.openBatchOutput(batchId,path)}>
        {speaker?tr("打开分轨","Open track","トラックを開く"):labels[k]||tr("打开","Open","開く")}
      </SakugaButton><code className="result-path">{path}</code>
    </div>);
  const tracks=list(true);
  return <div className="batch-deliverables">
    {outputs.reviewReport && <ReviewTimeline key={outputs.reviewReport} path={outputs.reviewReport} batchId={batchId}/>}
    {list(false)}
    {!!tracks.length && <details><summary>{tr("分轨字幕","Speaker tracks","話者別字幕")} · {tracks.length}</summary>{tracks}</details>}
  </div>;
}
