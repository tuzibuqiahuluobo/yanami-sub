import type { Language } from "./translations";


export interface UpdateHistoryEntry {
  version: string;
  title: Record<Language, string>;
  notes: Record<Language, readonly string[]>;
}

/** Keep the publisher's original notes accessible even when a local summary exists. */
export function localizedNotes(version: string | undefined, language: Language) {
  if (language === "zh") return "";
  if (version === "0.9.9-preview") return language === "ja"
    ? "ブラウザープレビュー用の更新内容の例です。"
    : "Sample release notes for the browser preview.";
  const entry = UPDATE_HISTORY.find(item => item.version === version?.replace(/^v/, ""));
  return entry?.notes[language].map(note => `- ${note}`).join("\n") ?? "";
}


/**
 * Concise, bundled history for the update announcement.
 *
 * The available release's complete notes come from the signed update
 * manifest. Older notes stay in the application so opening history never
 * adds another GitHub request to an already network-sensitive workflow.
 */
export const UPDATE_HISTORY: readonly UpdateHistoryEntry[] = [
  {
    version: "0.3.7.post1",
    title: { zh: "任务阶段与更新提示", en: "Task stage layout", ja: "処理工程のレイアウト" },
    notes: {
      zh: ["阶段图标、名称和状态保持在同一行。空间不足时整组换行，窗口变宽后自动回到上一行。", "检查更新与下载就绪分别弹窗提示。可在设置和更新公告中查看历史版本，右下角进度提示不变。"],
      en: ["Each stage icon, name and status stays together. Stages wrap as a group and move back when space allows.", "A compact update prompt links to release notes, history and GitHub downloads. Settings also includes offline history. A separate prompt appears when the update is ready."],
      ja: ["工程のアイコン・名前・状態をまとめて表示します。幅が足りない場合は組ごとに折り返し、広げると元の行に戻ります。", "更新の小さなダイアログから更新情報、履歴、GitHub ダウンロードを確認できます。設定から履歴を表示でき、ダウンロード完了時は別のダイアログで通知します。"]
    }
  },
  {
    version: "0.3.7",
    title: { zh: "任务进度与批次续跑", en: "Task progress and batch resume", ja: "進捗表示と一括処理の再開" },
    notes: {
      zh: ["请在工具页更新字幕下载组件。支持 YouTube 登录验证提示及失败项重试。", "继续批次时跳过已保存且非空的目标文件，更新退出前检查运行中的任务。", "单次和批处理均显示阶段进度、最近模型响应与可搜索日志。修复链接画质提示重复堆叠。", "界面采用 HarmonyOS Sans，改善键盘操作、动效和日志滚动。"],
      en: ["Update the caption component in Tools for YouTube sign-in guidance and retries.", "Resume skips existing non-empty outputs. Updates check for running tasks before exit.", "Single and batch tasks show stage progress, recent model responses and searchable logs. Link errors no longer stack.", "Updated the interface with HarmonyOS Sans and improved keyboard navigation, animations and log scrolling."],
      ja: ["ツールで字幕ダウンロードを更新してください。YouTube のログイン確認の案内と再試行に対応しました。", "一括処理の再開時に保存済みの空でない出力をスキップします。更新で終了する前に実行中のタスクを確認します。", "単一・一括処理で工程の進捗、直近のモデル応答とログ検索に対応しました。画質取得エラーの重複を修正しました。", "HarmonyOS Sans を採用し、キーボード操作、アニメーション、ログのスクロールを改善しました。"]
    }
  },
  {
    version:"0.3.7-rc.1.post3",
    title:{zh:"批次续跑与更新保护",en:"Batch resume and update safeguards",ja:"一括処理の再開と更新時の確認"},
    notes:{
      zh:["继续批次时核对已保存成品，避免对已完成视频重复调用模型。","更新重启前检查任务；修复重试进度、模型状态、日志滚动和控件交互。"],
      en:["Resume skips items with valid saved outputs, avoiding repeat model calls.","Updates check for active tasks before exit. Fixed stale progress, model status, log scrolling and controls."],
      ja:["一括処理の再開時に保存済みの成果物を確認し、モデルの再呼び出しを防ぎます。","更新時の終了前に実行中のタスクを確認します。進捗、モデル状態、ログのスクロールと操作性を改善しました。"]
    }
  },
  {
    version:"0.3.7-rc.1.post2",
    title:{zh:"链接重试与任务进度",en:"Link retries and task progress",ja:"リンクの再試行と進捗"},
    notes:{
      zh:["修复链接读取画质时重复堆叠提示。","单次与批处理显示阶段进度、最近模型响应与可搜索日志。"],
      en:["Fixed duplicate video quality messages.","Single and batch tasks show stage progress, recent model responses and searchable logs."],
      ja:["画質の取得時にメッセージが重複する問題を修正しました。","単一・一括処理で工程の進捗、直近のモデル応答、ログ検索に対応しました。"]
    }
  },
  {
    version: "0.3.7-rc.1.post1",
    title: {zh:"HarmonyOS Sans 界面字体", en:"HarmonyOS Sans interface", ja:"HarmonyOS Sans フォント"},
    notes: {
      zh: ["启动窗与各页面默认使用 HarmonyOS Sans。按标题、按钮、正文区分字重，保留自选字体。"],
      en: ["HarmonyOS Sans is now the default across startup and the app, with distinct weights and preserved font preferences."],
      ja: ["起動画面と各ページに HarmonyOS Sans を採用。見出しや本文の太さを調整し、指定済みのフォントは維持します。"],
    },
  },
  {
    version: "0.3.6.post3",
    title: {zh:"翻译续跑与 MCP", en:"Resume translations and MCP", ja:"翻訳の再開と MCP"},
    notes: {
      zh: ["翻译中断保留原始字幕时，可在历史记录中重试翻译。", "新增本机 MCP 服务，可从外部 Agent 启动和管理字幕任务。"],
      en: ["Resume interrupted translations from History when raw subtitles were saved.", "Start and manage subtitle tasks via local MCP."],
      ja: ["原文字幕が残った場合、履歴から翻訳を再試行できます。", "ローカル MCP で字幕タスクの開始と管理ができます。"],
    },
  },
  {
    version: "0.3.6.post2",
    title: {zh:"工具页与资源更新修复", en:"Tools and resource updates", ja:"ツール画面とリソース更新の修正"},
    notes: {
      zh: ["从工具列表上方打开所选工具。下载完成后，下方按钮显示「已下载」并禁用。", "修复更新 yt-dlp 等组件时因 FFmpeg 下载地址未解析而中断的问题。"],
      en: ["Open the selected tool above the list. The download button is disabled once downloaded.", "Fixed yt-dlp and other component updates failing on a dynamic FFmpeg download address."],
      ja: ["一覧の上から選択中のツールを開けます。取得後は下のボタンが「ダウンロード済み」になり無効になります。", "FFmpeg の動的な配布 URL により yt-dlp などの更新が失敗する問題を修正しました。"],
    },
  },
  {
    version: "0.3.6.post1",
    title: {zh:"升级兼容性修复", en:"Upgrade compatibility", ja:"更新時の互換性を修正"},
    notes: {
      zh: ["修复已安装 yt-dlp 时升级后无法启动的问题，以及附加包安装与修复。", "已有模型和校验通过的工具可复用。旧版 Python 依赖有变化时，请在资源页更新环境。"],
      en: ["Fixed startup with an existing yt-dlp installation and repaired add-on installation.", "Keep cached models and verified tools. Update Python in Resources if dependencies changed."],
      ja: ["yt-dlp 導入済み環境の起動と追加パッケージのインストール・修復を修正しました。", "モデルと検証済みツールは再利用できます。依存関係が変わった場合はリソースから Python 環境を更新してください。"],
    },
  },
  {
    version: "0.3.7-rc.1",
    title: {zh:"升级启动修复",en:"Startup fix after upgrades",ja:"更新後の起動不具合を修正"},
    notes: {
      zh: ["修复已有 yt-dlp 时升级后无法启动的问题。无需删除已有工具。", "修复首次安装资源时的路径错误。"],
      en: ["Fixed startup with an existing yt-dlp installation. Keep your installed tools.", "Fixed destination paths for first-time resource installs."],
      ja: ["yt-dlp が導入済みの場合に更新後に起動できない問題を修正。ツールの削除は不要です。", "リソースの初回インストール先を修正しました。"],
    },
  },
  {
    version:"0.3.6",
    title:{zh:"FineSub 0.10.0 与按需工具",en:"FineSub 0.10.0 and optional tools",ja:"FineSub 0.10.0 と選択式ツール"},
    notes:{zh:["请在资源页更新 Python 环境。无可用 GPU 时需手动选择 CPU。","先下载工具相关资源，再单独安装字幕下载、FlowOCR 或视频压制。"],en:["Update the Python runtime under Resources. Select CPU explicitly without a supported GPU.","Get the catalog in Resources, then install captions, FlowOCR or encoding in Tools."],ja:["リソースから Python 環境を更新。GPU がない場合は CPU を選択してください。","一覧を取得後、字幕、FlowOCR、動画圧縮を個別に導入できます。"]},
  },
  {
    version: "0.3.6-rc.1.post11",
    title: {zh:"轻量安装与 PR 字幕样式",en:"Smaller install and Premiere styles",ja:"軽量化と Premiere 字幕スタイル"},
    notes: {zh:["新增免 AE 的三套字幕样式、最短句预览与分段续渲。biliup 按需安装。"],en:["Three no-AE subtitle styles, shortest cue preview and resumable rendering. Install biliup on demand."],ja:["AE 不要の3種の字幕、最短字幕プレビューと分割再開。biliup は任意導入。"]},
  },
  {
    version: "0.3.6-rc.1.post10",
    title: {zh:"PR 联动修复",en:"Premiere handoff fixes",ja:"Premiere 連携の修正"},
    notes: {zh:["读取自定义面板目录，校正模板字幕时长并回读文字。请使用 AE 可编辑文字模板。"],en:["Detect custom bridge paths, verify text and correct template duration. Use editable AE templates."],ja:["パネルの指定先を検出し、文字確認と長さ補正を追加。編集可能な AE テンプレートを使用してください。"]},
  },
  {
    version: "0.3.6-rc.1.post9",
    title: {zh:"Premiere 字幕助手",en:"Premiere captions",ja:"Premiere 字幕アシスト"},
    notes: {zh:["工具页可导出可编辑 SRT、分组字幕或透明 MOV，支持分段 XML 和实验性本地 PR 联动。"],en:["Export editable SRT, grouped subtitles, transparent MOV and sparse XML. Optional local Premiere bridge."],ja:["編集用 SRT、話者別字幕、透過 MOV、分割 XML と実験的な Premiere 連携を追加しました。"]},
  },
  {
    version: "0.3.6-rc.1.post8",
    title: {zh:"分轨配色与字幕复核",en:"Track colours and subtitle review",ja:"話者の配色と字幕の確認"},
    notes: {
      zh:["单次和批处理增加 Astra 音视频入口、复核时间码；分轨 ASS 同步描边配色。","导入批次先确认备用转写与容错。支持知识库风格迁移和 Decision 2 配置转换。"],
      en:["Astra audio/video shortcuts, review timecodes and consistent ASS outlines in single and batch jobs.","Confirm imported fallback and partial results. Migrate styles and legacy Decision settings."],
      ja:["単体・一括に Astra 音声・動画、確認用時刻、話者別 ASS の配色を追加。","再試行設定を確認して読み込み。スタイルと Decision 2 設定の移行に対応。"]
    }
  },
  {
    version: "0.3.6-rc.1.post7",
    title: { zh:"彩色字幕与片段重试", en:"Colour subtitles and segment retries", ja:"色付き字幕と区間の再試行" },
    notes: {
      zh:["FineSub 0.9.0：单次和批处理均可导出 ASS、合并小轨、调整语气词。","可指定错语种片段备用转写。容错任务需人工复核，不自动上传。","支持 OpenCode 和 Codex Astra。复用现有 0.8.0 环境，旧任务保留原有输出习惯。"],
      en:["FineSub 0.9.0: export ASS, group minor tracks and adjust filler words in single and batch jobs.","Retry wrong-language clips with another provider. Tolerant runs require review and skip auto-upload.","OpenCode and Codex Astra support. Reuse the 0.8.0 environment and preserve legacy output choices."],
      ja:["FineSub 0.9.0：単体・一括で ASS 出力、短いトラックの統合、相づち調整に対応。","言語誤認部分を別サービスで再試行。エラー許容時は要確認、自動アップロード停止。","OpenCode と Codex Astra に対応。0.8.0 の環境を再利用し、旧タスクの出力設定を維持。"]
    }
  },
  {
    version: "0.3.6-rc.1.post6",
    title: {zh:"上传管理中心",en:"Upload manager",ja:"アップロード管理"},
    notes: {
      zh:["查看队列、速度和预计剩余时间，暂停、取消、续传或重试合并。","单次与批量支持保留视频的链接、逐条设置投稿资料。已上传可改资料，最终仍需逐条确认。","应用运行时跟踪审核。提交结果不明时可核对并关联 BV 号。"],
      en:["Manage transfers, speed and ETA. Pause, cancel, resume or retry finalization.","Configure each video, including retained link downloads, and edit metadata after upload. Each submission needs your approval.","Track reviews while the app runs. Verify and link a BV ID after an uncertain submission."],
      ja:["転送速度・残り時間の表示、一時停止、中止、再開、結合の再試行に対応。","保存されたリンク動画も個別設定可能。送信後も情報を編集でき、投稿は個別の確認が必要です。","アプリ起動中に審査を追跡。投稿結果が不明な場合は BV 番号で確認できます。"]
    }
  },
  {
    version: "0.3.6-rc.1.post5",
    title: {zh:"后台续传与批处理修复", en:"Background transfers and batch fixes", ja:"バックグラウンド送信と一括処理の修正"},
    notes: {
      zh:["修复批量任务 group 和 priority 校验失败。","已启动的上传可在后台继续，支持暂停和按已确认分片续传。会话过期需重传。每条投稿仍需本人确认。"],
      en:["Fixed group and priority validation in batches.","Pause and resume background transfers from confirmed parts. Expired sessions restart. Confirm each submission yourself."],
      ja:["一括処理の group と priority の検証エラーを修正。","バックグラウンド送信の一時停止と確認済み部分からの再開に対応。期限切れの場合は再送。投稿には個別の確認が必要です。"]
    }
  },
  {
    version: "0.3.6-rc.1.post4",
    title: { zh: "翻译后上传与查稿", en: "Upload after translation", ja: "翻訳後のアップロード" },
    notes: {
      zh: ["本地视频可逐次选择翻译后压制并上传，最终投稿仍需逐条确认。", "恢复成片和已上传记录，查询审核结果。单个未传完文件可能重新上传。新增双轨字幕、音量及可选 Gemini 简介草稿。"],
      en: ["Opt in per run to encode and upload local videos. Confirm each submission separately.", "Restore packages, reuse completed uploads and check review status. Partial files may restart. Dual subtitles, volume and optional Gemini descriptions."],
      ja: ["ローカル動画を翻訳後に圧縮・アップロードできます。投稿は1件ずつ確認します。", "履歴の復元・審査状況の確認に対応。中断ファイルは再送する場合があります。二言語字幕、音量、Gemini 説明文を追加。"],
    },
  },
  {
    version: "0.3.6-rc.1.post3",
    title: { zh: "biliup 投稿助手", en: "biliup assistant", ja: "biliup 投稿支援" },
    notes: {
      zh: ["改用 biliup 扫码登录，显示账号和刷新状态。旧版浏览器登录不迁移。", "单次和批量均需逐条核对、上传和确认投稿。请安装完整更新。"],
      en: ["Scan to sign in with biliup and refresh account status. Browser sessions are not imported.", "Review, upload and confirm each video separately. Install the full update."],
      ja: ["biliup の QR ログインと状態更新に対応。ブラウザーのログインは移行しません。", "一括処理でも動画ごとに確認・アップロード・投稿します。完全版に更新してください。"],
    },
  },
  {
    version: "0.3.6-rc.1.post2",
    title: { zh: "0.3.6 RC1.2 · 投稿登录检查", en: "0.3.6 RC1.2 · Sign-in checks", ja: "0.3.6 RC1.2 · ログイン確認" },
    notes: {
      zh: ["投稿助手显示专用 Edge 登录状态，支持手动刷新、切回检查和上传前复查。","兼容延迟加载和嵌入式上传框，上传按钮旁显示失败原因。最终投稿仍由本人确认。"],
      en: ["Refresh dedicated Edge sign-in status manually, on focus or before upload.","Detect delayed and embedded video pickers and show errors beside Upload. Submit manually."],
      ja: ["専用 Edge のログイン状態を手動、復帰時、送信前に確認できます。","遅延表示や埋め込みの動画選択欄に対応し、送信ボタンの横にエラーを表示します。最終投稿は手動です。"],
    },
  },
  {
    version: "0.3.6-rc.1.post1",
    title: { zh: "0.3.6 RC1.1 · Edge 辅助投稿", en: "0.3.6 RC1.1 · Assisted uploads", ja: "0.3.6 RC1.1 · Edge 投稿支援" },
    notes: {
      zh: ["单次和批处理可压制并打包，逐条核对版权，在 B 站投稿助手中选择临时或专用登录。","明确点击上传后交给 Edge，尝试填入标题、简介和来源。请自行检查网页并最终投稿。"],
      en: ["Encode and package single or batch results. Review rights per item and choose temporary or dedicated Edge sign-in.","Explicit uploads can prefill title, description and source. Review the site and submit yourself."],
      ja: ["単体・一括で圧縮して保存し、権利を個別に確認。Edge の一時ログインまたは専用ログインを選べます。","送信操作後、タイトル・説明・出典の入力を試みます。最終投稿はご自身で行ってください。"],
    },
  },
  {
    version: "0.3.6-rc.1",
    title: { zh: "0.3.6 RC1 · 视频压制与投稿助手", en: "0.3.6 RC1 · Video encoding and export", ja: "0.3.6 RC1 · 動画圧縮と投稿支援" },
    notes: {
      zh: ["从工具、任务结果、历史记录或批处理打开视频压制。可试压 8 秒、烧录字幕并批量导出。","B 站投稿助手在本地整理视频、字幕、封面与文案。请在创作中心自行登录上传。"],
      en: ["Encode videos from Tools, results, history or batches. Try an eight-second sample, burn subtitles and export in batches.","Prepare Bilibili files locally. Sign in and upload manually in Creator Center."],
      ja: ["ツール、処理結果、履歴、一括処理から動画を圧縮。8 秒の試し出力、字幕の焼き込み、一括保存に対応。","投稿用ファイルはローカルに保存されます。Bilibili にログインして手動で投稿してください。"],
    },
  },
  {
    version: "0.3.5",
    title: { zh: "0.3.5 · 频道订阅、旁轨对齐与多语言", en: "0.3.5 · Subscriptions, alignment and languages", ja: "0.3.5 · チャンネル登録・字幕同期・多言語対応" },
    notes: {
      zh: ["从 0.3.4 升级后，请在资源页重建 Python 环境。CUDA 13 需 NVIDIA 580+ 驱动。", "新增频道字幕订阅、旧视频字幕检查和批量下载。单次与批处理均可按画面对齐旁轨，开始前检查磁盘空间。", "界面支持简体中文、英语、日语，知识库词条保持原文。"],
      en: ["Upgrading from 0.3.4? Rebuild Python in Resources. CUDA 13 requires NVIDIA driver 580 or later.", "Subscribe to channel captions, check older videos and download in batches. Align side tracks visually and check disk space for single and batch tasks.", "Switch between Simplified Chinese, English and Japanese without changing knowledge entries."],
      ja: ["0.3.4 からの更新後はリソースで Python 環境を再構築してください。CUDA 13 には NVIDIA ドライバー 580 以降が必要です。", "登録チャンネルの過去の動画も字幕の確認・一括取得ができます。単体・一括処理で映像による字幕同期と空き容量の確認に対応しました。", "表示言語は簡体字中国語・英語・日本語から選べます。ナレッジベースの項目は原文のままです。"],
    },
  },
  {
    version: "0.3.5-rc.1.post7",
    title: { zh: "0.3.5 RC1.7 · 界面语言", en: "0.3.5 RC1.7 · Interface languages", ja: "0.3.5 RC1.7 · 表示言語" },
    notes: {
      zh: ["在设置中切换简体中文、English、日本語，知识库词条保持原文。", "提高更新公告对比度，设置使用齿轮图标，待办事项改用红点。"],
      en: ["Switch between Simplified Chinese, English and Japanese in Settings. Knowledge entries stay in their original language.", "Improved update contrast, added a Settings gear and marked pending actions with red dots."],
      ja: ["設定で簡体字中国語・英語・日本語を切り替えられます。ナレッジベースの項目は原文のままです。", "更新のお知らせを読みやすくし、設定には歯車、未対応の項目には赤い点を表示します。"],
    },
  },
  {
    version: "0.3.5-rc.1.post6",
    title: { zh: "0.3.5 RC1.6 · 悬浮启动窗口", ja: "0.3.5 RC1.6 · フローティング起動画面", en: "0.3.5 RC1.6 · Floating startup" },
    notes: {
      zh: ["Planet 启动窗口改为无边框圆角，支持拖动，悬停显示关闭按钮。", "主界面就绪后淡入图标和名称。按 Esc 可取消启动。"], ja: ["Planet 起動画面を枠なしの角丸デザインに変更しました。ドラッグで移動でき、マウスを重ねると閉じるボタンが表示されます。", "メイン画面の準備が整うと、アイコンとアプリ名が表示されます。Esc キーを押すと、起動がキャンセルされます。"],
      en: ["Drag the borderless Planet panel or hover to reveal Close.", "The logo fades in when ready. Press Esc to cancel."],
    },
  },
  {
    version: "0.3.5-rc.1.post5",
    title: { zh: "0.3.5 RC1.5 · 画面自动对齐与 Planet 启动页", ja: "0.3.5 RC1.5 · 画面自動アライメントとプラネット起動ページ", en: "0.3.5 RC1.5 · Visual sync and Planet startup" },
    notes: {
      zh: ["单次与批处理可用原视频对齐旁轨，支持框选画中画、预览跳转与回放。", "启动时显示行星进度与应用图标。"], ja: ["一括処理は、元のビデオでサイドトラックを揃えるだけで、フレーム選択、ジャンプ、再生のプレビューをサポートしています。", "起動時に、惑星の進捗と適用アイコンが表示されます。"],
      en: ["Align side tracks visually, crop inset videos and review replay sections.", "Planet startup progress and app reveal."],
    },
  },
  {
    version: "0.3.5-rc.1.post4",
    title: { zh: "0.3.5 RC1.4 · 旁轨入口与频道订阅修复", ja: "0.3.5 RC1.4 · サイドトラック入力とチャンネル登録の修正", en: "0.3.5 RC1.4 · Side tracks and subscriptions" },
    notes: {
      zh: ["纠错翻译 → 补充信息下方展开导入旁轨，批处理按视频关联。", "修复工具页订阅与频道列表缺少桌面接口的问题。"], ja: ["翻訳の誤り訂正 → 補足情報の下にサイドトラックをインポートし、動画で関連付けをバッチ処理します。", "ツールページの購読とチャンネルリストにデスクトップインターフェースがない問題を修正します。"],
      en: ["Expand side tracks below extra information. Choose a video in batch mode.", "Restored desktop access to subscriptions and channel videos."],
    },
  },
  {
    version: "0.3.5-rc.1.post3",
    title: { zh: "0.3.5 RC1.3 · 旁轨导入与空间预检", ja: "0.3.5 RC1.3 - モノレールのインポートとスペースの事前チェック", en: "0.3.5 RC1.3 · Side tracks & disk checks" },
    notes: {
      zh: ["直接导入背景字幕和弹幕，分别调整语言与时间偏移。", "安装与任务前检查磁盘空间，预估翻译请求量，提示驱动兼容性。知识库新增统计卡。"], ja: ["背景字幕と弾幕を直接インポートし、言語と時間のずれを調整します。", "タスクの前にディスク領域の確認、翻訳要求の見積もり、互換性のヒントが表示されます。ナレッジベースに統計カードが追加されます。"],
      en: ["Import subtitles and chat with separate offsets.", "Disk checks, driver notices, translation estimates and knowledge metrics."],
    },
  },
  {
    version: "0.3.5-rc.1.post2",
    title: { zh: "0.3.5 RC1.2 · FineSub 0.8.0", ja: "0.3.5 RC1.2 · FineSub 0.8.0", en: "0.3.5 RC1.2 · FineSub 0.8.0" },
    notes: {
      zh: ["升级后重建 Python 环境。CUDA 13 需要 NVIDIA 驱动 580+，否则使用 CPU。", "新增 Qwen、Gemini Transcribe 1、补歌、高质量翻译旁轨与知识库只读报告。旧 Gemini 任务请新建重跑。"], ja: ["アップグレード後に Python 環境を再構築します。CUDA 13 には、CPU を使用せずに NVIDIA 580+ を駆動する必要があります。", "新しい Qwen、Gemini Transcribe 1、補歌、高品質の翻訳のトラックとナレッジベースの読み取り専用レポートが追加されました。古い Gemini タスクは新しい再実行を作成します。"],
      en: ["Rebuild Python after upgrading. CUDA 13 requires NVIDIA driver 580+.", "Qwen, Gemini Transcribe 1, song recovery, Quality side tracks and knowledge reports. Restart legacy Gemini jobs as new tasks."],
    },
  },
  {
    version: "0.3.5-rc.1.post1",
    title: { zh: "0.3.5 RC1.1 · 订阅与字幕更新", ja: "0.3.5 RC1.1 · サブスクリプションと字幕の更新", en: "0.3.5 RC1.1 · Caption subscriptions" },
    notes: {
      zh: ["追踪连续发片，按时间复查补字幕，记录失败并重试。", "新增我的订阅、特别关注、更新记录和批量多语言下载。"], ja: ["連続した発作を追跡し、字幕を時間通りに再チェックし、失敗を記録して再試行します。", "サブスクリプション、特別な注意、更新履歴、および一括多言語ダウンロードを追加します。"],
      en: ["Catch consecutive uploads, revisit older videos and retry failures.", "Manage subscriptions, watched videos, updates and multilingual download queues."],
    },
  },
  {
    version: "0.3.5-rc.1",
    title: { zh: "0.3.5 RC1 · 按频道下载字幕", ja: "0.3.5 RC1 · チャンネル別字幕のダウンロード", en: "0.3.5 RC1 · Channel captions" },
    notes: {
      zh: ["工具支持按 YouTube 账号选片，内置原神、星铁和绝区零日服频道。", "自动字幕默认隐藏。可订阅频道、检查新字幕，按语言选择自动保存目录。"], ja: ["ツールは、神、星、絶区のゼロデイチャンネルを内蔵した YouTube アカウントで映画を視聴できます。", "自動字幕は既定で非表示になります。チャンネルを購読したり、新しい字幕をチェックしたり、言語を選択したりして、ディレクトリを自動的に保存できます。"],
      en: ["Browse YouTube channels and three Japanese HoYoverse presets.", "Automatic captions are hidden by default. Subscribe for updates and optionally save matching SRT files."],
    },
  },
  {
    version: "0.3.4",
    title: { zh: "0.3.4 · 画面字幕提取与知识库界面", ja: "0.3.4 · 字幕抽出とナレッジベースインターフェース", en: "0.3.4 · On-screen subtitles and Knowledge UI" },
    notes: {
      zh: ["FlowOCR 正式加入工具页，可复用本机环境和模型；本地 Agent 支持一键安装。", "修复知识库搜索框重复描边，恢复条目和修订回退分开显示。"], ja: ["FlowOCR はツールページに公式に追加され、ネイティブ環境とモデルを再利用できます。", "ナレッジベース検索ボックスの繰り返し描画エッジを修正し、項目を復元し、変更内容を別々に表示します。"],
      en: ["FlowOCR ships in Tools and reuses installed runtimes and cached models. Local Agent CLIs support confirmed one-click installation.", "Knowledge search has a single focus outline. Entry restoration is separate from revision rollback."],
    },
  },
  {
    version: "0.3.4-rc.1.post6",
    title: { zh: "0.3.4 RC1.6 · 修复 FlowOCR 模型下载", ja: "0.3.4 RC1.6 · FlowOCR モデルのダウンロードの修復", en: "0.3.4 RC1.6 · Fix FlowOCR model downloads" },
    notes: {
      zh: ["默认 OCR 模型缺失或损坏时，优先用 FlowOCR 官方模型包补齐，避免 Hugging Face 连接超时中断任务。", "统一 Windows 任务栏和托盘图标，移除标题栏的白边。"], ja: ["デフォルトで OCR モデルが欠落または破損している場合は、公式の FlowOCR モデルでパッチを付け、Hugging Face 接続のタイムアウトによるタスクの中断を回避します。", "Windows タスクバーとトレイアイコンを統合して、タイトルバーの白枠を削除します。"],
      en: ["If default OCR models are missing or damaged, use the official release bundle first instead of blocking on Hugging Face.", "Use the same icon for the Windows taskbar and tray, and remove the title-bar border."],
    },
  },
  {
    version: "0.3.4-rc.1.post5",
    title: { zh: "0.3.4 RC1.5 · 安装前自动查找 FlowOCR", ja: "0.3.4 RC1.5 · インストール前に FlowOCR を自動的に検索", en: "0.3.4 RC1.5 · Find FlowOCR before installing" },
    notes: {
      zh: ["点击安装 CPU 或 NVIDIA 环境时，先查找并复用兼容的本机环境。只有没找到时才提示确认安装。"], ja: ["CPU または NVIDIA 環境をインストールするには、まず互換性のあるネイティブ環境を探し、再利用します。インストールを確認するプロンプトが表示されない場合のみ。"],
      en: ["Installing the CPU or NVIDIA runtime first searches for a compatible local environment. Confirm an install only if none is found."],
    },
  },
  {
    version: "0.3.4-rc.1.post4",
    title: { zh: "0.3.4 RC1.4 · 复用 FlowOCR 环境", ja: "0.3.4 RC1.4 · FlowOCR 環境の再利用", en: "0.3.4 RC1.4 · Reuse FlowOCR runtimes" },
    notes: {
      zh: ["CPU 和 NVIDIA 环境独立校验，兼容的已装环境直接使用，也可手动选择提前准备的环境目录。", "先离线使用资源缓存与预下载的安装包，只有缺少依赖才联网。"], ja: ["CPU と NVIDIA 環境は独立して検証されており、互換性のあるインストール環境は直接使用でき、事前準備済み環境カタログを手動で選択することもできます。", "リソースキャッシュと事前にダウンロードしたパッケージをオフラインで使用し、依存関係がない場合にのみ接続します。"],
      en: ["Validate CPU and NVIDIA runtimes separately. Reuse a compatible installed runtime or choose a preinstalled folder.", "Use the resource cache and predownloaded wheels offline before fetching missing dependencies."],
    },
  },
  {
    version: "0.3.4-rc.1.post3",
    title: { zh: "0.3.4 RC1.3 · CLI 一键安装与紧凑控件", ja: "0.3.4 RC1.3 · CLI コンパクト コントロールとのワンクリックインストール", en: "0.3.4 RC1.3 · CLI installers and compact controls" },
    notes: {
      zh: ["5 个本地 Agent 可确认后一键安装，保留手动命令和登录步骤。", "缩小滑条、勾选框与按钮；移除登录修复、Agent 协作和额度记录面板。"], ja: ["5 つのオンプレミス エージェントは、ワンクリックでインストールが確定し、手動コマンドとログイン 手順を保持します。", "スライダー、チェックボックス、ボタンを小さくします。ログインの修正、エージェントのコラボレーション、キャリブレーション パネルを削除します。"],
      en: ["All five local Agent CLIs support confirmed installation, with manual commands and sign-in guides.", "More compact sliders, checkboxes and buttons. Removed sign-in repair, Agent cooperation and quota history panels."],
    },
  },
  {
    version: "0.3.4-rc.1.post2",
    title: { zh: "0.3.4 RC1.2 · 操作控件与提示修复", ja: "0.3.4 RC1.2 - 操作コントロールとヒントの修正", en: "0.3.4 RC1.2 · Actions and tooltip fix" },
    notes: {
      zh: ["修复点击更新偏好后，上一张卡片盖住帮助提示的问题；常用按钮与提示缩小约 5%。", "接入 Sakuga 主／次按钮、提示音开关、字幕格式单选和成功提示。只有实际保存成功才显示成功勾。"], ja: ["アップデートをクリックした後、前のカードがヘルププロンプトを上書きする問題を修正し、通常のボタンとプロンプトが約 5% 縮小します。", "Sakuga マスター/バックボタン、プロンプトスイッチ、字幕形式オプション、および成功ヒントにアクセスできます。成功チェックボックスは、実際の保存時のみ表示されます。"],
      en: ["Tooltips no longer sit behind a previously focused settings card. Common buttons and help hints are about 5% smaller.", "Adds Sakuga buttons, sound switches, caption format radios, and success toasts. A save check only appears after real success."],
    },
  },
  {
    version: "0.3.4-rc.1.post1",
    title: { zh: "0.3.4 RC1.1 · Sakuga 表单与动画开关", ja: "0.3.4 RC1.1 · Sakuga フォームとアニメーションスイッチ", en: "0.3.4 RC1.1 · Sakuga form controls" },
    notes: {
      zh: ["帮助图标简化为单个问号，关闭动画后立即显示说明。", "常用文本框、滑条和复选框换用 Sakuga 原版组件；保留系统减少动态效果设置。"], ja: ["ヘルプアイコンは単一の疑問符に簡略化され、アニメーションが終了するとすぐに説明が表示されます。", "Sakuga のオリジナルのコンポーネントにテキストボックス、スライダー、チェックボックスを頻繁に切り替え、動的効果設定をシステムに保存します。"],
      en: ["Tooltips use a single question mark and open instantly with animations off.", "Sakuga text inputs, sliders, and checkboxes respect the app and system motion preferences."],
    },
  },
  {
    version: "0.3.4-rc.1",
    title: { zh: "0.3.4 RC1.0 · FlowOCR 与工具提示", ja: "0.3.4 RC1.0 · FlowOCR とツールチップ", en: "0.3.4 RC1.0 · FlowOCR and tooltips" },
    notes: {
      zh: ["FlowOCR 1.0.1 独立运行，支持将本地视频画面里的文字导出为带时间轴的字幕。", "本地 CLI 的安装和登录指引可按工具查看，CodeBuddy CLI 可确认后一键安装。", "更换透明图标并接入 Sakuga 工具提示。"], ja: ["FlowOCR 1.0.1 は独立して動作し、ローカルのビデオ画面でテキストを時間軸付き字幕に書き出すことができます。", "オンプレミスの CLI のインストールおよびログイン ガイドは、ツールによって確認でき、CodeBuddy CLI は、インストール後にワンクリックで確認できます。", "透明なアイコンを切り替えて、Sakuga ツールチップに接続します。"],
      en: ["FlowOCR 1.0.1 runs separately to extract timed on-screen subtitles from local videos.", "Each local CLI has an install and sign-in guide, with opt-in installation for CodeBuddy CLI.", "New transparent app icon and Sakuga tooltips."],
    },
  },
  {
    version: "0.3.3",
    title: { zh: "0.3.3 · 修复 FFmpeg 下载与批处理改进", ja: "0.3.3 · FFmpeg のダウンロードとバッチの改善の修正", en: "0.3.3 · FFmpeg download fix and batch improvements" },
    notes: {
      zh: ["核心升级到 FineSub 0.7.3，内置 FFmpeg 下载改为 9.1，修复安装时的 404。", "支持云端转写配合本地 MOSS 说话人分离；批处理状态更准确，已翻译的批次项目可用于知识库学习。", "减少空闲轮询和批处理中不必要的写盘；移除实验性节目对齐与角色分组，保留普通说话人分轨。"], ja: ["カーネルを FineSub 0.7.3 にアップグレードし、組み込みの FFmpeg ダウンロードを 9.1 に、インストール時の 404 を修復します。", "クラウド・ローテーションのサポートは、ローカルの MOSS スピーカーとの分離に対応しており、バッチ・ステータスがより正確で、翻訳済みのバッチ・プロジェクトがナレッジベースで学習できます。", "自由なポーリングやバッチ処理で不要な書き込みディスクを削減し、実験的なプログラムと役割のグループ化を削除し、通常の話し手のトラックを保持します。"],
      en: ["FineSub 0.7.3 switches bundled FFmpeg downloads to 9.1 and fixes the install-time 404.", "Cloud transcription with local MOSS speaker labels; clearer batch results and knowledge learning from translated items.", "Fewer idle polls and batch writes. Removes experimental programme alignment and role grouping; ordinary speaker tracks remain."],
    },
  },
  {
    version: "0.3.3-rc.1.post2",
    title: { zh: "0.3.3 RC1.2 · 批处理修复", ja: "0.3.3 RC1.2 · バッチ修正", en: "0.3.3 RC1.2 · Batch fixes" },
    notes: {
      zh: ["批次保留链接大小写；翻译媒体冲突时在开始前提示。仅识别的回退与完整完成分开统计。", "知识库可从已完成翻译的批次项目学习。", "移除节目切片与 SRT 的时间轴对齐及主播/节目角色导出，保留普通说话人分轨和既有文件。"], ja: ["リンクの大文字/小文字をバッチ保持します。メディアの衝突を翻訳する際には、開始前に警告が表示されます。認識されたフォールバックと完全終了のみは統計的に分離されます。", "ナレッジベースでは、翻訳済みのバッチプロジェクトから学習できます。", "番組スライスを SRT のタイムラインアライメントおよびキャプション/番組のロールからエクスポートし、通常のスピーカーのトラックと既存のファイルを保持します。"],
      en: ["Batch URLs keep their case. Conflicting correction media are reported before a run, and raw fallback is counted separately from full results.", "The knowledge base can learn from translated batch items.", "Removes programme clip/SRT alignment and host/programme role export. Ordinary speaker tracks and existing files are kept."],
    },
  },
  {
    version: "0.3.3-rc.1.post1",
    title: { zh: "0.3.3 RC1.1 · 减少资源检查与批次写盘", ja: "0.3.3 RC1.1 · リソースチェックとバッチ書き込みの削減", en: "0.3.3 RC1.1 · Fewer resource checks and batch writes" },
    notes: {
      zh: ["资源页空闲时每 5 秒检查一次，下载中仍快速刷新，慢请求不会堆积。", "批处理合并普通进度写盘，追加、结果和中断照常保存，日志不丢行。", "核心仍为 FineSub 0.7.2；RC1.0 的正常运行环境可继续使用。"], ja: ["リソース ページが空き時間に 5 秒ごとにチェックされますが、ダウンロード中は高速で更新され、低速なリクエストは蓄積されません。", "一括処理と統合は通常の進行状況ディスク、追加、結果、中断が通常通り保存され、ログは行を失うことはありません。", "コアは引き続き FineSub 0.7.2 であり、RC1.0 の通常の動作環境も引き続き使用できます。"],
      en: ["Idle resource checks run every five seconds, with fast, non-overlapping refreshes during installs.", "Ordinary batch progress writes are coalesced; appends, results, interruptions and logs are still saved.", "FineSub remains on 0.7.2. A healthy RC1.0 runtime can be reused."],
    },
  },
  {
    version: "0.3.3-rc.1",
    title: { zh: "0.3.3 RC1.0 · FineSub 0.7.2 与性能优化", ja: "0.3.3 RC1.0 · FineSub 0.7.2 とパフォーマンスの最適化", en: "0.3.3 RC1.0 · FineSub 0.7.2 and performance" },
    notes: {
      zh: ["新增云端出字幕、本地 MOSS 分说话人的混合模式。长音频转写、日语断行和说话人合并跟进上游。", "减少批处理通知、历史刷新和打开任务日志的重复工作。", "新依赖锁会重建一次运行环境，保留任务、知识库和模型缓存。"], ja: ["クラウドキャプション、ネイティブの MOSS 分割スピーカーの混合モードが追加されます。長い音声変換、日本語の行ブレーク、スピーカーの結合は、上流に続きます。", "バッチ通知、履歴の更新、およびタスクログの繰り返し作業が減少します。", "新しい依存関係ロックは、実行環境を再構築し、タスク、知識ベース、およびモデルのキャッシュを保持します。"],
      en: ["Cloud transcription with local MOSS speaker labels, plus upstream long-audio, Japanese line splitting and speaker fixes.", "Reduce repeated work when polling batch completion, refreshing history and opening task logs.", "The new dependency lock rebuilds the runtime once, keeping tasks, knowledge and model caches."],
    },
  },
  {
    version: "0.3.2",
    title: { zh: "0.3.2 · 反馈附件、诊断与动效", ja: "0.3.2 · フィードバック、診断、および有効性", en: "0.3.2 · Feedback attachments, diagnostics and motion" },
    notes: {
      zh: ["反馈页新增宽松的拖放附件区，可审阅 Issue 草稿和本地诊断 ZIP。", "清理后保留中间产物种类与大小，说明气泡扩展到五个页面。", "任务及控件动效支持关闭，并保留真实进度与成功状态。"], ja: ["フィードバック ページに新しい緩いドロップ 添付ファイル領域が追加され、Issue ドラフトとローカル診断の ZIP が閲覧できます。", "整理した後、中間産物の種類とサイズが保存され、バブルが5つのページに広がったことを示します。", "タスクとコントロールのアクティブ化のサポートはオフになっており、実際の進行状況と成功状態が維持されます。"],
      en: ["A more spacious attachment drop zone, reviewable Issue draft and local diagnostic ZIP.", "Artifact roles and sizes survive cleanup; tooltips cover five more pages.", "Optional task and control motion preserves real progress and success states."],
    },
  },
  {
    version: "0.3.2-rc.1.post2",
    title: { zh: "0.3.2 RC1.2 · 反馈诊断与动效", ja: "0.3.2 RC1.2 · フィードバック診断とアクティブ化", en: "0.3.2 RC1.2 · Diagnostics and motion" },
    notes: {
      zh: ["支持审阅后提交的反馈草稿和本地诊断 ZIP，清理前保留产物种类与大小。", "扩展五个页面的说明气泡及局部控件动效，保留减少动态效果选项。"], ja: ["レビュー後に提出されたフィードバック草稿とローカル診断 ZIP をサポートし、製品の種類とサイズをクリーンアップします。", "5ページの説明バブルと局所的なコントロールのダイナミクスを拡張し、動的効果のオプションを減少させます。"],
      en: ["Review structured feedback and a local diagnostic ZIP. Artifact roles and sizes survive cleanup.", "Tooltips and local control motion expand across the app and respect reduced motion."],
    },
  },
  {
    version: "0.3.2-rc.1.post1",
    title: { zh: "0.3.2 RC1.1 · 说明气泡与任务反馈", ja: "0.3.2 RC1.1 · バブルとジョブのフィードバックの説明", en: "0.3.2 RC1.1 · Tooltips and task feedback" },
    notes: {
      zh: ["任务设置的可选说明收进问号；必填和风险提示继续直接显示。", "单次和批处理按钮有按压反馈，任务标签背景平滑滑动，真实完成时显示勾号动效。", "继承 0.3.1.post1 的批处理单项设置与单条补译。"], ja: ["タスク設定に関するオプションの説明は、疑問符を受け取ります。 必須およびリスクヒントは、そのまま表示され続けます。", "単一ボタンとバッチボタンには、押すフィードバックがあり、タスクラベルの背景は滑らかで、実際の完了時にチェックマークの動作が表示されます。", "0.3.1.post1 のバッチ 単一設定と 1 つの補足の翻訳を継承します。"],
      en: ["Optional task explanations move into tooltips; critical notices stay visible.", "Launch buttons respond to presses, the selected task tab slides, and real success gets a brief checkmark effect.", "Includes per-item batch settings and selective translation continuation from 0.3.1.post1."],
    },
  },
  {
    version: "0.3.2-rc.1",
    title: { zh: "0.3.2 RC1.0 · 预览版", ja: "0.3.2 RC1.0 · プレビュー", en: "0.3.2 RC1.0 · Preview" },
    notes: {
      zh: ["与 0.3.1 正式版功能一致，供接收预览更新的用户使用。"], ja: ["0.3.1 の公式機能と一致し、プレビュー更新の受信時にユーザーが利用できます。"],
      en: ["Same features as 0.3.1 stable, packaged for the preview channel."],
    },
  },
  {
    version: "0.3.1.post1",
    title: { zh: "0.3.1.post1 · 批处理补丁与 0.3.1 功能回顾", ja: "0.3.1.post1 · バッチ パッチと 0.3.1 機能のレビュー", en: "0.3.1.post1 · Batch fixes and 0.3.1 recap" },
    notes: {
      zh: ["0.3.1：FineSub 0.7.1、链接下载档位、YouTube 字幕下载、按视频标题命名、节目参考对齐和分组字幕。", "补丁：批处理可逐条选择下载档位、输出名称和参考文件，追加不会继承上一条的专属素材。", "仅有原字幕的项目可以单独补译；拒绝误共享参考文件的旧清单，并保留有效历史记录。"], ja: ["0.3.1:FineSub 0.7.1、リンクダウンロードファイル、YouTube 字幕のダウンロード、ビデオのタイトルによる名前付け、番組参照の配置、グループ化された字幕。", "パッチ:バッチは、ダウンロードファイル、出力名、参照ファイルを選択し、前の項目に続く独自の素材を追加することができます。", "オリジナルの字幕のみの項目は個別に補完することができます;参照ファイルの古いリストの共有を拒否され、有効な履歴が保持されます。"],
      en: ["0.3.1: FineSub 0.7.1, link formats, YouTube captions, title-based naming, programme alignment and grouped subtitles.", "Patch: set download formats, output names and reference files per item. Appending never copies item-specific settings.", "Continue translation for one raw-only item, block accidentally shared reference files and preserve valid history records."],
    },
  },
  {
    version: "0.3.1",
    title: { zh: "0.3.1 · 视频标题命名与链接工具", ja: "0.3.1 · ビデオのタイトルとリンクツール", en: "0.3.1 · Video title naming and link tools" },
    notes: {
      zh: ["链接字幕默认使用视频标题，取不到时使用本地日期和时间。", "正式版加入链接下载档位、YouTube 字幕下载、节目参考对齐及 FineSub 0.7.1。"], ja: ["リンクされた字幕は、動画のタイトルが既定で使用され、取得できない場合はローカルの日付と時刻が使用されます。", "正式版では、リンクのダウンロード、YouTube 字幕のダウンロード、番組参照アライメント、FineSub 0.7.1 が追加されました。"],
      en: ["Link subtitles default to the video title and fall back to local date and time.", "Stable now includes link download formats, YouTube caption downloads, programme alignment and FineSub 0.7.1."],
    },
  },
  {
    version: "0.3.1-rc.1.post10",
    title: { zh: "0.3.1 RC1.10 · 链接下载档位修复", ja: "0.3.1 RC1.10 · リンクのダウンロード ファイルの修正", en: "0.3.1 RC1.10 · Link download format fix" },
    notes: {
      zh: ["修复手选档位存在却误报不可用的问题。", "档位真的失效时，可重新选择或恢复自动；不会擅自降低画质。", "统一「恢复自动」和「重试」按钮样式。"], ja: ["・ファイルの配置が間違っているのに、使用できない問題を修正しました。", "ファイルが無効になった場合、自動を選択または復元し、無断で画質を低下させることはありません。", "「自動復元」ボタンと「再試行」ボタンを統一します。"],
      en: ["Fix an error that rejected available manual download formats.", "If a format is no longer available, select again or use automatic; quality is not reduced without your choice.", "Match reset and retry buttons to the rest of the app."],
    },
  },
  {
    version: "0.3.1-rc.1.post9",
    title: { zh: "0.3.1 RC1.9 · 下载档位与字幕工具", ja: "0.3.1 RC1.9 · ファイルと字幕のダウンロード", en: "0.3.1 RC1.9 · Download options and subtitle tools" },
    notes: {
      zh: ["链接任务按实际可用的格式、画质和帧率选档。", "工具页可单独另存 YouTube 字幕为 SRT、VTT 或 TXT。", "升级到 FineSub 0.7.1，接入 Scribe、Vercel、游戏术语表、额度记录与专用 Codex 登录。"], ja: ["リンクされたタスクは、使用可能な形式、画質、フレームレートで選択します。", "ツール ページでは、YouTube の字幕を SRT、VTT、または TXT で別々に保存できます。", "FineSub 0.7.1 にアップグレードし、Scribe、Vercel、ゲーム用語集、キャリブレーションレコード、および専用 Codex でログインします。"],
      en: ["Select from actual video containers, resolutions and frame rates.", "Save YouTube captions as SRT, VTT or TXT.", "FineSub 0.7.1 adds Scribe, Vercel credentials, game glossaries, quota records and dedicated Codex sign-in."],
    },
  },
  {
    version: "0.3.1-rc.1.post8",
    title: { zh: "0.3.1 RC1.8 · 链接字幕流程", ja: "0.3.1 RC1.8 · 字幕のリンクプロセス", en: "0.3.1 RC1.8 · Linked media subtitles" },
    notes: {
      zh: ["链接下载完成后走本地文件的字幕流程。", "保留 MP4 不会改变仅文本、音频或视频模式；重试会复用有效下载。"], ja: ["リンクのダウンロードが完了したら、ローカルファイルの字幕プロセスを歩きます。", "MP4 を保持しても、テキスト、音声、またはビデオ モードのみは変更されません。"],
      en: ["Downloaded links use the local subtitle pipeline.", "Keeping an MP4 does not change the media mode; retries reuse valid downloads."],
    },
  },
  {
    version: "0.3.1-rc.1.post7",
    title: { zh: "0.3.1 RC1.7 · 节目对齐时间码", ja: "0.3.1 RC1.7 · プログラムのアライメント時間コード", en: "0.3.1 RC1.7 · Programme alignment timecode" },
    notes: {
      zh: ["对齐时可填时、分、秒、帧，也可直接粘贴时间码。", "节目切片和主播视频分别读取帧率并显示换算结果；调整后须重新预览。"], ja: ["位置合わせ時に、時間、分、秒、フレームを記入したり、時刻コードを直接貼り付けたりできます。", "番組スライスとオンデマンドビデオは、それぞれフレームレートを読み取り、変換結果を表示します。"],
      en: ["Enter hours, minutes, seconds and frames or paste a timecode.", "Clip and reaction video frame rates are read separately. Preview again after editing."],
    },
  },
  {
    version: "0.3.1-rc.1.post6",
    title: { zh: "0.3.1 RC1.6 · 节目字幕对齐参考", ja: "0.3.1 RC1.6 · 番組字幕アライメント参照", en: "0.3.1 RC1.6 · Aligned programme references" },
    notes: {
      zh: ["给本地视频添加节目切片和 SRT，手动对齐并预览后再用于纠错翻译。", "按已确认轨号导出主播与节目译文；重叠和未分组句子保留在待确认文件。", "完整字幕保持不变，原始说话人分轨默认折叠。"], ja: ["ローカルビデオにショースライスと SRT を追加し、手動で整列してプレビューした後、翻訳を誤り訂正するために使用します。", "確認済みのトラック番号に従って、キャスターと番組の翻訳文をエクスポートします。重複文と未グループ化文は、確認待ちのファイルに残ります。", "完全字幕はそのままで、元のスピーカーはデフォルトで折りたたみます。"],
      en: ["Add a programme clip and matching SRT to a local video. Align and preview before enabling it for correction.", "Group confirmed speaker tracks into host and programme translations. Overlap and unassigned cues go to Review.", "The complete subtitle remains unchanged. Raw speaker tracks are collapsed by default."],
    },
  },
  {
    version: "0.3.0.post5",
    title: { zh: "0.3.0.post5 · 知识导入即时刷新", ja: "0.3.0.post5 · 知識インプットの更新", en: "0.3.0.post5 · Refresh imported knowledge" },
    notes: {
      zh: ["补齐本地 Markdown 导入后的条目正文和原文编辑缓存刷新，避免已写入却仍显示旧内容。", "包含 post4 的下拉菜单、默认社区地址、本地文件交换与简化共享流程。", "完整更新保留用户数据，核心仍为 FineSub 0.7.0；未增加视频压制功能。"], ja: ["ローカルの Markdown インポート後のエントリ本文と元の編集キャッシュを補完して、書き込みはしましたが、古い内容が表示されないようにします。", "post4 のドロップダウン メニュー、デフォルトのコミュニティ アドレス、ローカルファイル交換、共有プロセスの簡素化が含まれています。", "FineSub 0.7.0 はユーザー データを完全に更新し、ビデオの圧縮機能は追加されません。"],
      en: ["Refresh both the entry document and source editor after a local Markdown import, so committed content is immediately visible.", "Includes post4 dropdown layering, default community address, local file exchange and sharing guidance.", "Full update preserves user data; core remains FineSub 0.7.0. No video encoding feature is added."],
    },
  },
  {
    version: "0.3.0.post4",
    title: { zh: "0.3.0.post4 · 下拉菜单与社区共享", ja: "0.3.0.post4 · ドロップダウンメニューは、コミュニティと共有します。", en: "0.3.0.post4 · Menus and knowledge exchange" },
    notes: {
      zh: ["修复下拉菜单被后方卡片盖住、点击误落到其他选择栏的问题；保留键盘、滚动与上下自适应展开。", "社区共享默认使用上游地址，不再要求用户填服务器；修正地址列表混入库编号的问题。", "新增本地知识条目 Markdown 导出、全文预览与确认导入，不调用模型、不上传文件。", "精简共享步骤，折叠服务器与维护者高级操作，上传和合并前明确确认。", "更新 README 与视频封装/压制可行性评估；本次不增加视频压制功能。", "完整更新保留任务、配置、知识库和模型；核心仍为 FineSub 0.7.0。"], ja: ["ドロップダウンメニューがバックカードで囲まれている問題を修正し、他の選択バーに誤って落下しました。キーボード、スクロール、上下のアダプティブ展開を維持できます。", "コミュニティ共有は、ユーザーがサーバーに入力する必要がなくなり、ライブラリ番号の混入の問題を修正します。", "ローカル知識項目を追加 Markdown エクスポート、全文プレビュー、確認インポート、モデルの呼び出し、ファイルのアップロードはありません。", "共有のステップを合理化し、折りたたみサーバーとメンテナーの高度な操作、アップロードとマージの前に確認します。", "README とビデオのパッケージ化/抑圧の有効性の評価を更新し、今回はビデオの抑圧機能を追加しません。", "保持タスク、構成、知識ベース、モデルの完全更新。コアは FineSub 0.7.0 のままです。"],
      en: ["Keep dropdowns above later glass cards and prevent clicks reaching another control; retain keyboard and viewport-aware positioning.", "Use the upstream community by default and return actual server URLs instead of corpus IDs.", "Export an entry as Markdown, review a local file, then confirm import without model calls or uploads.", "Simplify sharing steps and collapse advanced server and maintainer tools; confirm uploads and merges.", "Refresh the README and assess video muxing/encoding; no encoding feature is added.", "Full update preserves user data and models; core remains FineSub 0.7.0."],
    },
  },
  {
    version: "0.3.0.post3",
    title: { zh: "0.3.0.post3 · Qwen 本地校验兼容修复", ja: "0.3.0.post3 · Qwen ローカル検証の互換性の修正", en: "0.3.0.post3 · Local Qwen attention compatibility" },
    notes: {
      zh: ["在单任务与批处理 Worker 中加入 Qwen CUDA 注意力内核不可用的兼容处理；不修改固定的上游源码。", "只对明确的内核不可用错误进行一次模型内 eager 注意力重试，成功后仍在原 GPU 执行校验。", "不更改进程级 SDPA 开关，避免干扰批处理中并行的人声分离；正常推理不变。", "日志记录兼容尝试、设备、精度与输入形状；显存不足等其他错误不吞掉，重试失败也不冒充成功。", "已用本机缓存 Qwen 权重完成离线 GPU 兼容验收；尚未复跑原故障长视频。", "完整更新保留任务、模型与知识库；核心仍为 FineSub 0.7.0。"], ja: ["単一タスクとバッチ ワーカーに Qwen CUDA 注目カーネルが使用できない互換処理を追加し、固定のアップストリーム コードを変更しません。", "明示的なカーネル不足エラーのみをモデル内で eager で再試行し、成功しても元の GPU で検証されます。", "プロセスレベルの SDPA スイッチは変更されず、バッチ処理で並列に乱雑な人の声分離を防ぎます。", "ログ記録は、試し、デバイス、精度と入力フォームと互換性があり、不十分な顕在化などの他のエラーは飲み込まず、再試行は成功しない。", "オフライン GPU 互換の受信はネイティブでキャッシュされ、以前の障害のある長いビデオは再実行されません。", "保持タスク、モデル、およびナレッジベースの完全な更新、コアは FineSub 0.7.0 のままです。"],
      en: ["Add a Worker-side Qwen CUDA attention compatibility layer for both tasks and batches without changing pinned upstream source.", "Retry only recognized kernel-unavailable errors once with model-local eager attention, retaining verification on the original GPU.", "Keep process-wide SDPA flags unchanged so parallel separation is not disturbed; normal inference stays unchanged.", "Log recovery, device, dtype and input shape. OOM and unrelated errors remain failures; failed recovery is not reported as success.", "Offline acceptance with cached Qwen weights passed on the local GPU; the original long failing video was not rerun.", "Full update preserves tasks, models and knowledge; core remains FineSub 0.7.0."],
    },
  },
  {
    version: "0.3.0.post2",
    title: { zh: "0.3.0.post2 · 知识库字幕定位与界面修复", ja: "0.3.0.post2 · ナレッジベースキャプションとインターフェイスの修正", en: "0.3.0.post2 · Knowledge subtitles and layout repair" },
    notes: {
      zh: ["修复精修学习读取已清理的内部字幕；旧任务回退到记录的导出位置，支持手动补选原字幕。", "清理中间产物时保留内部最终字幕；原字幕、精修字幕分别校验，缺失时在调用模型前给出处理办法。", "知识学习显示步骤、下一步提示和文件角色，错误不串到其他标签页。", "知识库下拉框统一圆角菜单，支持键盘长列表滚动与上下自适应展开。", "维护按钮随卡片空间换行；验证中英文、深浅色及放大字体布局。", "采用完整更新，保留任务、知识库、配置和模型缓存；核心仍为 FineSub 0.7.0。"], ja: ["修復学習は、クリーンアップされた内部字幕を読み取ること、古いタスクは記録のエクスポート位置にフォールバックし、元の字幕を手動で補完することをサポートします。", "中間産物を整理する際は内部最終字幕を保持し、オリジナル字幕、修訂字幕はそれぞれ検証され、欠落した場合はモデルを呼び出す前に処理方法が与えられます。", "知識学習は、ステップ、次のヒント、ファイルの役割を表示し、他のタブにエラーを列挙しません。", "ナレッジベースドロップボックスの角統合メニューでは、キーボードのロングリストのスクロールと上下のアダプティブ展開がサポートされます。", "メンテナンスボタンはカードスペースで改行され、英語、暗い色、フォントレイアウトの拡大が確認できます。", "完全な更新では、タスク、ナレッジベース、構成、およびモデル キャッシュが保持され、コアは FineSub 0.7.0 のままです。"],
      en: ["Recover cleaned task subtitles from the recorded export, with a manual original-file override.", "Keep the internal final SRT during cleanup and validate both files before model routing.", "Show learning steps, next actions and distinct file roles; keep errors within their workflow.", "Use rounded knowledge menus with keyboard scrolling and automatic upward/downward placement.", "Wrap maintenance actions within cards; verify both languages, themes and large fonts.", "Full update preserves tasks, knowledge, settings and models; core remains FineSub 0.7.0."],
    },
  },
  {
    version: "0.3.0.post1",
    title: { zh: "0.3.0.post1 · Python 环境修复与界面精简", ja: "0.3.0.post1 · Python 環境の修復とインターフェイスの合理化", en: "0.3.0.post1 · Runtime repair and simpler settings" },
    notes: {
      zh: ["修复 onnx 与 onnx-weekly 共享文件导致的 114 项校验冲突；仍拦截真实损坏和混装。", "合并折叠 API 服务、模型路由与 Agent 配置；缺少配置时自动展开对应区域。", "任务与批次日志每页 10 条，支持筛选及页码校正。", "知识库默认显示可读正文，原文编辑折叠；明确模型调用、提案审阅和写入边界。", "批处理支持多文件原生拖放和去重；统一新建任务与批处理的 Agent 设置快捷按钮。", "采用完整更新，保留用户任务、设置与模型缓存；字幕核心仍为 FineSub 0.7.0。"], ja: ["onnx と onnx-weekly のファイル共有に起因する 114 件の検証の競合を修正し、実際の破損と混在を阻止しました。", "折りたたみ API サービス、モデル ルーティング、および Agent 設定を結合し、構成がない場合は自動的に範囲を展開します。", "タスクおよびバッチログは、1 ページあたり 10 件で、フィルタおよびページ番号の修正をサポートしています。", "ナレッジベースは既定で可読本文、原文の編集は折りたたみ、明示的なモデルの呼び出し、提案のレビュー、および書き込みの境界が表示されます。", "バッチ処理は、複数のファイルのネイティブドラッグ&ドロップとデタッチをサポートし、一括処理で新規タスクを統合する Agent はショートカットボタンを設定します。", "完全な更新では、ユーザー タスク、設定、およびモデル キャッシュが保持され、字幕 カーネルは FineSub 0.7.0 のままです。"],
      en: ["Fix 114 ONNX shared-file integrity conflicts while still rejecting corruption and mixed versions.", "Merge API services and Agent/routing settings into compact collapsibles; guided navigation opens the relevant group.", "Browse task and batch logs in searchable ten-record pages with page correction.", "Read knowledge entries without template comments; keep source editing advanced and clarify model calls versus writes.", "Accept multiple native batch file drops, remove duplicates and restyle the shared Agent shortcut.", "Full update preserves tasks, settings and model caches. The core remains FineSub 0.7.0."],
    },
  },
  {
    version: "0.3.0",
    title: { zh: "0.3.0 · FineSub 0.7.0 与任务设置改进", ja: "0.3.0 · FineSub 0.7.0 およびタスク設定の改善", en: "0.3.0 · FineSub 0.7.0 and task settings" },
    notes: {
      zh: ["接入本地 MOSS 与云端一体转写、识别补漏及新的纠错能力；默认仍为本地 Whisper。", "旧模型目录和改名路由提供预览、备份与转换；SOCKS API 代理需改用 HTTP 端口。", "修复说话人控件遮挡、阶段换行间距，移除会覆盖知识库模式的预设复选框。", "新增记忆设置开关、逐 Agent 配置弹窗、清晰的模型失败提示与实际响应模型日志。", "采用完整更新包，首次运行按新依赖锁准备环境；请保留旧任务和模型缓存。"], ja: ["オンプレミスの MOSS とクラウドへの変換、補足情報の認識、および新しいエラー訂正機能へのアクセスは、ローカルの Whisper でデフォルトのままです。", "古いモデルのディレクトリと名前の変更のルートは、プレビュー、バックアップ、および変換を提供します; SOCKS API エージェントは、HTTP ポートを代わりに使用する必要があります。", "話し手コントロールのブロック、ステージの改行間隔を修正し、ナレッジベースモードを上書きする事前チェックボックスを削除します。", "メモリ スイッチの追加、各エージェントのポップアップの設定、明確なモデルの失敗のヒント、および実際の応答モデルのログ。", "完全な更新パッケージで、新しい依存関係ロックで環境を最初に実行します。古いタスクとモデルのキャッシュを保持してください。"],
      en: ["Add local MOSS, cloud joint transcription and repair options while keeping local Whisper as default.", "Preview, back up and migrate legacy catalogs and renamed routes. API proxies require HTTP rather than SOCKS.", "Fix overlapping speaker controls and wrapped stage spacing; remove the preset checkbox that overwrote knowledge mode.", "Add remembered-options control, per-Agent dialogs, actionable errors and actual-model logs.", "Use a full update; the first run prepares the new locked runtime. Preserve existing tasks and model caches."],
    },
  },
  {
    version: "0.2.1.post3",
    title: { zh: "0.2.1.post3 · 视频下载与代理修复", ja: "2.2.1.post3 · ビデオダウンロードとプロキシ修復", en: "0.2.1.post3 · Video downloads and proxy support" },
    notes: {
      zh: ["修复链接任务中 yt-dlp 与任务日志接口不兼容导致的下载失败。", "启动器打包 SOCKS 支持，修复使用 SOCKS 代理下载更新时缺少依赖。", "旧版更新器遇到此问题时，可临时切换 HTTP 代理或退出后覆盖安装。"], ja: ["リンクされたタスクで yt-dlp がタスク ログ インターフェイスと互換性がないとダウンロードに失敗します。", "ランチャーは SOCKS をサポートしており、SOCKS エージェントを使用して更新プログラムをダウンロードする際に依存関係がない問題を解決します。", "この問題が発生すると、レガシー アップデートでは、HTTP プロキシを一時的に切り替えるか、インストール後に上書きすることができます。"],
      en: ["Fix yt-dlp logging incompatibility in URL tasks.", "Bundle SOCKS support in the launcher for update downloads.", "If an older updater fails, temporarily use an HTTP proxy or exit and install over the existing directory."],
    },
  },
  {
    version: "0.2.1.post2",
    title: { zh: "0.2.1.post2 · 资源引导与界面反馈", ja: "2.2.1.post2 · リソース・ブートとインターフェース・フィードバック", en: "0.2.1.post2 · Resource guidance and UI feedback" },
    notes: {
      zh: ["修复首页资源下载时按钮状态未更新；展示实际进度、暂停与失败信息。", "新建任务和批处理遇到缺失配置或资源时给出原因并定位；任务必需资源持续高亮，返回后保留草稿。", "优化公共弹窗、下拉框、折叠区域与通知动效，支持减少动态效果。", "原生桥接字段更新，应用内使用完整更新包；保留模型、设置和任务。"], ja: ["ホームページリソースのダウンロード時にボタンの状態が更新されていないを修正し、実際の進捗状況、一時停止、および失敗に関する情報を表示します。", "新しいタスクやバッチが不足している構成やリソースを原因と位置付け、作業に必要なリソースを継続的に強調表示し、下書きを後で保持します。", "公共ポップアップ、ドロップダウンボックス、折り畳み領域、通知の有効性を最適化し、動的効果の低減をサポートします。", "ネイティブ ブリッジ フィールドが更新され、アプリ内で完全な更新プログラム パッケージが使用され、モデル、設定、およびタスクが保持されます。"],
      en: ["Fix home resource actions to show actual download, pause and failure states.", "Explain missing setup for tasks and batches, highlight required components and preserve drafts when returning.", "Refine shared dialogs, menus, collapsibles and notifications while respecting reduced motion.", "Bridge changes use a full in-app update; models, settings and tasks are preserved."],
    },
  },
  {
    version: "0.2.1.post1",
    title: { zh: "0.2.1.post1 · 说话人、任务预设与安全恢复", ja: "2.2.1.post1 · 話し手、タスク プリセット、およびセキュリティ回復", en: "0.2.1.post1 · Speakers, task presets and safe recovery" },
    notes: {
      zh: ["可选说话人标签、实验性裁判与分轨 SRT/ASS；未产出则明确跳过，普通字幕不变。", "单任务与批处理共享任务预设及上游默认参数，保留旧任务的自定义选择。", "运行中可追加批次；Agent 协作复用上游任务、注册与租约协议，不自动启动模型。", "知识库小节结构先预览再应用；恢复点先校验与准备副本，启用前保留回退数据，中断时不创建空库。", "新增原生接口，应用内采用完整更新包；保留模型与任务。裁判和真实 Agent 账号未实测。"], ja: ["音声タグ、実験的審判、コントのSRT/ASS、未生産の場合は明示的にスキップし、通常の字幕は変更されません。", "単一タスクとバッチ共有タスクのプリセットとアップストリームのデフォルトパラメータは、古いタスクのカスタムオプションを保持します。", "実行中にバッチを追加できます。Agent は、上位タスク、登録、およびリース契約を共同で再利用し、モデルを自動的に開始しません。", "ナレッジベースセクションの構造は、最初に再適用をプレビューし、事前チェックと準備のコピーを復元し、中断時に空のライブラリを作成する前にデータの復元を有効にします。", "新しいネイティブインターフェイスは、アプリケーション内で完全な更新パッケージを使用します。モデルとタスクが保持されます。審判と実際の Agent アカウントは、確認されていません。"],
      en: ["Optional speaker labels, experimental judging and separate SRT/ASS exports. Missing optional outputs are reported as skipped; normal subtitles stay unchanged.", "Tasks and batches share presets and core-owned defaults; existing explicit task choices are preserved.", "Append to a running batch. Agent hand-off reuses core registration and leases without launching a model automatically.", "Preview and apply frozen knowledge structure changes. Verify restore copies, retain rollback data and guard interrupted swaps against empty-store creation.", "New native interfaces require a full in-app update; models and tasks stay. Judge modes and real Agent accounts were not exercised."],
    },
  },
  {
    version: "0.2.1",
    title: { zh: "0.2.1 · FineSub 0.6.0 与迁移安全", ja: "0.2.1 · FineSub 0.6.0 および移行セキュリティ", en: "0.2.1 · FineSub 0.6.0 and migration safety" },
    notes: {
      zh: ["核心固定升级至 FineSub 0.6.0，统一单任务、批处理、历史和设置接口；旧失效路线要求重选。", "独立 CodeBuddy 替代 WorkBuddy 桌面通道，须单独安装和登录，不复用旧桌面凭据。", "知识库升级前备份并校验；精修风格和证据跟随同一份提案，准确提示部分成功或仅记录证据。", "修复运行环境修复参数、重试重复字幕、HF 回退策略和中文编译诊断解码。首次任务可能重建 Python 环境。", "0.1.2 可直接完整升级；默认不接收 RC。完整可选 AOTI 尚未通过，GPU eager 原始字幕已验收。"], ja: ["コアをFineSub 0.6.0に固定してアップグレードし、単一タスク、バッチ処理、履歴、およびセットアップインターフェースを統一し、古い障害経路を再選択する必要があります。", "WorkBuddy デスクトップの代替として、スタンドアロン CodeBuddy は個別にインストールしてログインし、古いデスクトップの資格情報を使用しないようにする必要があります。", "ナレッジベースをアップグレードする前にバックアップし、検証します; 洗練されたスタイルと証拠は、証拠の一部が成功したか、または単に記録されたという正確なヒントで、同じ提案に従います。", "実行環境の修復パラメータ、字幕の再試行、HF フォールバックポリシー、中国語のコンパイル診断デコードを修正しました。最初のタスクは Python 環境を再構築する可能性があります。", "0.1.2 は、RC をデフォルトで受け付けません。オプションの AOTI は承認されず、GPU eager のオリジナルの字幕が承認されました。"],
      en: ["Pins FineSub 0.6.0 and aligns tasks, batches, history and settings; obsolete routes require reselection.", "Standalone CodeBuddy replaces desktop WorkBuddy. Install and sign in separately; old desktop credentials are not reused.", "Back up and verify before knowledge migration. Freeze style and evidence with proposals and report partial/evidence-only results accurately.", "Fix runtime repair arguments, duplicate retry subtitles, HF fallback policy and localized compiler diagnostics. The first task may rebuild Python.", "0.1.2 can install the full update directly; stable-only remains the default. Optional full AOTI is not accepted; eager GPU raw subtitles are verified."],
    },
  },
  {
    version: "0.1.3-rc.1",
    title: { zh: "0.1.3 RC1.0 · 双语字幕知识导入", ja: "0.1.3 RC1.0 · 二か国語字幕知識のインポート", en: "0.1.3 RC1.0 · Bilingual knowledge import" },
    notes: {
      zh: ["包含 0.1.2 的双语 SRT 导入、模型与风格继承、保存提案后提交和主题化确认弹窗。", "RC7.9 必须先升 0.1.2，再开启预览更新获取本版；本预览使用签名 v2 清单发现入口和完整更新包。"], ja: ["0.1.2 のバイリンガル SRT インポート、モデルおよびスタイル継承、保存提案の提出、およびテーマ化確認のポップアップ。", "RC7.9 は 0.12 より先にアップグレードし、このプレビューでは署名 v2 マニフェストを使用してエントリと完全な更新プログラム パッケージを検出する必要があります。"],
      en: ["Includes 0.1.2 bilingual SRT import, model/style inheritance, saved-proposal apply and themed confirmations.", "RC7.9 installs 0.1.2 first, then opts into previews. Uses signed v2 discovery assets and a full update."],
    },
  },
  {
    version: "0.1.2",
    title: { zh: "0.1.2 · 人工精修双语字幕与知识提案", ja: "0.1.2 · 人工二重言語字幕と知識提案", en: "0.1.2 · Bilingual subtitles and reviewed knowledge proposals" },
    notes: {
      zh: ["新增独立双语 SRT 导入，严格核对时间轴与编码；无需重跑音视频。", "精修回灌继承任务模型来源、指定 Agent、路由、难度与风格写入权限。", "保存提案后再审阅与提交；应用同一份提案，不重复调用模型，冲突与无变化分别提示。", "知识库确认弹窗使用应用主题，支持键盘操作。旧正式版和 RC7.9 先升级本版，再主动开启预览更新获取 0.1.3 RC1.0。"], ja: ["新しい独立したバイリンガルの SRT インポートにより、タイムラインとエンコードが厳密にチェックされ、再スタート トーンのビデオは不要です。", "タスク モデルのソース、エージェント、ルーティング、難易度、スタイルの書き込み権限を指定します。", "提案を保存してから再検討および提出する;同じ提案を適用し、モデルの重複はせず、衝突と変更は別々に提示されます。", "ナレッジベースでは、ポップアップがキーボード操作をサポートするアプリケーション・テーマを使用していることを確認します。以前のバージョンと RC7.9 は、このバージョンをアップグレードしてから、0.1.3 RC1.0 を取得するためにプレビュー・アップデートをアクティブにします。"],
      en: ["Import aligned bilingual SRTs without original tasks or media; validate timings and encodings.", "Refined updates inherit task source, Agent, routing, difficulty and style write permissions.", "Review a saved proposal before applying the same text without another model call; distinguish conflicts and no changes.", "Themed, keyboard-accessible confirmations. Older stable and RC7.9 clients install this bridge before opting into 0.1.3 RC1.0."],
    },
  },
  {
    version: "0.1.2-rc.7.post9",
    title: { zh: "RC7.9 · 隐藏检测窗口与启动进度", ja: "RC7.9 - 検出ウィンドウの非表示と起動の進行状況", en: "RC7.9 · Hidden probes and startup progress" },
    notes: {
      zh: [
        "隐藏启动、设置页 Agent 检测和任务 CLI 预检的 CMD 窗口，保留用户主动打开的登录界面。",
        "先显示原生启动进度小窗，逐项检测结束且主页面载入后再显示主界面；复用结果，不再自动重复扫描。",
        "并发检测合并，手动检测仍会刷新；单个 CLI 子命令最多 15 秒，整轮能力检测预算 60 秒，并记录状态与耗时。",
        "本版采用完整更新包；正式版须主动开启预览更新才接收 RC。检测不验证登录、模型权限或额度，也不请求模型。",
      ], ja: [
        "スタートアップ、設定ページ Agent 検出、タスク CLI プリフライトの CMD ウィンドウを非表示にし、ユーザーがアクティブに開いたログインインターフェイスを維持します。",
        "起動時のプログレスウィンドウをオンにし、メインページを読み込んだ後にメイン画面を表示し、結果を再利用して自動的にスキャンを繰り返します。",
        "同時検出とマージしても、手動検出は更新され、1 つの CLI サブコマンドは最大 15 秒、ラウンド パフォーマンスは最大 60 秒、状態と時間を記録します。",
        "本バージョンでは、RC のプレビュー更新をアクティブに開始する必要があります。このバージョンでは、ログイン、モデルの権限または限度を確認せず、モデルを要求しません。",
      ],
      en: [
        "Hide CMD windows for startup/settings Agent probes and task CLI prechecks; explicit login interfaces remain visible.",
        "Show a native startup progress window first, then the main UI after checks and page loading. Reuse results without a second automatic scan.",
        "Coalesce concurrent scans but refresh on manual checks. Limit each CLI command to 15 seconds and the capability scan to a 60-second budget; log status and timing.",
        "Uses a full launcher update. Stable installs must opt into previews. Checks do not verify login, model access or quota and do not call a model.",
      ],
    },
  },
  {
    version: "0.1.1.post4",
    title: { zh: "0.1.1.post4 · 隐藏检测窗口与启动进度", ja: "0.1.1.1.post4 : 検出ウィンドウと起動プロセスを隠す", en: "0.1.1.post4 · Hidden probes and startup progress" },
    notes: {
      zh: [
        "隐藏启动、设置页 Agent 检测和任务 CLI 预检的 CMD 窗口，保留用户主动打开的登录界面。",
        "先显示原生启动进度小窗，逐项检测结束且主页面载入后再显示主界面；复用结果，不再自动重复扫描。",
        "并发检测合并，手动检测仍会刷新；单个 CLI 子命令最多 15 秒，整轮能力检测预算 60 秒，并记录状态与耗时。",
        "采用完整更新包同步冻结启动器修复；正式版默认只接收正式更新。检测不验证登录、模型权限或额度，也不请求模型。",
      ], ja: [
        "スタートアップ、設定ページ Agent 検出、タスク CLI プリフライトの CMD ウィンドウを非表示にし、ユーザーがアクティブに開いたログインインターフェイスを維持します。",
        "起動時のプログレスウィンドウをオンにし、メインページを読み込んだ後にメイン画面を表示し、結果を再利用して自動的にスキャンを繰り返します。",
        "同時検出とマージしても、手動検出は更新され、1 つの CLI サブコマンドは最大 15 秒、ラウンド パフォーマンスは最大 60 秒、状態と時間を記録します。",
        "完全な更新パッケージの同期凍結ランチャーで修正します。正式版では正規の更新のみを受信します。検出はログイン、モデルの権限または限度を検証せず、モデルを要求しません。",
      ],
      en: [
        "Hide CMD windows for startup/settings Agent probes and task CLI prechecks; explicit login interfaces remain visible.",
        "Show a native startup progress window first, then the main UI after checks and page loading. Reuse results without a second automatic scan.",
        "Coalesce concurrent scans but refresh on manual checks. Limit each CLI command to 15 seconds and the capability scan to a 60-second budget; log status and timing.",
        "A full update carries the frozen-launcher fixes; stable-only updates remain the default. Checks do not verify login, model access or quota and do not call a model.",
      ],
    },
  },
  {
    version: "0.1.2-rc.7.post8",
    title: { zh: "RC7.8 · 浏览器反馈与 WorkBuddy 快速流程", ja: "RC7.8 · ブラウザ フィードバックと WorkBuddy クイック プロセス", en: "RC7.8 · Browser feedback and WorkBuddy quick workflow" },
    notes: {
      zh: [
        "反馈页新建 GitHub Issue 统一使用系统默认浏览器，不再弹出应用内 GitHub 窗口；保留草稿、描述预填及本地脱敏诊断包，附件由用户检查后手动上传。",
        "Agent 自选安装路径新增系统文件和目录选择器；取消不清空，选择后校验，保存才固定使用。检测结果明确区分 CLI 就绪与尚未验证的登录、模型权限、额度。",
        "优化外观与音效设置的主题开关、音量条、键盘操作及窄窗口布局；默认音效启用、音量 50%。",
        "WorkBuddy 新增主动选择的快速流程，新建任务和批处理共用：纯文本效率模式、关闭联网调查和知识库处理；不改变所选模型、并发或窗口预算检查。",
        "设置底部可浏览任务日志，完成页显示真实字幕与日志位置；任务、批处理、下载完成提示音不为失败或跳过播放成功音效。",
        "本版采用完整更新包；正式版须开启预览更新才接收本 RC。快速配置减少额外流程，真实耗时尚未重跑对比。",
      ], ja: [
        "フィードバック ページの新しい GitHub Issue は、システムのデフォルトブラウザを統合して使用し、アプリ内の GitHub ウィンドウをポップアップしません。下書き、説明の事前登録、ローカルの脱感診断パッケージの添付ファイルは、ユーザーがチェックした後、手動でアップロードされます。",
        "Agent は選択したインストールパスでシステムファイルとディレクトリ選択子を追加しました。空白を省略し、[検証] を選択して、使用中を保存します。検出結果は、CLI 対応のログイン、モデルの許可、および確認されていない範囲を明確に区別します。",
        "外観とサウンドの設定を最適化するテーマスイッチ、ボリュームバー、キーボード操作、狭窓レイアウト; デフォルトのサウンド有効、音量 50%。",
        "WorkBuddy は、新規作成のタスクとバッチ処理の共有のためのアクティブな選択の迅速なプロセスを追加します:テキスト効率モード、インターネット調査のオフ、およびナレッジベース処理。選択したモデル、並行性、またはウィンドウの予算チェックは変更されません。",
        "作業ログをブラウズし、実際の字幕とログの場所をページに表示します。作業、バッチ処理、ダウンロード完了のプロンプトは失敗またはスキップ成功音にはなりません。",
        "このリリースでは、完全な更新パッケージが採用されています。この RC を受け取るには、プレビュー更新を有効にする必要があります。追加のプロセスをすばやく設定し、実際の時間を比較し直す必要がありません。",
      ],
      en: [
        "GitHub feedback opens in the system default browser instead of an embedded window. Drafts, prefilled summaries and local redacted diagnostic packages remain; review and upload attachments yourself.",
        "Agent paths use native file/folder pickers; cancel keeps the path and saving makes it persistent. CLI readiness is clearly distinct from unverified login, model access and quota.",
        "Theme-aware sound switches, volume controls, keyboard access and narrow-window layout. Sounds remain enabled at 50% volume by default.",
        "An opt-in WorkBuddy quick workflow is shared by tasks and batches: text/efficiency without web research or knowledge-base work. Model choice, concurrency and window budget checks stay unchanged.",
        "Browse task logs from Settings; completion views show real subtitle/log locations. Failure and skipped correction do not play success sounds.",
        "Uses a full update. Stable installs must opt into previews to receive this RC. The quick preset reduces extra work; real model timing has not been re-benchmarked.",
      ],
    },
  },
  {
    version: "0.1.1.post3",
    title: { zh: "0.1.1.post3 · 反馈、音效与 Agent 设置", ja: "0.1.1.1.post3 · フィードバック、サウンド、エージェントの設定", en: "0.1.1.post3 · Feedback, sounds and Agent settings" },
    notes: {
      zh: [
        "反馈页新建 GitHub Issue 统一使用系统默认浏览器，不再弹出应用内 GitHub 窗口；保留草稿、描述预填及本地脱敏诊断包，附件由用户检查后手动上传。",
        "Agent 自选安装路径新增系统文件和目录选择器；取消不清空，选择后校验，保存才固定使用。检测结果明确区分 CLI 就绪与尚未验证的登录、模型权限、额度。",
        "优化外观与音效设置的主题开关、音量条、键盘操作及窄窗口布局；默认音效启用、音量 50%。",
        "WorkBuddy 新增主动选择的快速流程，新建任务和批处理共用：纯文本效率模式、关闭联网调查和知识库处理；不改变所选模型、并发或窗口预算检查。",
        "设置底部可浏览任务日志，完成页显示真实字幕与日志位置；任务、批处理、下载完成提示音不为失败或跳过播放成功音效。",
        "正式版纳入此前 RC7.7 的反馈、音效和日志浏览功能；默认只接收正式更新，本版采用完整更新包。",
      ], ja: [
        "フィードバック ページの新しい GitHub Issue は、システムのデフォルトブラウザを統合して使用し、アプリ内の GitHub ウィンドウをポップアップしません。下書き、説明の事前登録、ローカルの脱感診断パッケージの添付ファイルは、ユーザーがチェックした後、手動でアップロードされます。",
        "Agent は選択したインストールパスでシステムファイルとディレクトリ選択子を追加しました。空白を省略し、[検証] を選択して、使用中を保存します。検出結果は、CLI 対応のログイン、モデルの許可、および確認されていない範囲を明確に区別します。",
        "外観とサウンドの設定を最適化するテーマスイッチ、ボリュームバー、キーボード操作、狭窓レイアウト; デフォルトのサウンド有効、音量 50%。",
        "WorkBuddy は、新規作成のタスクとバッチ処理の共有のためのアクティブな選択の迅速なプロセスを追加します:テキスト効率モード、インターネット調査のオフ、およびナレッジベース処理。選択したモデル、並行性、またはウィンドウの予算チェックは変更されません。",
        "作業ログをブラウズし、実際の字幕とログの場所をページに表示します。作業、バッチ処理、ダウンロード完了のプロンプトは失敗またはスキップ成功音にはなりません。",
        "RC7.7 のフィードバック、音声、およびログのブラウズに公式バージョンが組み込まれ、既定では正式アップデートのみが受け付けられ、このバージョンには完全な更新プログラム パッケージが適用されます。",
      ],
      en: [
        "GitHub feedback opens in the system default browser instead of an embedded window. Drafts, prefilled summaries and local redacted diagnostic packages remain; review and upload attachments yourself.",
        "Agent paths use native file/folder pickers; cancel keeps the path and saving makes it persistent. CLI readiness is clearly distinct from unverified login, model access and quota.",
        "Theme-aware sound switches, volume controls, keyboard access and narrow-window layout. Sounds remain enabled at 50% volume by default.",
        "An opt-in WorkBuddy quick workflow is shared by tasks and batches: text/efficiency without web research or knowledge-base work. Model choice, concurrency and window budget checks stay unchanged.",
        "Browse task logs from Settings; completion views show real subtitle/log locations. Failure and skipped correction do not play success sounds.",
        "Promotes RC7.7 feedback, sounds and log browsing to stable. Stable-only updates remain the default; this release uses a full update.",
      ],
    },
  },
  {
    version: "0.1.2-rc.7.post7",
    title: { zh: "RC7.7 · 启动修复、日志与反馈", ja: "RC7.7 - 修復、ログ、フィードバックの開始", en: "RC7.7 · Startup fixes, logs and feedback" },
    notes: {
      zh: [
        "修复 Numba JIT 缓存导致次日启动误报安装损坏，缓存迁出版本目录；源码缺失、篡改与链接仍严格校验。",
        "增加单实例与重复启动唤醒，改善 WorkBuddy 登录失效提示及官方客户端登录入口，修复单任务/批处理手动路由一致性。",
        "设置底部可查看任务日志；任务/批次完成显示结果与真实日志位置。",
        "外观中新增完成音效，默认启用、音量 50%；失败或跳过不播放成功音效。",
        "新增 GitHub Issues 反馈页与本机脱敏诊断包；附件须用户检查后手动上传，不自动发送凭据、媒体或字幕。",
        "须使用完整更新包以同步修复冻结启动器。无法启动的旧版请退出后覆盖安装，保留设置、任务与模型。",
      ], ja: [
        "Numba JIT キャッシュの修復により、インストールの誤検知による破損が翌日に開始され、バージョンカタログからキャッシュが移行され、ソースコードの欠落、改ざん、リンクのチェックが厳格になります。",
        "単一インスタンスと繰り返しブート ウェイク アップを追加して、WorkBuddy ログオンの無効化のヒントと公式クライアント ログイン エントリを改善し、単一タスク/バッチの手動ルートの一貫性を修復します。",
        "タスクログを表示するには、下に設定します。ジョブ/バッチは、結果と実際のログの場所を表示します。",
        "ディスプレイに完了したサウンドを追加しました。デフォルトでは 50%、音量は 50%、失敗またはスキップすると成功します。",
        "GitHub Issues フィードバックページとネイティブの脱感診断キットを追加しました。添付ファイルは、ユーザーが確認した後に手動でアップロードし、資格情報、メディア、字幕を自動的に送信しません。",
        "フルアップデートパッケージを使用して、フリーズランチャーを同期して修復する必要があります。起動できない古いバージョンはインストール後に上書きし、設定、タスク、モデルを保存してください。",
      ],
      en: [
        "Fixes false installation-damage reports from Numba JIT caches; moves caches outside version folders while preserving source integrity checks.",
        "Adds single-instance activation, WorkBuddy login repair guidance and consistent manual routing for tasks and batches.",
        "Browse task logs from Settings; completed tasks/batches show output and actual log locations.",
        "Completion sounds are enabled at 50% volume by default; failures and skipped correction do not play success sounds.",
        "GitHub Issues feedback with local redacted diagnostic ZIPs. Review and upload attachments yourself; credentials, media and subtitles are excluded.",
        "Requires a full launcher update. Exit and install in place if the previous version cannot start; settings, tasks and models are preserved.",
      ],
    },
  },
  {
    version: "0.1.1.post2",
    title: { zh: "0.1.1.post2 · 启动与路由修复", ja: "1.1.1.post2 - 起動とルートの修正", en: "0.1.1.post2 · Startup and routing fixes" },
    notes: {
      zh: ["修复 Numba 缓存完整性误报、重复启动冲突、WorkBuddy 登录失效分类及手动路由一致性；以完整包更新。"], ja: ["Numba キャッシュの整合性エラーの修正、再起動の競合の繰り返し、WorkBuddy のログオンの無効化、手動ルートの整合性が修正され、パッケージ全体が更新されます。"],
      en: ["Fixes Numba cache integrity false positives, repeated launches, WorkBuddy login classification and manual routing consistency; uses a full update."],
    },
  },
  {
    version: "0.1.2-rc.7.post6",
    title: { zh: "RC7.6 · 任务日志与启动兼容性", ja: "RC7.6 タスクログと起動互換性", en: "RC7.6 · Task logs and startup compatibility" },
    notes: {
      zh: [
        "任务日志逐行加入原始事件时间、毫秒与时区；单任务界面、落盘日志和批处理日志均保持中英文内容。",
        "修复“指定解释器”无法弹出文件选择器；失败提示直接显示在当前弹窗，取消选择不清空已检测的 Python。",
        "恢复和健康回退会校验启动器与任务引擎的兼容性，避免重装后新请求被旧 worker 拒绝；单任务和批处理使用同一活动版本。",
        "本版涉及冻结启动器，应用内升级须使用完整更新包；无法启动的旧安装可退出后覆盖安装，保留任务、设置与模型。",
      ], ja: [
        "タスクログは、元のイベント時間、ミリ秒、タイムゾーンに、シングルミッションインターフェース、ドロップログ、バッチログは英語のままです。",
        "「指定されたインタプリタ」がファイルセレクターをポップアップできない問題を修正し、確認された Python の空の検出をキャンセルするプロンプトが現在のポップアップウィンドウに直接表示されました。",
        "再インストール後に新しい要求が古いワーカーによって拒否されることを回避し、タスクとバッチが同じアクティブバージョンを使用するようにリコールおよびヘルスバックのチェックエンジンと互換性があります。",
        "このバージョンはランチャーのフリーズに対応しており、アプリ内アップグレードには完全な更新プログラムパッケージが必要です。起動できない古いインストールは、取り外し可能なインストールを上書きし、タスク、設定、モデルを保持します。",
      ],
      en: [
        "Every task log line includes the original event time, milliseconds and UTC offset, preserving multilingual text in the UI and single/batch files.",
        "Fixes the Python file picker and shows selection errors inside its modal; cancelling keeps the detected interpreter.",
        "Recovery and health rollback validate launcher/worker compatibility so reinstalls cannot route new requests to an old worker. Tasks and batches share the active version.",
        "This release changes the frozen launcher and requires a full update. Unbootable installs can be repaired in place without clearing tasks, settings or models.",
      ],
    },
  },
  {
    version: "0.1.1.post1",
    title: { zh: "0.1.1.post1 · 首个正式版热修", ja: "0.1.1.1.post1 · 初の正規版ホットリペア", en: "0.1.1.post1 · First stable hotfix" },
    notes: {
      zh: [
        "包含 RC7.6 的同一批修复：任务与批处理日志逐行加入时间戳，修复 Python 解释器选择弹窗。",
        "防止重装与恢复后新启动器调用旧任务引擎；保留字节码缓存完整性误报、更新回滚和系统日志入口的修复。",
        "正式版用户无需开启预览更新即可收到本版；使用完整更新包，保留任务、设置与模型。",
      ], ja: [
        "RC7.6 と同じ修正セットが含まれています: タスクとバッチログをタイムスタンプに追加し、Python インタプリタがポップアップを選択していることを確認します。",
        "再インストールとリカバリ後の新しいランチャーが古いタスクエンジンを呼び出さないようにし、バイトコードキャッシュの完全性が誤検知、更新ロールバック、およびシステムログのエントリの修正を保持します。",
        "正式版ユーザーはプレビュー更新を開かずにこの版を受け取ることができます。完全な更新パッケージを使用し、タスク、設定、およびモデルを保持できます。",
      ],
      en: [
        "Includes the same fixes as RC7.6: per-line task/batch timestamps and the Python interpreter picker.",
        "Prevents launcher/worker mismatches after reinstall or recovery, retaining bytecode integrity, update rollback and System Logs fixes.",
        "Stable users receive this hotfix without opting into previews. The full update preserves tasks, settings and models.",
      ],
    },
  },
  {
    version: "0.1.2-rc.7.post5",
    title: { zh: "RC7.5 · 更新回滚修复", ja: "RC7.5 · 修復を更新", en: "RC7.5 · Update rollback fix" },
    notes: {
      zh: [
        "修复 Python 字节码缓存触发误报，导致健康确认失败、更新后反复回到旧版的问题。",
        "修复更新说明被挤成窄列，并在设置底部提供系统日志路径与打开位置。",
        "正式版仅在主动开启预览更新后接收本 RC；旧 RC 可继续在应用内更新。",
      ], ja: [
        "Python バイトコードキャッシュのエラーが発生し、健康確認が失敗し、更新後に古いバージョンに戻るという問題を修正しました。",
        "更新プログラムの説明は狭い列に押しつぶされ、設定の下部にシステムログパスと開いた場所を提供します。",
        "公式リリースでは、プレビュー更新をアクティブに開始した後にのみ、この RC を受信し、古い RC は引き続きアプリ内で更新することができます。",
      ],
      en: [
        "Fixes Python bytecode caches incorrectly failing the post-update health check and rolling the app back.",
        "Fixes the narrow update-notes layout and adds a System Logs location at the bottom of Settings.",
        "Stable installs receive this RC only when preview updates are enabled; existing RC installs can update in-app.",
      ],
    },
  },
  {
    version: "0.1.1",
    title: { zh: "0.1.1 · 首个正式版", ja: "1.1 初の正式版", en: "0.1.1 · First stable release" },
    notes: {
      zh: [
        "魔理沙与八奈见杏菜主题以浅色为主，并保留各自的角色配色。",
        "RC7.4 用户可在应用内升级到正式版；旧 RC 请先升级到 RC7.4。",
        "正式版默认只接收正式版更新，可在设置中选择接收更高版本的 RC。",
      ], ja: [
        "魔理沙と八奈見杏菜は明るい色がテーマで、それぞれキャラクターカラーを保持している。",
        "RC7.4 ユーザーはアプリ内から正式版にアップグレードできますが、古い RC の場合は、まず RC7.4にアップグレードしてください。",
        "正式版は正式版のみの更新を受け取り、RC の上位バージョンを受け取るように設定を選択できます。",
      ],
      en: [
        "Marisa and Yanami use light-first character palettes.",
        "RC7.4 installs can update in-app to stable; older RC builds should update to RC7.4 first.",
        "Stable installs receive stable updates by default; newer RC releases are opt-in in Settings.",
      ],
    },
  },
  {
    version: "0.1.0-rc.7.post4",
    title: { zh: "RC7.4 · 正式版更新过渡", ja: "RC7.4 - 正式版の更新", en: "RC7.4 · Stable-update bridge" },
    notes: {
      zh: [
        "更新器现在可从 RC 发现并安装更高版本的正式版；切换通道时使用完整更新包。",
        "正式版默认只接收正式更新，可在设置中主动开启预览版；RC 用户默认也接收更新的 RC。",
        "魔理沙与八奈见杏菜主题改为浅色基底，并调整按钮与文字对比度。",
      ], ja: [
        "更新プログラムは RC から公式バージョンを検出してインストールできるようになり、チャンネルを切り替える際に完全な更新プログラム パッケージが使用されます。",
        "正式版は公式な更新プログラムのみを受信し、RC ユーザーは既定で更新の RC も受信します。",
        "魔理沙と八奈見杏菜のテーマを淡い基底に変更し、ボタンと文字のコントラストを調整する。",
      ],
      en: [
        "The updater can now move from an RC to a newer stable release using the full package.",
        "Stable installs default to stable-only updates; preview releases are opt-in, while RC installs also receive newer RCs by default.",
        "Marisa and Yanami now use light-first palettes with readable controls and text.",
      ],
    },
  },
  {
    version: "0.1.0-rc.7.post3",
    title: { zh: "RC7.3 · Agent 路径与状态", ja: "RC7.3 : Agent のパスと状態", en: "RC7.3 · Agent paths and status" },
    notes: {
      zh: [
        "本地 Agent 就绪检测会预填发现的 CLI 路径；自选路径列表默认收起，仍需手动保存。",
        "左下角分别显示翻译与本地 Agent 就绪状态，不再把 Agent 可用误写成 Gemini 已连接。",
        "输出名称提示默认生成原文件名.srt；若同名字幕不能安全覆盖，仍会使用带后缀的文件名。",
        "RC7.3 修改了启动器中的探测接口，应用内更新使用完整包。",
      ], ja: [
        "ローカル Agent のプロビジョニングされた CLI パスは、既定では、選択したパスのリストを閉じても手動で保存する必要があります。",
        "左下隅には、それぞれ翻訳とローカルの Agent が対応している状態が表示され、エージェントを Gemini と間違えて接続した状態で使用できなくなりました。",
        "出力名には、デフォルトで元のファイル名.srt が生成され、同じ名前の字幕が安全に上書きされない場合でも、サフィックス付きファイル名が使用されます。",
        "RC7.3 ではランチャー内のプローブインターフェースが変更され、アプリケーション内ではパッケージ全体を使用するように更新されました。",
      ],
      en: [
        "Readiness checks prefill discovered CLI paths; the custom path list starts collapsed and still requires explicit save.",
        "The sidebar separates translation and local Agent readiness instead of labeling Agent availability as a Gemini connection.",
        "The output name hints at original filename.srt; name collisions still use a safe suffix.",
        "RC7.3 updates the launcher probe interface, so in-app updates use the full package.",
      ],
    },
  },
  {
    version: "0.1.0-rc.7.post2",
    title: { zh: "RC7.2 · 任务路由与操作体验", ja: "RC7.2 - タスクのルーティングと操作経験", en: "RC7.2 · Task routing and usability" },
    notes: {
      zh: [
        "新建任务与批处理均可指定某个本地 Agent；连接异常可继续尝试后续模型候选。",
        "历史记录可长按删除记录（不删除字幕文件），失败任务可直接返回新建任务。",
        "缺少 API 密钥时直接定位输入框；支持为各本地 Agent 指定安装路径。",
        "RC7.2 涉及启动器桥接改动，应用内更新使用完整包。",
      ], ja: [
        "新しいタスクとバッチは、ローカルのエージェントを指定し、接続例外は、後続のモデル候補の試行を継続できます。",
        "履歴は、削除したレコード(字幕ファイルは削除されません)を長押しし、失敗して新しいタスクに直接戻すことができます。",
        "API キーが見つからない場合は、直接入力ボックスを配置し、各ローカル エージェントのインストールパスを指定します。",
        "RC7.2 はランチャーのブリッジ変更を伴い、アプリケーション内で更新され、フルパッケージが使用されます。",
      ],
      en: [
        "Select a specific local Agent in tasks and batches; retry later model candidates after connection failures.",
        "Long-press to delete history records without deleting subtitles, and return directly to a new task after failure.",
        "Focus the missing API key field and configure custom installation paths for local Agents.",
        "RC7.2 updates the launcher bridge, so in-app updates use the full package.",
      ],
    },
  },
  {
    version: "0.1.0-rc.7.post1",
    title: { zh: "RC7.1 · 更新与任务可靠性", ja: "RC7.1 - 更新とタスクの信頼性", en: "RC7.1 · Update and task reliability" },
    notes: {
      zh: [
        "修复纯文本 Agent 的实际媒体路由，支持手动指定非标准位置的 DSH，并区分可启动检测与真实任务成功。",
        "只在纠错模型调用失败时保留原始字幕；保护同名及用户手改字幕不被覆盖。",
        "显示真实阶段进度与模型来源，启动验证应用文件完整性并在损坏时尝试回退。",
        "RC7.1 涉及启动器改动，从 RC7 更新使用完整包；仍可在应用内下载更新。",
      ], ja: [
        "プレーンテキスト Agent の実際のメディア ルートを修正し、非標準位置の DSH を手動で指定し、検出と実際のタスクの成功を区別します。",
        "誤り訂正モデルの呼び出しが失敗した場合にのみオリジナルの字幕を保持し、同じ名前およびユーザーを上書きしないようにします。",
        "実際のステージの進行状況とモデルのソースを表示し、アプリケーションのファイルの整合性を検証し、破損したときにフォールバックを試みます。",
        "RC7.1 にはランチャーの変更が含まれ、RC7 から完全なパッケージが更新され、アプリ内から更新がダウンロードできるようになりました。",
      ],
      en: [
        "Corrected effective media routing for text-only Agents, added explicit DSH paths, and separated launch checks from real task success.",
        "Only fall back to raw subtitles for correction-model failures; protect edited and same-name subtitles.",
        "Show real stage progress and model source; validate app files on startup and recover a complete prior version.",
        "RC7.1 changes the launcher, so RC7 updates use the full in-app package.",
      ],
    },
  },
  {
    version: "0.1.0-rc.7",
    title: { zh: "RC7 · Agent 路由与安全修复", ja: "RC7 - Agent ルーティングとセキュリティ修正", en: "RC7 · Agent routing and safety" },
    notes: {
      zh: [
        "按上游质量下限筛选 Agent 与 API 纠错候选，补回 Claude Code、Codex 等本地 Agent。",
        "改进生产模式安全边界，并修复模型顺序与测试覆盖。",
      ], ja: [
        "上流の品質の下限で Agent と API の候補をフィルタして、Claude Code や Codex などのローカル Agent を修復します。",
        "生産モードの安全境界を改善し、モデルの順序とテストのカバレッジを修復します。",
      ],
      en: [
        "Selected Agent and API correction targets using upstream quality floors, restoring local Claude Code and Codex candidates.",
        "Improved production-mode boundaries, model ordering, and test coverage.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post10",
    title: { zh: "RC6.10 · 任务恢复与日志", ja: "RC6.10 - タスクの回復とログ", en: "RC6.10 · Task recovery and logs" },
    notes: {
      zh: [
        "新建任务和批处理可选 API、Agent 或自动来源；本地 Agent 按顺序尝试，失败原因写入日志。",
        "RC6.10 补丁修正自动/API 模型组：搜索专用模型不再阻止纠错翻译启动；已安装旧版 RC6.10 需手动覆盖。",
        "所有 Agent 均不可用时保留原始字幕并标记纠错翻译已跳过；字幕已生成后知识库更新失败不再丢失成品。",
        "任务日志可完整导出并打开保存位置；处理中切换页面可看到右下角进度提示，改善中英文日志显示。",
        "精简 Hugging Face 模型下载警告，保留真实下载错误和可选的鉴权提示。",
      ], ja: [
        "新しいタスクとバッチオプションの API、エージェント、または自動ソースが作成され、ローカル エージェントが順番に試行され、失敗の原因がログに書き込まれます。",
        "RC6.10 パッチ修正自動/API モデル グループ: 検索専用モデルでは、翻訳の起動を妨げず、RC6.10 の古いバージョンがインストールされている場合は手動で上書きする必要があります。",
        "すべての Agent が使用できない場合、元の字幕が保持され、翻訳の誤りがスキップされ、サポートベースの更新が生成され、製品が失われることはありませんでした。",
        "タスクログは完全にエクスポートされ、保存場所が開きます。ページの切り替え処理中に、右下隅の進捗状況が表示され、英語の英文のログの表示が改善されます。",
        "Hugging Face モデルのダウンロードに関する警告をシンプルにし、実際のダウンロードエラーとオプションの認証プロンプトを保持します。",
      ],
      en: [
        "Choose API, Agent, or automatic routing for tasks and batches; local Agents are tried in order with failures logged.",
        "RC6.10 patch: exclude search-only models from correction routing; existing RC6.10 installs need a manual overwrite.",
        "Keep raw subtitles and mark correction skipped if every Agent is unavailable; a later knowledge-update failure no longer discards generated subtitles.",
        "Export the complete task log and open its location; see background task progress and improved multilingual logs.",
        "Clarified Hugging Face download warnings while preserving real errors and optional authentication guidance.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post9",
    title: { zh: "RC6.9 · 模型下载线路恢复", ja: "RC6.9 · モデルのダウンロードラインの回復", en: "RC6.9 · Model download route recovery" },
    notes: {
      zh: [
        "模型下载代理连接失败时尝试其他可用线路，自动选择官方源失败时可尝试内置国内镜像。",
        "普通任务不再继承已失效的代理地址；下载失败时提示检查代理或切换网络。",
      ], ja: [
        "モデルのダウンロードプロキシ接続が失敗したときに他の利用可能な回線を試すと、公式のソースが失敗したときに自動で内部イメージを作成できます。",
        "通常のタスクは、無効になったプロキシアドレスを継承することはなく、ダウンロードに失敗した場合は、プロキシの確認やネットワークの切り替えが求められます。",
      ],
      en: [
        "Retry model downloads on another route when the proxy connection fails, with a built-in mainland mirror fallback after automatic official-source transport failures.",
        "Avoid inheriting stale proxy addresses in normal tasks and explain when to check the proxy or switch networks.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post8",
    title: { zh: "RC6.8 · 深色模式与模型下载", ja: "RC6.8 - ダークモードとモデルのダウンロード", en: "RC6.8 · Dark mode and model downloads" },
    notes: {
      zh: [
        "统一深色界面的背景、卡片、状态标签和安装日志，保持浅色模式不变。",
        "模型下载和任务运行可直接通过 SOCKS 代理，无需重装 AI 运行环境。",
      ], ja: [
        "統合された暗いインターフェースの背景、カード、ステータスラベル、およびインストールログは、ライトモードのままです。",
        "モデルのダウンロードとタスクの実行は、AI 実行環境を再インストールすることなく SOCKS プロキシを介して直接行うことができます。",
      ],
      en: [
        "Unified dark surfaces, status badges, and installation logs without changing light mode.",
        "Model downloads and tasks can use SOCKS proxies without rebuilding the AI runtime.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post7",
    title: { zh: "RC6.7 · 启动稳定性", ja: "RC6.7 安定性の起動", en: "RC6.7 · Startup stability" },
    notes: {
      zh: [
        "本地 Agent 扫描遇到不可访问的路径时继续启动应用。",
        "修复部分 Windows 设备的 WinError 448 启动异常。",
      ], ja: [
        "オンプレミスの Agent は、アクセスできないパスに遭遇したときにアプリの起動を続行します。",
        "Windows デバイスの一部で WinError 448 の起動例外を修正しました。",
      ],
      en: [
        "Keep starting when local Agent discovery finds an inaccessible path.",
        "Fixed the WinError 448 startup failure on affected Windows systems.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post6",
    title: { zh: "RC6.6 · 更新发现修复", ja: "RC6.6 - アップデートの修正", en: "RC6.6 · Update discovery fix" },
    notes: {
      zh: [
        "GitHub 发布列表缺少附件时，继续查询该版本的独立附件接口。",
        "保留签名清单、版本匹配与下载包 SHA-256 校验。",
      ], ja: [
        "GitHub 配布リストに添付ファイルが含まれていない場合は、そのバージョンの独立した添付ファイルインターフェイスを引き続きクエリします。",
        "署名リスト、バージョンマッチ、ダウンロード パック SHA-256 の検証を保持。",
      ],
      en: [
        "Query a release's asset endpoint when GitHub omits assets from the releases list.",
        "Keep signed-manifest, version, and package SHA-256 verification intact.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post5",
    title: { zh: "RC6.5 · 本地依赖安装修复", ja: "RC6.5 - ローカル依存インストールの修復", en: "RC6.5 · Local dependency installation fixes" },
    notes: {
      zh: [
        "修复已校验的手动下载 wheel 无法安装的问题。",
        "uv 缓存目录缺失时仅清理出错依赖并重试；资源页只保留完整安装日志。",
      ], ja: [
        "wheel がインストールされないという、確認済みの手動ダウンロードの問題を修正します。",
        "uv キャッシュ ディレクトリが存在しない場合、エラーの依存関係をクリーンアップして再試行します。リソース ページは完全なインストールログのみを保持します。",
      ],
      en: [
        "Fixed installation of verified, manually downloaded wheels.",
        "Retry a missing uv cache entry per package and keep one complete installation log.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post4",
    title: { zh: "RC6.4 · 下载线路与安装恢复", ja: "RC6.4 - ダウンロード線とインストールの復元", en: "RC6.4 · Download routes and installation recovery" },
    notes: {
      zh: [
        "升级 uv 并改善大文件断点传输、官方源与国内镜像测速及线路回退。",
        "修复国内锁文件名称兼容性，并在资源页提供可展开的安装日志。",
      ], ja: [
        "uv をアップグレードし、大きなファイルのブレークポイント転送、公式ソース、国内イメージの速度測定および回線バックバックを改善します。",
        "国内ロックファイルの名前の互換性を修正し、リソースページに展開可能なインストールログを提供します。",
      ],
      en: [
        "Updated uv and improved large-download resumption, source probes, and route fallback.",
        "Fixed lockfile naming compatibility and added expandable installation logs.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post3",
    title: { zh: "RC6.3 · 依赖安装恢复", ja: "RC6.3 · 依存性インストールの復元", en: "RC6.3 · Dependency installation recovery" },
    notes: {
      zh: [
        "延长依赖下载的超时和重试，并在失败时提供准确的依赖链接与日志。",
        "支持从缓存复用手动下载且通过 SHA-256 校验的 wheel。",
        "整理资源目录按钮及应用更新操作的布局。",
      ], ja: [
        "ダウンロード依存のタイムアウトと再試行を延長し、失敗時に正確な依存リンクとログを提供します。",
        "手動でキャッシュからダウンロードし、SHA-256 で検証した wheel のサポート。",
        "リソースディレクトリボタンを整理し、更新操作のレイアウトを適用します。",
      ],
      en: [
        "Extended dependency download timeouts and retries with exact failure links and logs.",
        "Allowed verified, manually downloaded wheels to be reused from the cache.",
        "Refined resource folder controls and update action placement.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post2",
    title: { zh: "RC6.2 · 下载线路切换", ja: "RC6.2 - ダウンロード回線の切り替え", en: "RC6.2 · Download route selection" },
    notes: {
      zh: [
        "资源页可查看并切换自动、国内镜像与官方源下载线路。",
        "重新选择自动时立即探测网络，失败后可切换线路重试。",
      ], ja: [
        "リソースページでは、自動、国内イメージ、公式ダウンロードルートを表示および切り替えることができます。",
        "自動でネットワークをすぐに検出し、失敗したら回線を切り替えて再試行します。",
      ],
      en: [
        "Added visible automatic, mainland-mirror, and official-source download routes.",
        "Re-probed the network when reselecting automatic and allowed route switching after failures.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6.post1",
    title: { zh: "RC6.1 · 更新恢复与模型可用性", ja: "RC6.1 - 回復とモデルの可用性の更新", en: "RC6.1 · Update recovery and model availability" },
    notes: {
      zh: [
        "完整更新增加进度标记、完整性核验、自动回退和可靠的失败回滚。",
        "增强本地 Agent 检测，并让检测结果真正进入单任务、批处理和知识库流程。",
        "补充 API 密钥获取教程，保存后立即刷新模型可用状态。",
      ], ja: [
        "完全な更新では、進行状況フラグ、完全性検証、自動巻き戻し、信頼性の高い失敗ロールバックが追加されます。",
        "オンプレミスの Agent 検出を強化し、検出結果を単一のタスク、バッチ処理、およびナレッジベースプロセスに実際に取り込みます。",
        "API キーの取得チュートリアルを補完し、保存後すぐに利用可能なモデルの状態を更新します。",
      ],
      en: [
        "Added update markers, integrity checks, automatic fallback, and reliable rollback.",
        "Expanded local Agent discovery and connected detected commands to every task flow.",
        "Added API-key guides and immediate model-availability refresh after saving credentials.",
      ],
    },
  },
  {
    version: "0.1.0-rc.6",
    title: { zh: "RC6 · 界面反馈与更新进度", ja: "RC6 - インターフェースのフィードバックと更新の進捗状況", en: "RC6 · Interface feedback and update progress" },
    notes: {
      zh: [
        "统一主题色焦点样式，并为完成操作增加右下角成功提示。",
        "把应用更新下载改为跨页面保留的圆形进度提示。",
        "让页签文字平滑淡入淡出，并统一受界面动画设置控制。",
      ], ja: [
        "テーマカラーフォーカススタイルを統一し、右下隅の操作を完了するためのヒントを追加します。",
        "アプリの更新のダウンロードをページ間で保存する円の進行状況プロンプトに切り替えます。",
        "ページ署名テキストをフェードアウトし、インターフェースアニメーションの設定によって統一します。",
      ],
      en: [
        "Unified themed focus styles and added bottom-right success notifications.",
        "Moved update downloads into a circular progress indicator that survives page changes.",
        "Smoothed tab-label transitions under the shared interface-motion preference.",
      ],
    },
  },
  {
    version: "0.1.0-rc.5.post4",
    title: { zh: "RC5.4 · Python 准备与更新公告", ja: "RC5.4 - Python の準備と更新のお知らせ", en: "RC5.4 · Python setup and update announcements" },
    notes: {
      zh: [
        "将 Python 发现改为有进度、有超时且可跳过的准备流程，并支持即时指定解释器。",
        "规避私有 Python 安装中的 Windows 装入点错误，同时保持依赖环境隔离。",
        "新增可关闭的启动更新公告，并按需加载历史更新内容。",
      ], ja: [
        "Python 発見を進行状況、タイムアウト、スキップ可能な準備プロセスに変更し、インタプリタの即時指定をサポートします。",
        "プライベート Python インストールでの Windows のロードポイントのエラーを回避すると同時に、環境に依存して分離します。",
        "シャットダウン可能な更新通知を追加し、必要に応じて履歴を更新します。",
      ],
      en: [
        "Made Python discovery bounded, visible, skippable, and immediately configurable.",
        "Avoided the Windows mount-point failure while keeping managed dependencies isolated.",
        "Added dismissible update announcements with on-demand release history.",
      ],
    },
  },
  {
    version: "0.1.0-rc.5.post3",
    title: { zh: "RC5.3 · 运行环境与任务流程修复", ja: "RC5.3 運用環境とタスク プロセスの修復", en: "RC5.3 · Runtime and task-flow fixes" },
    notes: {
      zh: [
        "补齐 PATH、py 启动器和常见目录中的 Python 3.12 发现，并允许手动指定解释器。",
        "修复弹窗随滚动容器偏移、诊断状态误判和模型实际目录显示不准。",
        "新增翻译字幕输出档位，并修复任务完成后无法从侧栏新建任务。",
      ], ja: [
        "PATH、py 起動器、および一般的なディレクトリの Python 3.12 検出を補完し、手動でインタプリタを指定できるようにします。",
        "弾丸窓はスクロールコンテナのオフセット、診断エラー、モデルの実際のカタログに表示されません。",
        "翻訳字幕の出力ファイルを追加し、タスクの修復が完了した後、サイドバーから新しいタスクを作成することはできません。",
      ],
      en: [
        "Expanded Python 3.12 discovery and added manual interpreter selection.",
        "Fixed off-screen dialogs, diagnostic severity, and effective model paths.",
        "Added translated-subtitle output and restored New Task after completion.",
      ],
    },
  },
  {
    version: "0.1.0-rc.5.post2",
    title: { zh: "RC5.2 · 界面交互统一", ja: "RC5.2 · インターフェイスの相互対話の統一", en: "RC5.2 · Consistent interface interactions" },
    notes: {
      zh: [
        "统一输入框、下拉菜单和知识库表单的圆角及交互状态。",
        "为任务、批处理、知识库和主题切换加入可关闭的主题色过渡。",
        "恢复在线更新清单，并遵循系统的减少动态效果设置。",
      ], ja: [
        "入力ボックス、ドロップダウンメニュー、およびナレッジベースフォームの角と対話状態を統一します。",
        "タスク、バッチ処理、ナレッジベース、およびテーマの切り替え用に、閉じられたテーマカラーの移行を追加します。",
        "オンライン更新マニフェストを復元し、システムの動的効果の削減設定に従います。",
      ],
      en: [
        "Unified rounded inputs, menus, and knowledge forms.",
        "Added theme-coloured transitions controlled by the interface-motion switch.",
        "Restored online manifests and respected reduced-motion preferences.",
      ],
    },
  },
  {
    version: "0.1.0-rc.5.post1",
    title: { zh: "RC5.1 · 更新网络容错", ja: "RC5.1 - ネットワークの耐障害性の更新", en: "RC5.1 · Resilient update networking" },
    notes: {
      zh: [
        "代理返回限流、认证失败或临时错误时自动尝试其他线路和直连。",
        "更新检查失败时给出切换网络或暂时关闭代理的建议，并写入会话日志。",
      ], ja: [
        "プロキシは、ストリーム制限、認証失敗、または一時的なエラー時に、他の回線とダイレクト接続を自動的に試行します。",
        "チェックの失敗時にネットワークを切り替えたり、エージェントを一時的にシャットダウンしたりしてセッションログに書き込んだりするための推奨事項を更新します。",
      ],
      en: [
        "Retried update checks over alternate routes and direct access after proxy failures.",
        "Added actionable network guidance and session-log diagnostics.",
      ],
    },
  },
  {
    version: "0.1.0-rc.5",
    title: { zh: "RC5 · 更新、卸载与首次启动修复", ja: "RC5 アップデート、アンマウント、初回起動の修正", en: "RC5 · Update, uninstall, and first-run fixes" },
    notes: {
      zh: [
        "修复立即重启、卸载时关闭进程、首次安装浅色主题和知识库假加载状态。",
        "完整更新器开始保留 Windows 卸载器，为后续应用内更新恢复安全基础。",
      ], ja: [
        "直ちに再起動、アンインストール時にプロセスを閉じ、明るい色のテーマとナレッジベースで偽の読み込み状態を初めてインストールします。",
        "完全な更新プログラムは、その後のアプリ内更新のためのセキュリティベースを回復するために、Windows のアンインストーラーの維持を開始します。",
      ],
      en: [
        "Fixed restart-now, process shutdown on uninstall, the light first-run theme, and stale knowledge loading.",
        "Full updates began preserving the Windows uninstaller for safe future in-app updates.",
      ],
    },
  },
  {
    version: "0.1.0-rc.4",
    title: { zh: "RC4 · 状态与错误反馈", ja: "RC4 状態とエラー フィードバック", en: "RC4 · State and error feedback" },
    notes: {
      zh: [
        "增加任务启动前的联网检索与模型路由校验。",
        "任务历史和资源状态自动刷新，界面显示简洁错误并保留完整日志。",
        "新安装默认使用 Yanami Sub 产品目录。",
      ], ja: [
        "タスクの起動前にネットワーク検索とモデル ルーティング チェックを増加します。",
        "タスク履歴とリソースの状態を自動的に更新し、シンプルなエラーを表示し、完全なログを保持します。",
        "新しくインストールされた Yanami Sub 製品カタログ。",
      ],
      en: [
        "Validated research and model routing before a task starts.",
        "Refreshed task and resource state live while keeping full errors in logs.",
        "New installs adopted the Yanami Sub product directory.",
      ],
    },
  },
  {
    version: "0.1.0-rc.3",
    title: { zh: "RC3 · Yanami Sub 迁移预览", ja: "RC3 · Yanami Sub 移行プレビュー", en: "RC3 · Yanami Sub migration preview" },
    notes: {
      zh: [
        "项目、可执行文件、安装器和更新资产统一改名为 Yanami Sub。",
        "固定 FineSub v0.5.1，加入中文安装器、多资源并行下载、本地复用和 TUNA 镜像。",
        "完善批处理、路由、知识库、诊断和中文使用文档。",
      ], ja: [
        "プロジェクト、実行可能ファイル、インストーラ、および更新資産の統一は Yanami Sub に変更されました。",
        "固定 FineSub v0.5.1 で、中国語インストーラ、マルチリソース同時ダウンロード、ローカル再利用、および TUNA イメージを追加できます。",
        "バッチ処理、ルーティング、ナレッジベース、診断、中国語の使用に関するドキュメントを充実させます。",
      ],
      en: [
        "Renamed the product, executable, installer, and update assets to Yanami Sub.",
        "Pinned FineSub v0.5.1 and added parallel downloads, local reuse, and the TUNA mirror.",
        "Expanded batch, routing, knowledge, diagnostics, and Chinese documentation.",
      ],
    },
  },
] as const;


export function updateHistoryFor(language: Language): Array<{
  version: string;
  title: string;
  notes: readonly string[];
}> {
  return UPDATE_HISTORY.map((entry) => ({
    version: entry.version,
    title: entry.title[language],
    notes: entry.notes[language],
  }));
}
