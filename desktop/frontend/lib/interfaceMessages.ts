import type { Language } from "./translations";

// Match complete application messages only. Never translate paths, model output or tracebacks.
const messages: Record<string, [string, string]> = {
  "请先等待视频导出结束。": ["Wait for video export to finish.", "動画の書き出しが完了するまでお待ちください。"],
  "正在检查运行环境": ["Checking the runtime", "実行環境を確認中"],
  "正在处理": ["Processing", "処理中"],
  "已有结果，跳过": ["Using existing results", "既存の結果を再利用します"],
  "字幕处理完成": ["Subtitles ready", "字幕の処理が完了しました"],
  "字幕任务失败。": ["Subtitle task failed.", "字幕タスクに失敗しました。"],
  "任务已取消": ["Task cancelled", "タスクをキャンセルしました"],
  "请输入 YouTube @账号或频道链接": ["Enter a YouTube handle or channel URL", "YouTube のハンドルまたはチャンネル URL を入力してください"],
  "请选择字幕语言": ["Choose subtitle languages", "字幕の言語を選択してください"],
  "请先订阅频道": ["Subscribe to the channel first", "先にチャンネルを登録してください"],
  "没有匹配语言的字幕": ["No captions in the selected languages", "選択した言語の字幕がありません"],
  "桌面桥接不可用。": ["Desktop bridge unavailable.", "デスクトップとの接続を利用できません。"],
  "桌面桥接连接超时。": ["Timed out connecting to the desktop app.", "デスクトップとの接続がタイムアウトしました。"],
  "没有找到该任务。": ["Task not found.", "タスクが見つかりません。"],
  "没有找到该批次。": ["Batch not found.", "一括処理が見つかりません。"],
  "没有找到资源下载任务。": ["Download not found.", "ダウンロードが見つかりません。"],
  "已有批处理正在运行。": ["A batch is already running.", "一括処理が実行中です。"],
  "已有字幕任务正在运行。": ["A subtitle task is already running.", "字幕タスクが実行中です。"],
  "需要确认后才能清理。": ["Confirm before cleaning up.", "削除する前に確認してください。"],
  "设置无效。": ["Invalid preferences.", "設定が無効です。"],
  "设置值无效。": ["Invalid setting.", "設定値が無効です。"],
  "任务参数无效。": ["Invalid task settings.", "タスクの設定が無効です。"],
  "批处理参数无效。": ["Invalid batch settings.", "一括処理の設定が無効です。"],
  "操作失败，请稍后重试。": ["Operation failed. Try again later.", "操作に失敗しました。しばらくしてから再試行してください。"],
  "操作失败，请查看应用日志后重试。": ["Check the application log and try again.", "アプリのログを確認して再試行してください。"],
  "请先导出日志。": ["Export the logs first.", "先にログをエクスポートしてください。"],
  "系统托盘尚未初始化。": ["The system tray is not ready.", "システムトレイの準備ができていません。"],
  "窗口尚未初始化。": ["The window is not ready.", "ウィンドウの準備ができていません。"],
  "当前窗口无法打开文件选择器。": ["File picker unavailable.", "ファイル選択画面を開けません。"],
  "当前窗口无法打开目录选择器。": ["Folder picker unavailable.", "フォルダー選択画面を開けません。"],
  "字幕选择窗口不可用": ["Subtitle picker unavailable.", "字幕の選択画面を開けません。"],
  "知识库运行环境尚未就绪，请先在“资源”中完成配置。": ["Finish setting up the knowledge runtime in Resources.", "リソースでナレッジベースの実行環境を設定してください。"],
  "无效的字幕选项": ["Invalid subtitle choice.", "字幕の選択が無効です。"],
  "请选择输入文件": ["Select a source.", "入力ファイルを選択してください。"],
  "无法打开保存窗口": ["Save dialog unavailable.", "保存画面を開けません。"],
  "读取视频或字幕超时，请稍后重试": ["Video or subtitle request timed out. Try again later.", "動画または字幕の読み込みがタイムアウトしました。再試行してください。"],
  "文件不能超过 2 MiB": ["File size limit: 2 MiB.", "ファイルの上限は 2 MiB です。"],
  "请将文件保存为 UTF-8": ["Save the file as UTF-8.", "UTF-8 で保存してください。"],
  "请选择目标知识条目": ["Select a target entry.", "対象の項目を選択してください。"],
  "请先生成并审阅这次报告": ["Generate and review the report first.", "先にレポートを作成し、内容を確認してください。"],
  "请先确认安装独立环境": ["Confirm installation first.", "先に専用環境のインストールを確認してください。"],
  "请先确认安装 CLI。": ["Confirm CLI installation first.", "先に CLI のインストールを確認してください。"],
  "无法打开默认浏览器": ["Could not open the default browser.", "既定のブラウザーを開けません。"],
};

export function interfaceMessage(message: string, language: Language) {
  const key = message.split(" / ", 1)[0];
  if (Object.hasOwn(messages, key)) {
    if (language === "zh") return key;
    return messages[key][language === "ja" ? 1 : 0];
  }
  if (language === "zh") return message;
  const missing = /^桌面桥接缺少方法：([a-z0-9_]+)$/.exec(message);
  if (missing) return language === "ja" ? `デスクトップ側の機能がありません：${missing[1]}` : `Missing desktop bridge method: ${missing[1]}`;
  return message;
}

export function currentLanguage(): Language {
  const lang = typeof document === "undefined" ? "" : document.documentElement.lang;
  return lang === "ja" || lang === "en" ? lang : "zh";
}
