"use client";
import { useEffect, useState, useRef } from "react";
import { Clapperboard } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import { useLanguage } from "./LanguageProvider";
import { CustomSelect } from "./CustomSelect";
import { ConfirmDialog } from "./ConfirmDialog";
import { SakugaButton, SakugaCheck } from "./SakugaControls";

type Result = {
  saved?:number; image?:string; ms?:number; shortest?:number; visible?:boolean; stopped?:boolean;
  total?:number; done?:number; project?:string;
  status?:string; hasSrt?:boolean; hasXml?:boolean; error?:string; path?:string; sequence?:string; name?:string; fps?:string;
  width?:number; height?:number; id?:string; count?:number; clips?:number; need?:number;
  free?:number; part?:number; parts?:number; progress?:number; speakers?:number; digest?:string;
  sent?:number; variable?:boolean; action?:string;
};
const call = (action:string, payload?:object) => desktopApi.videoStudio(action,payload) as Promise<Result>;
const rates = ["24000/1001","24","25","30000/1001","30","50","60000/1001","60"];
const size = (bytes=0) => (bytes/1048576).toFixed(1)+" MiB";
const leaf = (path:string)=>path.split(/[\\/]/).pop();

export function PremiereTool(){
  const {language}=useLanguage();
  const t=(zh:string,en:string,ja:string)=>language==="zh"?zh:language==="ja"?ja:en;
  const [cfg,set]=useState({subtitle:"",mode:"text",style:"source",directory:"",width:1920,height:1080,fps:"30",split:true});
  const [seq,sequence]=useState<Result>();
  const [plan,preview]=useState<Result>();
  const [job,update]=useState<Result>();
  const [waiting,wait]=useState(false);
  const [error,fail]=useState("");
  const [sent,notify]=useState(0);
  const [kind,prompt]=useState("");
  const [template,choose]=useState("");
  const [proof,show]=useState<Result>();
  const [trial,review]=useState<Result>();
  const [fields,map]=useState(["all"]);
  const [writing,write]=useState(false);
  const [progress,tick]=useState<Result>();
  const stop=useRef(false);
  useEffect(()=>()=>{stop.current=true},[]);
  const running=job?.status==="running", busy=waiting||running;
  const labels:Record<string,string>={
    desktop:t("请在桌面版中使用。","Use the desktop app.","デスクトップ版でご利用ください。"),
    tools:t("请在资源页安装 FFmpeg。","Install FFmpeg under Resources.","リソースから FFmpeg をインストールしてください。"),
    space:t("空间不足，请更换目录。","Not enough space. Change folder.","容量不足です。保存先を変更してください。"),
    changed:t("字幕已变化，请重新检查。","Subtitles changed. Check again.","字幕が変わりました。再確認してください。"),
    busy:t("其他任务正在运行。","Another job is running.","別の処理が実行中です。"),
    segments:t("分段过多或帧率不适用，请选完整 MOV。","Too many clips or incompatible frame rate. Use full MOV.","区間数またはフレームレートが非対応です。全編 MOV を選択してください。"),
    format:t("请检查 ASS / SRT 时间码和编码（UTF-8 或 UTF-16 BOM）。","Check ASS/SRT timing and encoding (UTF-8 or UTF-16 BOM).","ASS/SRT の時刻と文字コード（UTF-8 または UTF-16 BOM）を確認してください。"),
    mcp:t("请启动 PR、打开 MCP Bridge 面板并激活序列。连接异常时先核对工程，避免重复导入。","Open Premiere, MCP Bridge and an active sequence. Check the project before retrying.","Premiere、MCP Bridge とシーケンスを開いてください。再試行前にプロジェクトを確認してください。"),
    sequence:t("序列已改变，请重新读取。","Sequence changed. Read again.","シーケンスを再取得してください。"),
    track:t("请先在最上方新建空视频轨。","Create an empty top video track.","最上部に空のビデオトラックを作成してください。"),
    template:t("此模板不能安全替换文字。请选用 AE 制作、开放文字字段的 MOGRT，或发送 SRT。","Choose an After Effects MOGRT with editable text or send SRT. This template cannot be safely edited.","このテンプレートでは安全に置換できません。文字を編集できる AE 製 MOGRT か SRT を使ってください。"),
    short:t("有字幕短于一帧，请先调整时间码。","A cue collapses to zero frames. Adjust its timing.","1フレーム未満の字幕があります。時間を調整してください。"),
    unverified:t("无法核实文字，已停止。请检查已导入的图形，勿重复发送。","Text verification failed. Check existing graphics before retrying.","文字を確認できないため停止しました。再送前に配置済みのグラフィックを確認してください。"),
    cache:t("续渲文件损坏，请更换输出目录。","Invalid checkpoint. Choose another output folder.","再開ファイルが壊れています。保存先を変えてください。"),
    trial:t("请先试写第一句。","Test the first cue first.","先に1件試してください。"),
    overlap:t("字幕有重叠，请分轨后分别写入。","Separate overlapping cues into different tracks.","重複する字幕を別トラックに分けてください。"),
    pr_action:t("PR 未确认完成，请先核对已导入的素材与时长。","Premiere did not confirm completion. Check imported items and durations.","完了を確認できません。素材と長さを確認してください。"),
    encode:t("渲染失败，请检查 FFmpeg 的 libass 与 ProRes 支持。","Check FFmpeg libass and ProRes support.","FFmpeg の libass と ProRes 対応を確認してください。"),
  };
  function change(v:Partial<typeof cfg>){
    show(undefined);review(undefined);set(c=>({...c,...v}));preview(undefined);update(undefined);notify(0);fail("");
  }
  async function perform(fn:()=>Promise<void>){
    if(busy)return;
    wait(true);fail("");notify(0);
    try{await fn()}catch(e){fail(e instanceof Error?e.message:"invalid")}finally{wait(false)}
  }
  async function request(action:string,data?:object){
    const r=await call(action,data);
    if(r.error)throw new Error(r.error);
    return r;
  }
  useEffect(()=>{
    let live=true;
    const sync=()=>call("status").then(r=>{
      if(!live)return;
      if(r.action==="premiere"&&(!job||job.id===r.id))update(r);
      else if(running) {update(undefined);fail("busy")}
    }).catch(()=>{if(live&&running){update(undefined);fail("invalid")}});
    if(!job&&!cfg.subtitle)void sync();
    const timer=running?setInterval(sync,750):undefined;
    return ()=>{live=false;clearInterval(timer)}
  },[running,job?.id,cfg.subtitle]);
  async function match(pr:boolean){
    const video=pr?null:(await desktopApi.selectInputFile()).path;
    if(!pr&&!video)return;
    const r=await request(pr?"pr_sequence":"pr_video",{video});
    if(!r.width||!r.height||!r.fps)throw new Error("invalid");
    sequence(pr?r:undefined);
    change({width:r.width,height:r.height,fps:r.fps});
    if(r.variable)fail(t("变帧率视频：请核对 PR 序列帧率。","Variable frame rate: verify against Premiere.","可変フレームレートです。シーケンスを確認してください。"))
  }
  const button=(label:string,fn:()=>Promise<void>,disabled=false)=><SakugaButton compact variant="secondary" disabled={busy||disabled} onClick={()=>void perform(fn)}>{label}</SakugaButton>;
  const problem=error||job?.error;
  const insufficient=!!plan&&(plan.need||0)+67108864>(plan.free||0);
  const movie=cfg.mode!=="text";
  const send=async()=>{
    const selected=kind;prompt("");
    const batch=selected==="mogrt"||selected==="trial";
    stop.current=false;write(batch);tick(undefined);
    const timer=batch?setInterval(()=>void call("pr_progress",{id:job?.id}).then(tick).catch(()=>{}),800):undefined;
    try{
      do{
        const r=await request("pr_send",{kind:selected,expected:seq,sequence:seq?.sequence,template,fields,id:job?.id,confirmed:true});
        notify(r.sent||0);
        if(selected==="trial"){review(r);break}
        if(!batch||r.stopped||!r.total||!r.sent||r.sent>=r.total)break;
      }while(!stop.current)
    }finally{clearInterval(timer);write(false)}
  };
  const inspect=async()=>{
    show(undefined);preview(undefined);
    const info=await request("pr_plan",cfg);preview(info);
    if(movie)show(await request("pr_preview",{...cfg,digest:info.digest}));
  };
  return <section className="primary-panel channel-panel pr-assistant">
    <div className="section-heading"><h2><Clapperboard size={19}/>{t("ASS 字幕导入 PR 工具","Import ASS into PR","ASS 字幕を PR に読み込む")}</h2></div>
    <details open className="studio-review"><summary>{t("新手教程与使用说明","Getting started","初めての方へ")}</summary>
      <ol>
        <li>{t("选择 ASS 或 SRT。只想在 PR 改字，选择 SRT；要保留样式，选择 MOV + XML。","Choose ASS or SRT. Use SRT for editable text or MOV + XML to keep styling.","ASS / SRT を選び、文字編集なら SRT、装飾の保持なら MOV + XML を選択。")}</li>
        <li>{t("匹配原视频或 PR 序列的尺寸与帧率，先试渲染最短句，检查字体和时长。","Match sequence size and fps. Preview the shortest cue to check fonts and timing.","サイズと fps を合わせ、最短字幕でフォントと表示時間を確認。")}</li>
        <li>{t("选择输出目录并导出。在 PR 中导入 SRT 或 XML，放到视频上方。不要移动 MOV 文件；修改样式需重新导出。","Export, import the SRT or XML into PR and place above the video. Keep MOV files in place. Re-export after style changes.","出力後 SRT または XML を PR に読み込み映像の上へ配置。MOV は移動せず、装飾変更時は再出力します。")}</li>
      </ol></details>
    <div className="pr-lane"><b>01</b><div>
      <strong>{t("字幕来源","Subtitle source","字幕ファイル")}</strong>
      <div className="pr-actions">{button(t("选择 ASS / SRT","Choose ASS / SRT","ASS / SRT を選択"),async()=>{
        const {path}=await desktopApi.selectSubtitleFile(); if(path)change({subtitle:path})
      })}<code title={cfg.subtitle}>{leaf(cfg.subtitle)||"—"}</code></div>
      <SakugaCheck checked={cfg.split} disabled={busy} onChecked={split=>change({split})}>{t("另存说话人 SRT（按姓名，缺省用样式）","Separate SRTs by speaker, falling back to style","話者ごとに SRT を保存（名前がなければスタイル別）")}</SakugaCheck>
    </div></div>
    <div className="pr-lane"><b>02</b><div>
      <strong>{t("交付格式","Deliverables","出力形式")}</strong>
      <CustomSelect disabled={busy} value={cfg.mode} ariaLabel={t("交付格式","Deliverables","出力形式")} onChange={mode=>change({mode,style:mode==='text'?'source':cfg.style})}
        options={[{value:"text",label:t("可编辑 SRT · 仅文字","Editable SRT · text only","編集可能な SRT · テキストのみ")},
        {value:"sparse",label:t("SRT + 分段透明 MOV + XML","SRT + sparse alpha MOV + XML","SRT + 分割透過 MOV + XML")},
        {value:"full",label:t("SRT + 完整透明 MOV","SRT + full alpha MOV","SRT + 全編透過 MOV")}]} />
      {movie&&<>
        <strong>{t("字幕样式 · 不需要 AE","Caption style · no AE required","字幕スタイル · AE 不要")}</strong>
        <CustomSelect disabled={busy} value={cfg.style} ariaLabel={t("字幕样式","Caption style","字幕スタイル")} onChange={style=>change({style})}
          options={[{value:"source",label:t("原字幕样式","Source style","元のスタイル")},
          {value:"live",label:t("Yanami Live · 直播描边","Yanami Live · Outline","Yanami Live · 縁取り")},
          {value:"duo",label:t("Yanami Duo · 双语分层（已有两行）","Yanami Duo · Two existing lines","Yanami Duo · 既存の2行を色分け")},
          {value:"cast",label:t("Yanami Cast · 按 ASS 说话人配色","Yanami Cast · ASS speaker colors","Yanami Cast · ASS 話者別カラー")}]}/>
      </>}
      <small>{t("SRT 不含特效。MOV 保留外观，覆盖至最后一条字幕。分段模式跳过超过 3 秒的空档。","SRT drops styling. MOV keeps the look until the last cue. Sparse mode skips gaps over 3 seconds.","SRT は文字のみ。MOV は最後の字幕まで装飾を保持。分割時は3秒超の空白を省きます。")}</small>
      <div className="pr-actions">
        {movie&&button(t("匹配视频","Match video","動画に合わせる"),()=>match(false))}
        {button(t("读取 PR 序列","Read PR sequence","PR シーケンスを取得"),()=>match(true))}
        {seq&&<code>{seq.name}</code>}
      </div>
      {movie&&<div className="pr-size">
        <CustomSelect disabled={busy} ariaLabel={t("尺寸","Size","サイズ")} value={cfg.width+"x"+cfg.height}
          options={Array.from(new Set([cfg.width+"x"+cfg.height,"1280x720","1920x1080","2560x1440","3840x2160","1080x1920"])).map(value=>({value,label:value.replace("x"," × ")}))}
          onChange={value=>{const [width,height]=value.split("x").map(Number);change({width,height})}}/>
        <CustomSelect disabled={busy} ariaLabel="FPS" value={cfg.fps} options={Array.from(new Set([...rates,cfg.fps])).map(value=>({value,label:value+" fps"}))}
          onChange={fps=>change({fps})}/>
      </div>}
    </div></div>
    <div className="pr-lane"><b>03</b><div>
      <strong>{t("本地导出","Local export","ローカル出力")}</strong>
      <div className="pr-actions">{button(t("选择目录","Choose folder","保存先を選択"),async()=>{
        const {path}=await request("folder");if(path)change({directory:path})
      })}<code>{cfg.directory||t("与字幕同目录","Next to subtitles","字幕と同じ場所")}</code></div>
      {plan&&<div className="pr-stats">
        <span>{plan.count} {t("条字幕","cues","字幕")} · {plan.speakers} {t("组","groups","グループ")} · {plan.clips} MOV</span>
        <code>{t("预计","Est.","推定")} {size(plan.need)} / {t("可用","free","空き")} {size(plan.free)}</code>
      </div>}
      <div className="pr-actions">
        {button(movie?t("试渲染最短句","Preview shortest cue","最短の字幕を試す"):t("检查字幕与空间","Check subtitles & space","字幕と空き容量を確認"),inspect,!cfg.subtitle)}
        <SakugaButton disabled={busy||!plan?.digest||insufficient} onClick={()=>void perform(async()=>{
          review(undefined);const r=await request("premiere",{...cfg,digest:plan?.digest});update(r)
        })}>{t("开始导出","Export","書き出す")}</SakugaButton>
        {running&&<><span>{job?.part||1}/{job?.parts||1} · {Math.floor(job?.progress||0)}%</span>
          <SakugaButton compact variant="secondary" onClick={()=>void call("cancel",{id:job?.id})}>{t("取消","Cancel","中止")}</SakugaButton></>}
      </div>
      {cfg.mode==="sparse"&&<small>{t("每段最多 60 秒。中止后用相同字幕、设置及目录继续。已缓存：","Up to 60 s per clip. Resume with identical input, settings and folder. Cached:","最大60秒ずつ。同じ字幕・設定・保存先で再開。保存済み：")}{plan?.saved||0}</small>}
      {proof?.image&&<figure className="pr-proof"><img alt={t("最短句试渲染","Shortest cue preview","最短字幕のプレビュー")} src={proof.image}/><figcaption>{proof.ms} ms · {proof.visible?t("检测到画面，请核对字幕","Check the rendered text","表示を確認してください"):t("此帧为空，建议使用 Yanami Live","Empty frame. Try Yanami Live.","空のフレームです。Yanami Live をお試しください。")}</figcaption></figure>}
      {insufficient&&<p role="alert">{labels.space}</p>}
      {job?.status==="cancelled"&&<small>{t("已取消","Cancelled","中止しました")}</small>}
      {job?.status==="done"&&<>
        <code>{job.path}</code>
        <div className="pr-actions">
          {button(t("打开结果","Show files","ファイルを表示"),async()=>{await request("open",{id:job.id})})}
          {button(t("连接当前序列","Connect to active sequence","現在のシーケンスに接続"),async()=>{review(undefined);sequence(undefined);sequence(await request("pr_sequence"))})}
        </div>
        {seq&&<div className="pr-actions">
          {button(t("发送 SRT","Send SRT","SRT を送信"),async()=>prompt("srt"),!job.hasSrt)}
          {job.hasXml&&button(t("导入透明字幕序列","Import overlay sequence","透過シーケンスを読み込む"),async()=>prompt("overlay"))}
        </div>}
        <small>{t("使用 PR 原生字幕轨改字；导入 XML 保留样式，生成独立序列。联动需要 MCP Bridge。","Edit text on a PR caption track. XML retains styling in a separate sequence. Requires MCP Bridge.","PR 字幕トラックで文字を編集。XML は別シーケンスに装飾を保持。MCP Bridge が必要です。")}</small>
        {seq&&job.hasSrt&&<details className="pr-extra"><summary>{t("已有 MOGRT · 可选","Existing MOGRT · optional","既存 MOGRT · 任意")}</summary>
          <div className="pr-actions">{button(t("选择已有模板","Choose template","テンプレートを選択"),async()=>{
            const {path}=await desktopApi.selectSubtitleFile();if(path){choose(path);review(undefined)}
          })}<code>{leaf(template)||"—"}</code></div>
          {template&&<>
            <small>{t("按模板文字字段顺序分配，未添加的字段保留原文。需要空顶轨。","Map fields in template order. Unmapped fields retain defaults. Start with an empty top track.","テンプレート順に設定。未指定は初期値を維持。最上段を空にしてください。")}</small>
            <div className="pr-size">{fields.map((v,i)=><div key={i}><strong>{t("文字","Text","テキスト")} {i+1}</strong>
              <CustomSelect disabled={busy} ariaLabel={t("文字","Text","テキスト")+" "+(i+1)} value={v}
                options={[{value:"all",label:t("全文","Full text","全文")},{value:"first",label:t("首行","First line","1行目")},{value:"rest",label:t("其余行","Remaining lines","2行目以降")},{value:"clear",label:t("留空","Blank","空白")}]}
                onChange={x=>{map(fields.map((y,j)=>i===j?x:y));review(undefined)}}/></div>)}</div>
            <div className="pr-actions">{button(t("添加字段","Add field","追加"),async()=>{map([...fields,"clear"]);review(undefined)},fields.length>=4)}
            {button(t("减少字段","Remove field","減らす"),async()=>{map(fields.slice(0,-1));review(undefined)},fields.length<=1)}
            {button(t("试写第一句","Test first cue","先頭を試す"),async()=>prompt("trial"))}</div>
            {trial&&<figure className="pr-proof">{trial.image&&<img src={trial.image} alt="Premiere"/>}
              <figcaption>{trial.shortest} ms · {t("最短句。请在 PR 核对入场动画及文字。","Shortest cue. Check intro and text in PR.","最短字幕。PR で表示を確認してください。")}</figcaption></figure>}
            {trial&&!trial.visible&&<small>{t("未检测到有效预览，请在 PR 内检查；短句建议改用 Live。","No usable frame. Check PR or try Live for short cues.","プレビューなし。PR で確認するか Live をお試しください。")}</small>}
            {trial&&button(t("已核对 · 继续写入","Reviewed · continue","確認して続行"),async()=>prompt("mogrt"),trial.sent===trial.total)}
            {writing&&<div className="pr-actions" role="status">{progress?.done||0} / {progress?.total||"…"}
              <SakugaButton compact variant="secondary" onClick={()=>{stop.current=true;void call("pr_cancel",{id:job.id}).catch(()=>{})}}>{t("本句后暂停","Pause after cue","この字幕の後に停止")}</SakugaButton></div>}
          </>}
        </details>}
      </>}
      {sent>0&&<strong role="status">{t("PR 已确认写入，请检查画面","Written to PR. Check playback","PR に書き込みました。再生して確認してください")} · {sent}</strong>}
      {problem&&<p role="alert" className="field-error">{labels[problem]||t("请检查文件、设置与本机连接。","Check files, settings and connection.","ファイルと設定、接続を確認してください。")} · {problem}</p>}
    </div></div>
    {waiting&&job?.status==="done"&&<small role="status">{t("正在与 PR 通信，请勿切换序列或编辑目标轨道。","Waiting for Premiere. Do not switch sequences or edit the target track.","Premiere と通信中です。シーケンスの切替やトラック編集はお控えください。")}</small>}
    <ConfirmDialog open={!!kind} config={{id:"premiere-transfer",allowRemember:false,title:t("确认修改 PR 工程？","Modify the Premiere project?","PR プロジェクトを変更しますか？"),
      message:[seq?.project,seq?.name,kind==="trial"?t("将第一句写入目标轨并截取预览；继续时保留该句。","Insert the first cue and capture a preview. It stays on the track.","最初の字幕を配置してプレビューします。続行時も残ります。"):kind==="mogrt"?t("每批 10 条，自动续写，期间不要编辑轨道。","Continue in groups of 10. Do not edit the track.","10件ずつ続行。トラックは編集しないでください。"):kind,job?.path,t("从序列起点对齐。请先保存工程，失败时可能已部分导入。","Aligned from sequence start. Save first; failure may leave partial imports.","先頭から配置します。事前に保存してください。失敗時に一部が残る場合があります。")].join(" · ")}}
      onCancel={()=>prompt("")} onConfirm={()=>void perform(send)}/>
  </section>;
}
