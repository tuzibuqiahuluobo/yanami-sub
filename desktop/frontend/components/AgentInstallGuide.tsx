"use client";

import { useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { LocalAgentStatus } from "@/lib/types";
import { Hint } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";

export const agentNames: Record<string, string> = {
  LOCAL_OPENCODE: "OpenCode CLI", LOCAL_AGY: "Antigravity CLI", LOCAL_CLAUDE: "Claude Code CLI", LOCAL_CODEX: "Codex CLI",
  LOCAL_DSH: "DeepSeek Harness CLI", LOCAL_CODEBUDDY: "CodeBuddy CLI", LOCAL_WORKBUDDY: "WorkBuddy CLI",
};

const guides: Record<string, { install: string; verify: string; zh: string; ja: string; en: string }> = {
  LOCAL_AGY: { install: "irm https://antigravity.google/cli/install.ps1 | iex", verify: "agy --version",
    zh: "在新 PowerShell 运行 agy，按提示用 Google 账号或 Google Cloud 项目登录。不用把 Gemini API Key 粘贴到本软件。", ja: "新しい PowerShell で agy を実行して、Google アカウントまたは Google Cloud プロジェクトでログインするようにプロンプトを表示します。Gemini API Key をソフトウェアに貼り付ける必要はありません。",
    en: "Run agy in a new PowerShell window and sign in with Google or a Google Cloud project. No Gemini API key goes into this app." },
  LOCAL_CLAUDE: { install: "irm https://claude.ai/install.ps1 | iex", verify: "claude --version",
    zh: "运行 claude，按提示登录 Claude 账号或 Anthropic Console；使用 API 计费时，也可在 Windows 用户环境变量配置 ANTHROPIC_API_KEY，然后重启应用。", ja: "Claude を実行して、Claude アカウントまたは Anthropic Console にログインするようプロンプトを表示し、API で課金するとき、または Windows ユーザーの環境変数で ANTHROPIC_API_KEY を設定して、アプリを再起動することもできます。",
    en: "Run claude and sign in with a Claude or Anthropic Console account. For API billing, you can set ANTHROPIC_API_KEY in your Windows user environment, then restart this app." },
  LOCAL_OPENCODE: { install: "npm install -g opencode-ai", verify: "opencode --version",
    zh: "需要 2.3.2+。仅文本，免登录。明确选择才会使用，免费额度可能变化。",
    en: "Requires 2.3.2+. Text only, no login. Opt-in only; free limits may change.",
    ja: "2.3.2 以上。テキスト専用、ログイン不要。明示選択時のみ使用。無料枠は変更される場合があります。" },
  LOCAL_CODEX: { install: "npm install -g @openai/codex", verify: "codex --version",
    zh: "需要 Node.js 和 npm。装好后点“登录 FineSub 专用 Codex”用 ChatGPT 授权；也可在对应的 Codex 配置中登录 API Key。", ja: "Node.js と npm が必要です。「FineSub 専用 Codex にサインイン」に ChatGPT 権限を付与するか、対応する Codex 構成で API Key にサインインします。",
    en: "Requires Node.js with npm. Use ‘Sign in to Codex for FineSub’ to authenticate with ChatGPT, or authenticate with an API key in that Codex profile." },
  LOCAL_DSH: { install: 'powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/peiyuwang54/deepseek-harness-cli/master/apps/cli/install/install.ps1 | iex"', verify: "dsh --version",
    zh: "在 DeepSeek 开放平台创建 API Key。运行 dsh，在首次启动的密钥输入框粘贴；以后可用 /credentials 管理。也可以设置 Windows 用户环境变量 DEEPSEEK_API_KEY，再重启应用。", ja: "DeepSeek Open Platform で API Key を作成します。dsh を実行して、最初に起動したキー入力ボックスに貼り付け、後で /credentials 管理を使用できます。また、Windows ユーザー環境変数 DEEPSEEK_API_KEY を設定して、アプリを再起動することもできます。",
    en: "Create a key on the DeepSeek API platform. Run dsh, enter it at the first masked prompt, and manage it later with /credentials. Alternatively, set DEEPSEEK_API_KEY in your Windows user environment and restart the app." },
  LOCAL_CODEBUDDY: { install: "npm install -g @tencent-ai/codebuddy-code", verify: "codebuddy --version",
    zh: "需要 Node.js 18.20 或更新版本。安装后点“打开 CLI 登录”，选择中国站、国际站或企业域，在浏览器授权。通常不需要另填 API Key。", ja: "Node.js バージョン 18.20 以降が必要です。[CLI ログインをオンにする] をインストールすると、中国のサイト、国際サイト、またはエンタープライズドメインがブラウザーで承認されます。通常は、API キーの追加は不要です。",
    en: "Requires Node.js 18.20+. Select ‘Open CLI sign-in’, choose the China, international, or enterprise site, and finish in your browser. A separate API key is not usually needed." },
};

export function AgentInstallGuide({ tier, onInstalled }: { tier: string; onInstalled: () => Promise<LocalAgentStatus[]> }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [phase, setPhase] = useState<"idle" | "confirm" | "running" | "done">("idle");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const guide = guides[tier];
  if (!guide) return null;
  const commandHint = tier === "LOCAL_DSH"
    ? language === "ja" ? `DeepSeek Harness CLI ではなく、DeepSeek Harnes をチェックしてください。CLI のダウンロードコマンドは、次のとおりです。${guide.install}` : zh ? `请检查是否为 DeepSeek Harness CLI，而不是 DeepSeek Harness。CLI 的下载命令为：${guide.install}`
      : `Install DeepSeek Harness CLI, not DeepSeek Harness: ${guide.install}`
    : guide.install;
  async function install() {
    setError(""); setPhase("running");
    try { await desktopApi.installAgentCli(tier, true); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase("idle"); return; }
    const statuses = await onInstalled().catch(() => []);
    setReady(statuses.some(status => status.provider_tier === tier && status.available));
    setPhase("done");
  }
  return <section className="agent-install-guide" aria-label={agentNames[tier]}>
    <div className="agent-install-actions">
      {phase === "confirm" ? <>
        <p role="status">{language === "ja" ? `現在の Windows ユーザー向けのダウンロードと実行 ${agentNames[tier]} のインストーラは、モデルにログインまたは呼び出しません。` : zh ? `将为当前 Windows 用户下载并运行 ${agentNames[tier]} 的安装程序，不会登录或调用模型。`
          : `Download and run the ${agentNames[tier]} installer for the current Windows user. No sign-in or model calls.`}</p>
        <button type="button" className="button button-primary button-compact" onClick={() => void install()}>{language === "ja" ? "インストールを確認" : zh ? "确认安装" : "Confirm installation"}</button>
        <button type="button" className="button button-secondary button-compact" onClick={() => setPhase("idle")}>{language === "ja" ? "キャンセル" : zh ? "取消" : "Cancel"}</button>
      </> : <button type="button" className="button button-secondary button-compact" disabled={phase === "running"} onClick={() => setPhase("confirm")}>
        {phase === "running" ? (language === "ja" ? "インストールしてテストしています..." : zh ? "正在安装并检测…" : "Installing and checking…") : language === "ja" ? `ワンクリックでインストール ${agentNames[tier]}` : zh ? `一键安装 ${agentNames[tier]}` : `Install ${agentNames[tier]}`}</button>}
      {phase === "done" && <p role="status">{ready
        ? (language === "ja" ? "CLI は、クイックステップでログインする準備ができています。" : zh ? "CLI 已就绪，按下方步骤登录。" : "CLI detected. Follow the sign-in steps below.")
        : (language === "ja" ? "インストーラーは終了しましたが、使用可能な CLI は見つかりませんでした。以下のインストールパスを確認してください。" : zh ? "安装程序已结束，但尚未检测到可用 CLI。请检查下方安装路径或重新检测。" : "The installer exited, but the CLI is not ready. Check its path below or run detection again.")}</p>}
    </div>
    <details className="details-disclosure" open={phase === "done" ? true : undefined}>
    <summary>{language === "ja" ? "インストールとログイン" : zh ? "安装与登录" : "Install and sign in"}</summary>
    <ol>
      <li><span>{language === "ja" ? "PowerShell におけるインストール" : zh ? "在 PowerShell 安装" : "Install in PowerShell"} </span>
        <Hint label={language === "ja" ? "インストールコマンド" : zh ? "安装命令" : "Installation command"} hint={commandHint} />
        <div className="agent-install-command"><code>{guide.install}</code>
          <button type="button" className="button button-secondary button-compact" onClick={async () => {
            try { await navigator.clipboard.writeText(guide.install); setCopied(true); }
            catch { setError(language === "ja" ? "クリップボードにアクセスできません。手動でコピーするコマンドを選択します。" : zh ? "无法访问剪贴板，请选中命令手动复制。" : "Clipboard unavailable; select and copy the command manually."); }
          }}>{copied ? (language === "ja" ? "コピーしました" : zh ? "已复制" : "Copied") : (language === "ja" ? "コマンドをコピー" : zh ? "复制命令" : "Copy command")}</button></div></li>
      <li>{language === "ja" ? "新しいターミナルを開き、バージョンを確認します:" : zh ? "打开新终端，确认版本：" : "Verify in a new terminal: "}<code>{guide.verify}</code></li>
      <li>{guide[language]}</li>
      <li>{language === "ja" ? "ソフトウェアに戻って「検出を開始」をクリックしてください。 CLI が見つからない場合は、以下のインストール パスを手動で選択します。" : zh ? "回到本软件点击“开始检测”。若找不到 CLI，在下方手动选择安装路径。" : "Return to the app and run detection. If it cannot find the CLI, select its installation path below."}</li>
    </ol>
    </details>
    {error && <p className="routing-error" role="alert">{error}</p>}
  </section>;
}
