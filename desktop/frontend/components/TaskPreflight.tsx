"use client";

import { useEffect, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { Preflight, TaskRequest } from "@/lib/types";
import { useLanguage } from "./LanguageProvider";
import { FieldHelp } from "./FieldHelp";
import { SakugaText, SakugaButton } from "./SakugaControls";

function space(bytes: number) {
  return bytes >= 2 ** 30 ? (bytes / 2 ** 30).toFixed(2) + " GiB" : Math.ceil(bytes / 2 ** 20) + " MiB";
}

export function TaskPreflight({ rows, onBlocked }: {rows: TaskRequest[]; onBlocked: (blocked: boolean) => void}) {
  const [revision, refresh] = useState(0);
  const { language } = useLanguage();
  const zh = language === "zh";
  const [plan, setPlan] = useState<Preflight>();
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  // Do not send prompts, credentials or unrelated editor state to the probe.
  const key = JSON.stringify(rows.map(({input, stage, asr, device, gpu_tier, separate, qwen_verify, download_video_source}) =>
    ({input, stage, asr, device, gpu_tier, separate, qwen_verify, download_video_source})));
  useEffect(() => {
    let current = true;
    setPlan(undefined);
    setError("");
    onBlocked(false);
    if (key === "[]") return;
    const timer = setTimeout(() => {
      desktopApi.taskPreflight(JSON.parse(key)).then(value => { if (!current) return;
        onBlocked(value.disks.some(d => d.free < d.need));
        setPlan(value); })
        .catch(reason => { if (current) setError(String(reason)); });
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [key, revision, onBlocked]);
  if (!rows.length) return null;
  const cost = Number(price);
  return <div className="inline-note field field-wide" role="status">
    <FieldHelp label={language === "ja" ? "タスクの事前チェック" : zh ? "任务预检" : "Before starting"} hint={language === "ja" ? "作業中の音声、欠落モデル、ダウンロードリザーブの見積もりでは、スペースは使用されません。リンクは、30 分、ビデオ 1 GiB またはオーディオ 128 MiB のいずれかで、長いビデオは余分な空き容量が必要です。" : zh ? "按工作音频、缺失模型和下载预留估算，不会占用空间。链接暂按 30 分钟、视频 1 GiB 或音频 128 MiB 估算，长视频请多留空间。" : "Estimated working files and missing models, not a reservation. Unknown duration assumes 30 min; links budget 1 GiB video or 128 MiB audio. Allow extra for long videos."} />
    <div><SakugaButton compact variant="secondary" disabled={!plan && !error} onClick={() => refresh(n => n + 1)}>{language === "ja" ? "再チェック" : zh ? "重新检查" : "Recheck"}</SakugaButton></div>
    {error || (!plan && (language === "ja" ? "ローカルスペースをチェックしています..." : zh ? "正在检查本地空间…" : "Checking storage…"))}
    {plan?.drivers?.some(v => parseInt(v) < 580) && <strong className="field-error">
      NVIDIA {plan.drivers.join(", ")} · {language === "ja" ? "CUDA 13 には 580+ ドライバーが必要です。アップグレードするか、CPU を使用してください。" : zh ? "CUDA 13 需要 580+ 驱动，请升级驱动或改用 CPU。" : "CUDA 13 requires driver 580+. Update or use CPU."}
    </strong>}
    {plan?.disks.map(d => <div key={d.path} className={d.free < d.need ? "field-error" : "field-help"} style={{overflowWrap:"anywhere"}}>
      <strong>{d.free < d.need ? (language === "ja" ? "スペース不足 " : zh ? "空间不足 · " : "Low space · ") : ""}{d.path}</strong>
      <div>{language === "ja" ? "必要容量の目安 " : zh ? "预计需 " : "Budget "}{space(d.need)} · {language === "ja" ? "利用可能 " : zh ? "可用 " : "Free "}{space(d.free)}</div>
    </div>)}
    {!!plan?.unknown && <small>{language === "ja" ? plan.unknown + " 件の所要時間が不明です。容量のみ概算し、料金には含めません。" : zh ? plan.unknown + " 项时长未知，空间仅粗估，不计入费用。" : plan.unknown + " unknown durations: rough storage only, excluded from cost."}</small>}
    {!!plan?.translations && <details>
      <summary>{language === "ja" ? "翻訳依頼と費用見積り" : zh ? "翻译请求与费用估算" : "Translation estimate"} · {plan.calls ? (language === "ja" ? "約 " + plan.calls + " 回以上" : zh ? "约 " + plan.calls + " 次起" : "~" + plan.calls + " calls") : (language === "ja" ? "時間不明" : zh ? "时长未知" : "Unknown")}</summary>
      <p>{language === "ja" ? "5 分に 1 回のリクエストを想定した概算です。実際の費用は音声密度やモデルで異なり、文字起こし、再試行、判定、チャットは含みません。" : zh ? "按每 5 分钟一次基础请求模拟，实际按语音密度、模型和窗口变化。未计转写、重试、裁判和弹幕，不是账单。" : "Scenario: one request per 5 minutes. Actual windows vary. Excludes ASR, retries, judging and chat."}</p>
      {plan.calls > 0 && <div className="batch-row-file">
        <div className="field"><SakugaText label={language === "ja" ? "1回あたりの価格(元)" : zh ? "单次均价（元）" : "CNY per call"} placeholder={language === "ja" ? "1回あたりの平均費用(元)を入力" : zh ? "输入单次平均费用（元）" : "Average CNY per call"} value={price} onChange={e => setPrice(e.target.value)} /></div>
        <strong>{price.trim() && Number.isFinite(cost * plan.calls) && cost >= 0 ? "≈ ¥" + (cost * plan.calls).toFixed(3) : (language === "ja" ? "平均単価を入力" : zh ? "待填均价" : "Set rate")}</strong>
      </div>}
    </details>}
  </div>;
}
