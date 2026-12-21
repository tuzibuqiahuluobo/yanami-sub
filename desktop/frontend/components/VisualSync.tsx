"use client";

import { useRef, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import { SakugaButton } from "./SakugaControls";
import { useLanguage } from "./LanguageProvider";
import type { SideResult } from "@/lib/types";

export function RegionPicker({ recording, region, change, disabled }: {
  recording:string; region:string; change:(value:string)=>void; disabled:boolean;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [frame,setFrame] = useState("");
  const [error,setError] = useState("");
  const [seconds,setSeconds] = useState("0");
  const [loading,setLoading] = useState(false);
  const point = useRef<number[] | null>(null);
  const [box,setBox] = useState<number[]>();
  const bounds = box ?? (region === "auto" ? undefined : region.split(",").map(Number));
  const coord = (e:React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.max(0,Math.min(100,100*(e.clientX-r.left)/r.width)),Math.max(0,Math.min(100,100*(e.clientY-r.top)/r.height))];
  };
  return <div className="field">
    <span>{language === "ja" ? "番組エリア" : zh?"节目区域":"Program region"} · {region==="auto"?(language === "ja" ? "自動認識" : zh?"自动识别":"Auto"):region+" %"}</span>
    <div className="knowledge-actions">
      <SakugaButton compact variant="secondary" disabled={disabled} onClick={()=>change("auto")}>{language === "ja" ? "自動認識" : zh?"自动识别":"Auto"}</SakugaButton>
      <SakugaButton compact variant="secondary" disabled={disabled} onClick={()=>change("0,0,100,100")}>{language === "ja" ? "フルスクリーン" : zh?"全画面":"Full frame"}</SakugaButton>
    </div>
    <div className="batch-row-file">
      <label className="field">{language === "ja" ? "プレビュー位置(秒)" : zh?"录播预览位置（秒）":"Preview time (s)"}
        <input type="number" min="0" max="21600" value={seconds} disabled={disabled||loading} onChange={e=>setSeconds(e.target.value)} />
      </label>
      <SakugaButton compact variant="secondary" disabled={disabled||loading||!recording} busy={loading} onClick={async done=>{
        setLoading(true);setError("");setFrame("");
        try { setFrame((await desktopApi.sideFrame(recording,Number(seconds))).image);done(); }
        catch(e){setError(String(e));} finally{setLoading(false);}
      }}>{language === "ja" ? "プレビューとチェック" : zh?"预览并框选":"Preview & crop"}</SakugaButton>
    </div>
    {error && <small role="alert">{error}</small>}
    {frame && <>
      <small>{language === "ja" ? "メインキャストやチャットエリアを避けて、画面をドラッグします。 セグメント全体の録音に使用されます。" : zh?"拖动框选节目画面，避开主播和聊天区。框选范围用于整段录播。":"Drag around the program. One region applies to the entire recording."}</small>
      <div style={{position:"relative",touchAction:"none",cursor:"crosshair",userSelect:"none"}}
        onPointerDown={e=>{if(disabled)return;e.currentTarget.setPointerCapture(e.pointerId);point.current=coord(e);}}
        onPointerMove={e=>{
          if(!point.current||disabled)return;
          const [x,y]=point.current,[a,b]=coord(e);
          setBox([Math.min(a,x),Math.min(b,y),Math.abs(a-x),Math.abs(b-y)]);
        }}
        onPointerCancel={()=>{point.current=null;setBox(undefined);}}
        onPointerUp={()=>{
          if(!disabled && box && box[2]>=5 && box[3]>=5)change(box.map(v=>Math.floor(v*100)/100).join(","));
          point.current=null;setBox(undefined);
        }}>
        <img src={frame} draggable={false} alt={language === "ja" ? "録画の映像" : zh?"录播画面":"Recording"} style={{width:"100%",display:"block"}} />
        {bounds && <div style={{position:"absolute",pointerEvents:"none",border:"2px solid #79caff",background:"#559fff24",
          left:bounds[0]+"%",top:bounds[1]+"%",width:bounds[2]+"%",height:bounds[3]+"%"}} />}
      </div>
    </>}
  </div>;
}

export function SyncSummary({data}:{data:NonNullable<SideResult["alignment"]>}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const duration=data.segments.reduce((sum,p)=>sum+p.end-p.start,0);
  return <div className="field">
    <strong>{language === "ja" ? "画面マッチ" : zh?"画面匹配":"Matched"} {Math.round(duration/data.duration*100)}% · {data.segments.length} {language === "ja" ? "区間" : zh?"段":"sections"}</strong>
    <small>{language === "ja" ? "一致または一時停止されていない部分は字幕を挿入しません。範囲(左、上、幅、高さ)" : zh?"未匹配或暂停的部分不插入字幕。区域（左、上、宽、高）":"Gaps are skipped. Crop (left, top, width, height)"}：{data.region.map(v=>Math.round(v*100)+"%").join(" / ")}</small>
    <div style={{maxHeight:170,overflowY:"auto"}}>
      {data.segments.map(p=><div key={p.start}>{p.ambiguous||p.score<.9?"⚠ ":""}{language === "ja" ? "録画" : zh?"录播":"Recording"} {p.start.toFixed(1)}–{p.end.toFixed(1)}s ← {language === "ja" ? "元動画" : zh?"原片":"Original"} {p.source.toFixed(1)}s · {p.speed.toFixed(2)}×</div>)}
    </div>
    {data.examples?.map((cue,i)=><small key={i}>{cue.time.toFixed(1)}s · {cue.text}</small>)}
    <small>{language === "ja" ? "は、マッチングが弱いことを示します。重複する画面が間違っている可能性があります。ペアリングを後で適用してください。" : zh?"⚠ 表示匹配较弱。重复画面可能错位，请核对后应用。":"⚠ Weak match. Verify repeated scenes before applying."}</small>
  </div>;
}
