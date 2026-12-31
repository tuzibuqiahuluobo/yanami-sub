"use client";
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { desktopApi } from "@/lib/bridge";
import NumberFlow from "@number-flow/react";
import type { WorkerEvent } from "@/lib/types";
import { interfaceMessage } from "@/lib/interfaceMessages";
import { useLanguage } from "./LanguageProvider";
import { useUiMotion } from "./Controls";

function useCopy() {
  const {language} = useLanguage();
  return (zh:string,en:string,ja:string) => language==="zh" ? zh : language==="ja" ? ja : en;
}

export function LogViewer({lines,taskId}:{lines:string[];taskId?:string|null}) {
  const {t} = useLanguage();
  const tr = useCopy();
  const [search,find] = useState("");
  const [errors,filter] = useState(false);
  const [feedback,report] = useState("");
  const drawer = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const shown = lines.filter(line => (!errors || /error|fail|exception|timeout|失败|错误|超时|失敗|エラー/i.test(line))
    && line.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(()=>{
    if (!search && !errors && following.current && drawer.current) drawer.current.scrollTop = drawer.current.scrollHeight;
  },[lines.length,lines.at(-1),search,errors]);
  useEffect(()=>report(""),[search,errors,lines.length,lines.at(-1)]);
  return <>
    <div className="log-filter">
      <input type="search" placeholder={tr("搜索日志","Search logs","ログを検索")} aria-label={tr("搜索日志","Search logs","ログを検索")} value={search} onChange={e=>find(e.target.value)}/>
      <label><input type="checkbox" checked={errors} onChange={e=>filter(e.target.checked)}/>{tr("仅错误","Errors only","エラーのみ")}</label>
      <button type="button" className="button button-secondary button-compact" disabled={!shown.length} onClick={async()=>{
        try { await navigator.clipboard.writeText(shown.join("\n")); report(tr("已复制","Copied","コピーしました")); }
        catch { report(tr("请手动复制","Copy manually","手動でコピーしてください")); }
      }}>{tr("复制","Copy","コピー")} · {shown.length}</button>
      {taskId && <button className="button button-secondary button-compact" type="button" onClick={async()=>{
        try {const result=await desktopApi.exportTaskLog(taskId); report(result.cancelled ? "" : tr("已导出","Exported","保存しました"));}
        catch { report(tr("导出失败","Export failed","保存に失敗しました")); }
      }}>{tr("导出完整日志","Export full log","全ログを保存")}</button>}
      <span role="status">{feedback}</span>
    </div>
    <div ref={drawer} onScroll={e=>{
      const node=e.currentTarget;
      following.current=node.scrollHeight-node.scrollTop-node.clientHeight<24;
    }} className="log-drawer" role="log" aria-label={t.processing.logAria}>
      {shown.length ? shown.map((line,i)=><div key={i}>{line}</div>) : lines.length ? tr("无匹配记录","No matches","一致なし") : t.processing.waitingLogs}
    </div>
  </>;
}

export function TaskMonitor({events=[],running,batch=false}:{events?:WorkerEvent[];running:boolean;batch?:boolean}) {
  const {t,language}=useLanguage();
  const tr=useCopy();
  const animate=useUiMotion();
  const [open,setOpen]=useState(false);
  if (!events.length) return null;
  const stages:Record<string,string> = {
    vocal:t.processing.stages.vocal,aligned:t.processing.stages.aligned,stable:t.processing.stages.stable,
    "raw-srt":t.processing.stages.rawSrt,"translated-srt":t.processing.stages.translatedSrt,"final-srt":t.processing.stages.finalSrt,
    download:tr("下载","Download","ダウンロード"),asr:tr("语音识别","Speech recognition","音声認識"),
    llm:tr("纠错翻译","Translation","翻訳")
  };
  const units:Record<string,string> = {windows:tr("窗口","windows","ウィンドウ"), clips:tr("片段","clips","クリップ"),"段":tr("段","segments","区間"),"桶弹幕":tr("桶弹幕","chat batches","コメント群"),seconds:tr("秒","seconds","秒")};
  const recent=[...events].reverse();
  const entered=recent.find(e=>e.type==="stage");
  const current=recent.find(e=>e.type==="stage" || (e.type==="progress" &&
    (!entered || entered.payload.stage===e.payload.stage)));
  const p=current?.payload;
  const stage=String(p?.stage ?? "");
  const model=String(recent.find(e=>String(e.payload.message ?? "").includes("Model call:"))?.payload.message ?? "")
    .match(/Model call: .*?model=(.+?) status=(\w+)/);
  const count=Number(p?.completed), total=Number(p?.total);
  const valid=running && total>0 && count>=0 && count<=total;
  const last=recent[0];
  const samples = [];
  if (valid) for (const e of recent) {
    if (e.type === "stage") break;
    if (e.type !== "progress") continue;
    if (e.payload.stage !== stage || e.payload.total !== total || e.payload.detail !== p?.detail ||
        e.payload.unit !== p?.unit || Number(e.payload.completed) > count) break;
    samples.push(e);
  }
  const first = samples.at(-1);
  const seconds = first && current ? (Date.parse(current.timestamp)-Date.parse(first.timestamp))/1000 : 0;
  const diff = count-Number(first?.payload.completed);
  const eta = seconds >= 5 && diff > 0 && count < total ? Math.ceil(seconds*(total-count)/diff) : 0;
  const lines = batch && open ? events.map(({timestamp,payload:d})=>new Date(timestamp).toLocaleTimeString()+"  "+(d.stage ? (stages[String(d.stage)] ?? d.stage)+" · " : "")+
    (d.message ?? [d.detail,String(d.completed)+" / "+d.total,units[String(d.unit)] ?? d.unit].filter(Boolean).join(" "))) : [];
  return <div className="task-monitor">
    <motion.div key={stage} className="monitor-line" initial={animate?{opacity:0,y:3}:false} animate={{opacity:1,y:0}} transition={{duration:animate ? .18 : 0,ease:[.2,.7,.2,1]}}>
      {batch && stage && <b>{stages[stage] ?? stage}</b>}
      {valid && <b>{p?.detail ? interfaceMessage(String(p.detail),language)+" · " : ""}<NumberFlow value={count} animated={animate}/> / {total} {units[String(p?.unit)] ?? p?.unit as string}</b>}
      {eta > 0 && <span>{tr("本阶段约剩","Stage estimate","工程の残り約")} {Math.floor(eta/60)}:{String(eta%60).padStart(2,"0")}</span>}
      {model && <span>{model[2]==="answered"?tr("最近响应","Last response","直近の応答"):tr("最近失败","Last failure","直近の失敗")} · {model[1]}</span>}
      <span>{tr("最近活动","Last activity","最終更新")} · {new Date(last.timestamp).toLocaleTimeString()}</span>
    </motion.div>
    {valid && <progress aria-label={t.processing.stageProgress} value={count} max={total}/>}
    {batch && <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>{tr("此项近期日志","Recent item logs","この項目の最新ログ")}</summary>{open && <LogViewer lines={lines}/>}</details>}
  </div>;
}
