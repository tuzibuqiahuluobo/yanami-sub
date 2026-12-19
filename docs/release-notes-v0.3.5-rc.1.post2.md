## 0.3.5 RC1.2 · FineSub 0.8.0

**升级前请看**：本次切换到 CUDA 13，更新后需重建一次 Python 环境。NVIDIA 驱动需 580 或更新，不满足时请选择 CPU；首次运行可能需要重新编译分离器。Antigravity CLI 最低 1.5.20（agy update）。

- 新建任务和批处理：支持 Gemini Transcribe 1、Qwen-Audio 3.1（百炼北京地域 QWEN_ASR）、MAI-Transcribe-2.5，以及高级设置中的歌曲补识别。云转写会上传音频，补识别可能增加费用。Gemini 付费回退默认关闭，未配置免费密钥时开启将直接使用付费密钥。导入清单不继承付费授权。
- 高质量翻译：在纠错翻译高级选项或批处理单项中选择已对齐的 FineSub 旁轨 JSON（由 finesub side-tracks add 打包，不是直接选择 SRT），可提供背景字幕和弹幕。录音里有节目声时请选择文字或音频裁判。相关内容会传给模型，弹幕可选本地字面筛选。
- 知识库 → 检查与恢复：可离线查看命中与风格报告。修复新模型目录可能导致设置为空的问题。单次和批处理任务关闭上游匿名用量统计。
- 上游修复了中断后识别进度无法复用的问题。旧 Gemini 识别结果不能续用，请新建任务重跑；保留原有文件。新分轨按出场从 s1 编号，移除 DiariZen、Sortformer 选项。

[FineSub 0.8.0 完整说明](https://github.com/caca2331/finesub/releases/tag/v0.8.0) · 仅 Windows 预览版，不影响正式版更新通道。
