"use client";

import { useState } from "react";
import { desktopApi } from "@/lib/bridge";
import { Hint } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";

export const agentNames: Record<string, string> = {
  LOCAL_AGY: "Antigravity CLI", LOCAL_CLAUDE: "Claude Code CLI", LOCAL_CODEX: "Codex CLI",
  LOCAL_DSH: "DeepSeek Harness CLI", LOCAL_CODEBUDDY: "CodeBuddy CLI", LOCAL_WORKBUDDY: "WorkBuddy CLI",
};

const guides: Record<string, { install: string; verify: string; zh: string; en: string }> = {
  LOCAL_AGY: { install: "irm https://antigravity.google/cli/install.ps1 | iex", verify: "agy --version",
    zh: "在新 PowerShell 运行 agy，按提示用 Google 账号或 Google Cloud 项目登录。不用把 Gemini API Key 粘贴到本软件。",
    en: "Run agy in a new PowerShell window and sign in with Google or a Google Cloud project. No Gemini API key goes into this app." },
  LOCAL_CLAUDE: { install: "irm https://claude.ai/install.ps1 | iex", verify: "claude --version",
    zh: "运行 claude，按提示登录 Claude 账号或 Anthropic Console；使用 API 计费时，也可在 Windows 用户环境变量配置 ANTHROPIC_API_KEY，然后重启应用。",
    en: "Run claude and sign in with a Claude or Anthropic Console account. For API billing, you can set ANTHROPIC_API_KEY in your Windows user environment, then restart this app." },
  LOCAL_CODEX: { install: "npm install -g @openai/codex", verify: "codex --version",
    zh: "装好后点下面的“登录 FineSub 专用 Codex”，用 ChatGPT 账号完成授权。若使用 API 计费，请在对应的 Codex 配置中登录 API Key，而不是把密钥填进路径框。",
    en: "Use ‘Sign in to Codex for FineSub’ below to authenticate with ChatGPT. For API billing, authenticate with an API key in the corresponding Codex profile, never in the path field." },
  LOCAL_DSH: { install: 'powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/peiyuwang54/deepseek-harness-cli/master/apps/cli/install/install.ps1 | iex"', verify: "dsh --version",
    zh: "在 DeepSeek 开放平台创建 API Key。运行 dsh，在首次启动的密钥输入框粘贴；以后可用 /credentials 管理。也可以设置 Windows 用户环境变量 DEEPSEEK_API_KEY，再重启应用。",
    en: "Create a key on the DeepSeek API platform. Run dsh, enter it at the first masked prompt, and manage it later with /credentials. Alternatively, set DEEPSEEK_API_KEY in your Windows user environment and restart the app." },
  LOCAL_CODEBUDDY: { install: "npm install -g @tencent-ai/codebuddy-code", verify: "codebuddy --version",
    zh: "需要 Node.js 18.20 或更新版本。安装后点“打开 CLI 登录”，选择中国站、国际站或企业域，在浏览器授权。通常不需要另填 API Key。",
    en: "Requires Node.js 18.20+. Select ‘Open CLI sign-in’, choose the China, international, or enterprise site, and finish in your browser. A separate API key is not usually needed." },
};

export function AgentInstallGuide({ tier, onInstalled }: { tier: string; onInstalled: () => Promise<unknown> }) {
  const zh = useLanguage().language === "zh";
  const [phase, setPhase] = useState<"idle" | "confirm" | "running" | "done">("idle");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const guide = guides[tier];
  if (!guide) return null;
  const commandHint = tier === "LOCAL_DSH"
    ? zh ? `请检查是否为 DeepSeek Harness CLI，而不是 DeepSeek Harness。CLI 的下载命令为：${guide.install}`
      : `Install DeepSeek Harness CLI, not DeepSeek Harness: ${guide.install}`
    : guide.install;
  async function install() {
    setError(""); setPhase("running");
    try { await desktopApi.installCodeBuddyCli(true); setPhase("done"); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase("idle"); return; }
    await onInstalled().catch(() => {});
  }
  return <details className="agent-install-guide details-disclosure" open={tier === "LOCAL_DSH" || tier === "LOCAL_CODEBUDDY" ? true : undefined}>
    <summary>{zh ? "安装与登录" : "Install and sign in"}</summary>
    <ol>
      <li><span>{zh ? "在 PowerShell 安装" : "Install in PowerShell"} </span>
        <Hint label={zh ? "安装命令" : "Installation command"} hint={commandHint} />
        <div className="agent-install-command"><code>{guide.install}</code>
          <button type="button" className="button button-secondary button-compact" onClick={async () => {
            try { await navigator.clipboard.writeText(guide.install); setCopied(true); }
            catch { setError(zh ? "无法访问剪贴板，请选中命令手动复制。" : "Clipboard unavailable; select and copy the command manually."); }
          }}>{copied ? (zh ? "已复制" : "Copied") : (zh ? "复制命令" : "Copy command")}</button></div></li>
      <li>{zh ? "打开新终端，确认版本：" : "Verify in a new terminal: "}<code>{guide.verify}</code></li>
      <li>{zh ? guide.zh : guide.en}</li>
      <li>{zh ? "回到本软件点击“开始检测”。若找不到 CLI，在下方手动选择安装路径。" : "Return to the app and run detection. If it cannot find the CLI, select its installation path below."}</li>
    </ol>
    {tier === "LOCAL_CODEBUDDY" && <div className="agent-path-actions">
      {phase === "confirm" ? <>
        <p>{zh ? "使用 npm 从官方仓库下载并全局安装到当前账户，不会登录或调用模型。" : "npm downloads the official package and installs it globally for this account. It does not sign in or call a model."}</p>
        <button type="button" className="button button-primary button-compact" onClick={() => void install()}>{zh ? "确认安装" : "Confirm installation"}</button>
        <button type="button" className="button button-secondary button-compact" onClick={() => setPhase("idle")}>{zh ? "取消" : "Cancel"}</button>
      </> : <button type="button" className="button button-secondary button-compact" disabled={phase === "running"} onClick={() => setPhase("confirm")}>
        {phase === "running" ? (zh ? "正在安装…" : "Installing…") : phase === "done" ? (zh ? "重新安装" : "Reinstall") : (zh ? "一键安装 CodeBuddy CLI" : "Install CodeBuddy CLI")}</button>}
      {phase === "done" && <p role="status">{zh ? "npm 安装完成，接下来请打开 CLI 登录。" : "npm installation completed. Open CLI sign-in next."}</p>}
    </div>}
    {error && <p className="routing-error" role="alert">{error}</p>}
  </details>;
}
