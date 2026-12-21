## Yanami Sub 0.3.5 正式版

**从 0.3.4 升级**：核心更新至 FineSub 0.8.0，请在「资源」重建 Python 环境。CUDA 13 需 NVIDIA 580 或更高版本驱动，不兼容时可选择 CPU。Antigravity CLI 需 1.5.20 或更高版本。旧 Gemini 识别任务请新建重跑。

- **频道字幕**：在「工具」输入 YouTube 频道或 @账号，按语言批量下载。订阅后可自动或手动检查新视频、旧视频新增字幕与修订。默认只显示人工字幕。
- **旁轨对齐**：在「纠错翻译」的「补充信息」附近导入节目视频和字幕，按画面匹配录播。暂停、跳转、回放和画中画请先预览核对。批处理可逐项设置。
- **识别与预检**：新增 Qwen、Gemini Transcribe 1、MAI-Transcribe-2.5 和歌曲补识别，启动前按磁盘检查可用空间。云端识别会上传音频，可能产生费用。
- **界面**：设置中可切换简体中文、English、日本語，不改变字幕或知识库词条。新增无边框启动界面，改善公告可读性与待办提醒。

**English** — Channel subscriptions, batch caption downloads, visual side-track alignment, disk checks and three interface languages. When upgrading from 0.3.4, rebuild Python in Resources. CUDA 13 requires NVIDIA driver 580 or later.

**日本語** — チャンネル登録、字幕の一括取得、映像による字幕同期、空き容量の確認と日本語表示に対応しました。0.3.4 からの更新後は Python 環境を再構築してください。CUDA 13 には NVIDIA ドライバー 580 以降が必要です。

[操作手册](https://github.com/tuzibuqiahuluobo/yanami-sub/tree/main/docs/manual) · [FineSub 0.8.0](https://github.com/caca2331/finesub/releases/tag/v0.8.0)
