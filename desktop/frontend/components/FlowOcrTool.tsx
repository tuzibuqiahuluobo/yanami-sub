"use client";

import { useEffect, useState } from "react";
import { FileScan, FolderOpen, Play } from "lucide-react";
import { desktopApi } from "@/lib/bridge";
import type { FlowOcrField, FlowOcrOperation, FlowOcrStatus } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { Hint } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { SakugaCheck, SakugaText } from "./SakugaControls";

const actions: [string, string, string][] = [
  ["ocr", "1 · 识别画面文字", "1 · Recognize on-screen text"], ["tracks", "2 · 整理字幕轨", "2 · Build subtitle tracks"],
  ["gamescript", "2 · 提取游戏剧本", "2 · Extract game script"], ["match", "2 · 匹配剧本", "2 · Match game script"],
  ["export", "3 · 导出 SRT", "3 · Export SRT"], ["render", "3 · 生成字幕稿", "3 · Render subtitle script"],
  ["typeset", "4 · 排版 ASS", "4 · Typeset ASS"], ["burn", "5 · 烧录字幕", "5 · Burn subtitles"],
  ["models", "管理 OCR 模型", "Manage OCR models"], ["trt", "管理 TensorRT", "Manage TensorRT"], ["paths", "查看数据路径", "Show data paths"],
];
const names: Record<string, [string, string]> = {
  video: ["视频文件", "Video file"], obs: ["OCR 观测文件", "OCR observations"], tracks: ["字幕轨 JSON", "Subtitle track JSON"],
  doc: ["字幕轨或匹配产物", "Track or matching result"], ass: ["ASS 字幕", "ASS subtitle"], zip: ["离线模型包", "Offline model ZIP"],
  "--video": ["源视频", "Source video"], "--quality": ["处理档位", "Quality"], "--ocr-lang": ["识别语言", "OCR language"],
  "--start": ["起点（秒）", "Start (seconds)"], "--end": ["终点（秒）", "End (seconds)"],
  "--out": ["输出文件名", "Output filename"], "--outdir": ["结果子目录", "Result subfolder"],
};
const files = new Set(["video", "obs", "tracks", "doc", "ass", "zip", "--video"]);
const extensionOptions = new Set(["--matcher", "--preset", "--fx", "--ort-server-extra"]);

function Argument({ field, value, change, disabled, filePicker, zh }: {
  field: FlowOcrField; value: string; change: (s: string) => void; disabled: boolean; filePicker: boolean; zh: boolean;
}) {
  const name = names[field.key]?.[zh ? 0 : 1] ?? field.key;
  const choices = field.kind === "flag" || field.kind === "switch" ? field.options : field.choices;
  const defaultNote = zh ? "默认：" : "Default: ";
  const inherited = field.default ? `${defaultNote}${field.default}` : zh ? "使用默认值" : "Use default";
  const [error, setError] = useState("");
  return <div className="field flowocr-arg">
    <span className="field-with-help"><span>{name}{field.required && !["--out", "--outdir"].includes(field.key) ? " *" : ""}</span>
      {field.help && <Hint label={`${name} ${zh ? "说明" : "help"}`} hint={field.help} />}</span>
    {choices.length ? <CustomSelect ariaLabel={name} value={value} disabled={disabled} onChange={change}
      options={[{ value: "", label: inherited }, ...choices.map(item => ({ value: item || "__flowocr_empty__", label: item || (zh ? "空值 · 不启用此选项" : "Empty · disable this option") }))]} />
      : field.kind === "lines" ? <textarea aria-label={name} value={value} disabled={disabled} rows={2}
        placeholder={zh ? "每行一个值" : "One value per line"} onChange={event => change(event.target.value)} />
        : <div className="flowocr-file-row"><SakugaText aria-label={name} value={value} disabled={disabled}
          placeholder={filePicker ? (zh ? "选择文件或粘贴完整路径" : "Choose a file or paste its full path") : inherited}
          onChange={event => change(event.target.value)} />
          {filePicker && <button type="button" className="button button-secondary button-compact" disabled={disabled} onClick={async () => {
            try { const {path} = await desktopApi.selectInputFile(); if (path) change(path); setError(""); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          }}><FolderOpen size={16} aria-hidden="true" />{zh ? "选择文件" : "Browse"}</button>}</div>}
    {error && <small role="alert">{error}</small>}
  </div>;
}

export function FlowOcrTool({ initialVideo, onOpenResources }: { initialVideo: string; onOpenResources: () => void }) {
  const zh = useLanguage().language === "zh";
  const [backend, setBackend] = useState("cpu");
  const [status, setStatus] = useState<FlowOcrStatus>();
  const [op, setOp] = useState<FlowOcrOperation | null>(null);
  const [action, setAction] = useState("quick");
  const [sub, setSub] = useState("");
  const [values, setValues] = useState<Record<string, string>>({ video: initialVideo });
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await desktopApi.flowOcrStatus(backend);
        if (active) { setStatus(next); setOp(next.operation); }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : String(e)); }
      if (active && (op?.state === "running" || requesting)) timer = setTimeout(load, 900);
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [backend, op?.state, requesting]);

  const currentStatus = status?.backend === backend ? status : undefined;
  const schema = currentStatus?.schema;
  const ready = currentStatus?.installed.includes(backend) && schema?.ocr;
  const busy = requesting || checking || op?.state === "running";
  const command = schema?.[action];
  const fields = action === "quick" ? (schema?.ocr?.fields ?? []).filter(field => ["video", "--quality", "--ocr-lang", "--start", "--end"].includes(field.key))
    : [...(command?.fields ?? []), ...(command?.subcommands.find(row => row.name === sub)?.fields ?? [])];
  const primary = action === "quick" ? fields : fields.filter(field => field.required || !field.options.length || files.has(field.key));
  const advanced = fields.filter(field => !primary.includes(field));
  const askTrust = Object.entries(values).some(([key, val]) => val.trim() && extensionOptions.has(key)) ||
    (action === "trt" && ["remove", "install"].includes(sub));
  const missing = primary.some(field => field.required && !["--outdir", "--out"].includes(field.key) && !values[field.key]?.trim())
    && !(action === "tracks" && values["--print-defaults"]);
  async function checkBeforeInstall() {
    setChecking(true); setError("");
    try {
      const next = await desktopApi.flowOcrStatus(backend, true);
      setStatus(next); setOp(next.operation);
      setConfirmInstall(!next.installed.includes(backend) && next.operation?.state !== "running");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setChecking(false); }
  }
  async function submit(start: () => Promise<FlowOcrOperation | null>) {
    setRequesting(true); setError("");
    try {
      const next = await start();
      if (next) { setOp(next); setConfirmInstall(false); }
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setRequesting(false); }
  }
  function selectAction(next: string) {
    setAction(next); setSub(schema?.[next]?.subcommands[0]?.name ?? ""); setValues(next === "quick" || next === "ocr" ? { video: initialVideo } : {});
    setTrusted(false); setError("");
  }
  function renderFields(rows: FlowOcrField[]) {
    return <div className="field-grid flowocr-grid">{rows.map(field => <Argument key={field.key} field={field}
      value={values[field.key] ?? ""} disabled={Boolean(busy)} zh={zh}
      filePicker={files.has(field.key) && !(action === "models" && sub === "pack")}
      change={(value) => { setValues(current => ({ ...current, [field.key]: value })); setTrusted(false); }} />)}</div>;
  }

  return <section className="primary-panel flowocr-panel" aria-label="FlowOCR">
    <div className="section-heading"><div><h2><FileScan size={20} aria-hidden="true" /> FlowOCR · {zh ? "画面字幕识别" : "On-screen subtitles"}</h2>
      <p className="field-help">{zh ? "识别视频里看得见的文字，按画面位置生成带时间轴的字幕。不听声音，不上传视频。" : "Read visible text and turn it into timestamped tracks by region. No speech recognition or video uploads."}</p></div>
      <span className="resource-label">v{status?.version ?? "1.0.1"}</span></div>
    <div className="field-grid flowocr-grid">
      <div className="field"><span>{zh ? "运行环境" : "Runtime"}</span><CustomSelect ariaLabel={zh ? "运行环境" : "Runtime"} value={backend}
        disabled={Boolean(busy)} onChange={next => { setBackend(next); setConfirmInstall(false); selectAction("quick"); }}
        options={[{ value: "cpu", label: zh ? "CPU · 兼容性优先" : "CPU · best compatibility" },
          { value: "nvidia", label: "NVIDIA · CUDA 13 (R580+)" }]} /></div>
      {ready && <div className="field"><span>{zh ? "要做什么" : "Operation"}</span><CustomSelect ariaLabel={zh ? "要做什么" : "Operation"}
        value={action} disabled={Boolean(busy)} onChange={selectAction} options={[
          { value: "quick", label: zh ? "快速从视频提取 SRT" : "Quick video-to-SRT" },
          ...actions.map(([value, chinese, english]) => ({ value, label: zh ? chinese : english })),
        ]} /></div>}
    </div>
    {currentStatus && <div className="flowocr-block">
      {ready && <p className="field-help">{zh ? "已复用本机环境" : "Using a local runtime"} · <code>{currentStatus.runtime_path}</code></p>}
      <button type="button" className="button button-secondary button-compact" disabled={Boolean(busy)}
        onClick={() => void submit(() => desktopApi.selectFlowOcrEnvironment(backend))}>
        <FolderOpen size={15} aria-hidden="true" />{zh ? "选择已有环境" : "Use an existing runtime"}
      </button>
      {!ready && <p className="field-help">{zh ? "点击安装会先检测本机，找到兼容环境就直接使用。也可以手动选择可信的 FlowOCR 环境目录。"
        : "Install checks for a compatible local runtime first. You can also choose a trusted FlowOCR environment folder manually."}</p>}
    </div>}
    {!currentStatus && !error && <p className="field-help" role="status">{zh ? "正在检查本机环境…" : "Checking local runtimes…"}</p>}
    {!ready && currentStatus && <div className="flowocr-block">
      {confirmInstall ? <div className="agent-path-actions">
        <button type="button" className="button button-primary" disabled={Boolean(busy)} onClick={() => void submit(() => desktopApi.installFlowOcr(backend, true))}>{zh ? "确认安装，缺了再下载" : "Install, downloading only what's missing"}</button>
        <button type="button" className="button button-secondary" disabled={Boolean(busy)} onClick={() => setConfirmInstall(false)}>{zh ? "取消" : "Cancel"}</button>
      </div> : <button type="button" className="button button-primary" aria-busy={checking} disabled={Boolean(busy)} onClick={() => void checkBeforeInstall()}>
        {checking ? (zh ? "正在检测本机环境…" : "Checking for an existing runtime…") : zh ? `安装 ${backend.toUpperCase()} 环境` : `Install ${backend.toUpperCase()} runtime`}
      </button>}
    </div>}
    {ready && <div className="flowocr-block">
      {action === "quick" && <p className="field-help">{zh ? "选择视频 → 本地识别画面文字 → 输出带时间轴的 SRT。画面上不同位置的文字可能会分成多条字幕轨。" : "Select a video, recognize text locally, and export timestamped SRT. Text in different regions can produce multiple tracks."}</p>}
      {command?.help && zh && <p className="field-help">{command.help}</p>}
      {Boolean(command?.subcommands.length) && <div className="field"><span>{zh ? "操作类型" : "Subcommand"}</span><CustomSelect
        ariaLabel={zh ? "操作类型" : "Subcommand"} disabled={Boolean(busy)} value={sub} onChange={next => { setSub(next); setValues({}); setTrusted(false); }}
        options={command!.subcommands.map(row => ({ value: row.name, label: zh && row.help ? `${row.name} · ${row.help}` : row.name }))} /></div>}
      {renderFields(primary)}
      {advanced.length > 0 && <details className="details-disclosure" onToggle={event => setAdvancedOpen(event.currentTarget.open)}><summary>{zh ? "上游高级参数" : "Upstream advanced options"} · {advanced.length}</summary>{advancedOpen && renderFields(advanced)}</details>}
      {askTrust && <SakugaCheck className="switch-row" checked={trusted} disabled={Boolean(busy)} onChecked={setTrusted}>
        <span>{zh ? "我信任所填扩展，或确认安装／清除 TensorRT 组件和缓存。" : "I trust these extensions or confirm the TensorRT installation/removal."}</span></SakugaCheck>}
      <button type="button" className="button button-primary" disabled={Boolean(busy || missing || (askTrust && !trusted) || (command?.subcommands.length && !sub))}
        onClick={() => void submit(() => desktopApi.runFlowOcr(backend, action, sub, values, trusted))}>
        <Play size={15} aria-hidden="true" />{zh ? "开始处理" : "Run FlowOCR"}</button>
    </div>}
    {error && <div role="alert" className="error-banner"><span>{error}</span><button type="button" className="text-button" onClick={onOpenResources}>{zh ? "检查资源" : "Check resources"}</button></div>}
    {op && <div className="flowocr-block flowocr-result">
      <div className="agent-path-actions"><strong role="status">{op.state === "running" ? (zh ? "正在运行" : "Running") : op.state === "failed" ? (zh ? "处理失败" : "Failed") : op.state === "cancelled" ? (zh ? "已取消" : "Cancelled") : (zh ? "已完成" : "Finished")}{op.step && ` · ${op.step}`}</strong>
        {op.state === "running" ? <button type="button" className="button button-secondary button-compact" onClick={() => void desktopApi.cancelFlowOcr().catch(e => setError(String(e)))}>{zh ? "取消操作" : "Cancel run"}</button>
          : <button type="button" className="button button-secondary button-compact" onClick={() => void desktopApi.openFlowOcrResult(op.id).catch(e => setError(String(e)))}>{zh ? "打开结果和日志目录" : "Open results and logs"}</button>}</div>
      {op.error && op.state !== "cancelled" && <p className="routing-error" role="alert">{op.error}</p>}
      {op.outputs.length > 0 && <ul className="flowocr-files">{op.outputs.map(name => <li key={name}>
        <button type="button" className="button button-secondary button-compact" onClick={() => void desktopApi.openFlowOcrResult(op.id, name).catch(e => setError(String(e)))}>{name}</button></li>)}</ul>}
      {op.log && <details className="details-disclosure"><summary>{zh ? "查看运行日志" : "Show run log"}</summary><pre>{op.log}</pre></details>}
    </div>}
  </section>;
}
