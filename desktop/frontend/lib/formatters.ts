import { interfaceMessage } from "./interfaceMessages";
import type {
  CapabilityState,
  PipelineStage,
  UpdateCheck,
  WorkerEvent,
} from "./types";


export const stageLabels: Record<PipelineStage, string> = {
  vocal: "分离人声",
  aligned: "识别并对齐语音",
  stable: "稳定字幕片段",
  "raw-srt": "生成原始字幕",
  "translated-srt": "纠错与翻译",
  "final-srt": "整理最终字幕",
};


export function formatCapability(
  capabilities: Pick<CapabilityState, "translation">,
): { tone: "success" | "neutral"; title: string; detail: string } {
  if (capabilities.translation) {
    return {
      tone: "success",
      title: "翻译功能可用",
      detail: "已安全保存 Gemini API Key",
    };
  }
  return {
    tone: "neutral",
    title: "翻译功能未配置",
    detail: "不影响生成原始字幕",
  };
}


export function formatBytes(value?: number): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return "—";
  }
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && size >= 1024; index += 1) {
    size /= 1024;
    unit = units[index];
  }
  const digits = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(digits)} ${unit}`;
}


export function formatPercent(
  current?: number,
  total?: number,
): string {
  if (
    current === undefined ||
    total === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return "0%";
  }
  const percent = Math.min(100, Math.max(0, (current / total) * 100));
  return `${Math.round(percent)}%`;
}


export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  if (hours) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  }
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}


/** Match disk logs: local ISO date/time, milliseconds and explicit UTC offset. */
export function formatTaskLog(event: Pick<WorkerEvent, "timestamp" | "payload">): string {
  const message = String(event.payload.message ?? "").replace(/[\r\n]+$/, "");
  if (!message) return "";
  const timestamp = /(?:Z|[+-]\d{2}:?\d{2})$/.test(event.timestamp)
    ? event.timestamp : `${event.timestamp}Z`;
  const moment = new Date(timestamp);
  let stamp = "unknown time";
  if (Number.isFinite(moment.getTime())) {
    const pad = (value: number, length = 2) => String(value).padStart(length, "0");
    const offset = -moment.getTimezoneOffset();
    const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
    stamp = `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())} ` +
      `${pad(moment.getHours())}:${pad(moment.getMinutes())}:${pad(moment.getSeconds())}.${pad(moment.getMilliseconds(), 3)}${zone}`;
  }
  return message.replace(/\r\n?/g, "\n").split("\n")
    .map((line) => `[${stamp}] ${line}`).join("\n");
}


export function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}


/** Mirrors TaskRequest.validate_name: the stem names a directory under out/. */
export function invalidOutputName(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  return (
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed === "." ||
    trimmed === ".."
  );
}


/** Mirrors finesub_bootstrap.capabilities.is_url: what makes a source a download. */
export function isUrlSource(source: string): boolean {
  return source.startsWith("http://") || source.startsWith("https://");
}


export function formatUpdateSummary(update: UpdateCheck): string {
  if (!update.available) {
    return "已经是最新版本";
  }
  const kind = update.kind === "full" ? "完整更新" : "轻量补丁";
  return `发现 ${update.version} · ${kind} · ${formatBytes(update.size)}`;
}


export function resourceDetail(detail: string, language: import("./translations").Language) {
  if (language === "zh") return detail;
  const ja = language === "ja";
  const count = /^还需下载 (\d+\/\d+) 个模型$/.exec(detail);
  if (count) return ja ? `未ダウンロードのモデル：${count[1]}` : `Models to download: ${count[1]}`;
  if (detail === "模型权重已就绪") return ja ? "モデルの準備完了" : "Model weights ready";
  if (detail === "需要先安装 Python 运行环境") return ja ? "先に Python 実行環境をインストールしてください" : "Install the Python runtime first";
  const python = /^尚未检查本机 Python ([\d.]+)；/.exec(detail);
  if (python) return ja ? `インストール開始時に Python ${python[1]} を確認します（最大約 12 秒）。`
    : `Setup will check for Python ${python[1]} on this PC (up to 12 seconds).`;
  return detail.replace(/^使用系统已安装的版本：/, ja ? "インストール済みのバージョン：" : "Using system version: ");
}

/** Keep history cards useful without throwing away the worker's full detail. */
export function summarizeTaskError(error?: string | null, language: import("./translations").Language = "zh"): string {
  if (!error) {
    return language === "ja" ? "タスクに失敗しました。" : language === "en" ? "Task failed." : "任务失败。";
  }
  if (/Authentication required|unauthorized|invalid.?api.?key|HTTP.?401\b/i.test(error)) {
    return language === "ja" ? "API キーを確認するか、Agent CLI に再ログインしてください。" : language === "en" ? "Check your API key or sign in again using the Agent CLI." : "模型认证失败：请检查 API 密钥，或在对应 Agent CLI 中重新登录。";
  }
  if (/quota|insufficient.?credits|RESOURCE_EXHAUSTED|HTTP.?402\b/i.test(error)) {
    return language === "ja" ? "利用枠と残高を確認するか、別のモデルを選択してください。" : language === "en" ? "Check your balance and quota, or choose a different model." : "模型额度或余额不足：请检查账号额度与余额，或更换可用模型后重试。";
  }
  if (/rate.?limit|HTTP.?429\b/i.test(error)) {
    return language === "ja" ? "リクエストが多すぎます。並列数を減らすか、時間をおいて再試行してください。" : language === "en" ? "Rate limit reached. Retry later or reduce concurrency." : "模型请求过于频繁：请稍后重试或降低并发；也可能已达到服务方限额。";
  }
  if (/model.{0,40}(not found|does not exist|unavailable)|PERMISSION_DENIED|HTTP.?403\b/i.test(error)) {
    return language === "ja" ? "モデル名とアカウントの権限を確認してください。" : language === "en" ? "Check the model name and account permissions." : "模型不存在、已下线或账号无权调用：请检查模型名称与账号权限。";
  }
  if (/ConnectError|ProxyError|Server disconnected|connection reset|unreachable/i.test(error)) {
    return language === "ja" ? "ネットワーク、プロキシ、接続先を確認してください。" : language === "en" ? "Check your connection, proxy and service URL." : "模型连接中断或不可达：请检查网络、代理及服务地址；这不一定是额度不足。";
  }
  if (/TimeoutError|timed out/i.test(error)) {
    return language === "ja" ? "モデルがタイムアウトしました。ログを確認して再試行してください。" : language === "en" ? "The model timed out. Check the logs and retry." : "模型调用超时：可能是服务繁忙或网络问题，请查看详细日志后重试。";
  }
  if (
    error.includes("CapabilityUnavailableError") ||
    error.includes("retrieval=native")
  ) {
    return language === "ja" ? "ローカル検索または別のモデルを選択してください。" : language === "en" ? "Choose local search or another model." : "当前模型不支持所选联网能力，请改用本地检索或更换模型。";
  }
  if (
    error.includes("ModuleNotFoundError") ||
    error.includes("Missing dependency")
  ) {
    return language === "ja" ? "リソースで不足している依存関係をインストールしてください。" : language === "en" ? "Install missing dependencies in Resources and retry." : "运行环境缺少依赖，请打开资源页面安装并重试。";
  }
  const lines = error
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const exceptionLine = [...lines]
    .reverse()
    .find(
      (line) =>
        !line.startsWith("Traceback") &&
        !line.startsWith("File ") &&
        /(?:Error|Exception)(?::|\b)/.test(line),
    );
  const firstUsefulLine = lines.find(
    (line) =>
      !line.startsWith("Traceback") &&
      !line.startsWith("File ") &&
      !/^\^+$/.test(line),
  );
  const summary = interfaceMessage(exceptionLine || firstUsefulLine || summarizeTaskError(null, language), language);
  return summary.length > 180 ? `${summary.slice(0, 177)}…` : summary;
}
