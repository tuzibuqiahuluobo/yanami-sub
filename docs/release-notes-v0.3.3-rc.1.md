# Yanami Sub 0.3.3 RC1.0

Windows x64 预览版。正式版仍为 **0.3.2**。

- **核心升级到 FineSub 0.7.2**：改进本地 MOSS 的长音频转写、日语断句与补漏。对使用说话人裁判的一体转写任务，上游新增跨窗口识别和合并同一人的能力。中文纠错也能读取知识库；更新了绝区零、星穹铁道和原神术语表。
- **新增混合转写**：在单任务或批处理的「语音识别」中选择「混合转写」。MAI2、Scribe 或 Gemini 3.5 Transcribe 提供内容和时间轴，本地 MOSS 标记说话人。同时需要云端凭据、NVIDIA RTX 30 系列或更新显卡，以及至少 8 GB 显存。默认识别引擎不变。
- **桌面更省资源**：批处理历史按需加载，完成通知只查结果摘要；任务索引没变时不会重复解析；打开或打包指定任务的日志，不再扫描全部历史。任务进度、完成通知和日志脱敏仍保留。

升级后，Python 运行环境会按新依赖锁重建一次。请给安装数据所在盘留出空间。现有任务、模型缓存、设置和知识库会保留。若自定义配置仍使用 `local-agy-gemini-4-argon` 或 `knowledge_csv_tokens`，请对照 [上游升级说明](https://github.com/caca2331/finesub/releases/tag/v0.7.2) 核对，应用不会静默修改配置。

正式版用户可在设置中开启「接收预览版本更新」；也可以下载安装包覆盖安装。

## English

This Windows x64 preview pins FineSub 0.7.2. Stable remains on 0.3.2. Choose hybrid transcription in a single task or batch to use MAI2, Scribe or Gemini 3.5 Transcribe for text and timing, and local MOSS for speaker labels. It requires provider credentials, an NVIDIA RTX 30-series or newer GPU and at least 8 GB of VRAM. The default engine is unchanged.

Batch history loads on demand, notifications no longer fetch entire queues, unchanged task indexes are not reparsed, and opening or packaging selected logs no longer scans the full history. The new dependency lock rebuilds Python once; tasks, knowledge, settings and model caches are kept. Review custom model routes and catalog fields using the [upstream release notes](https://github.com/caca2331/finesub/releases/tag/v0.7.2).
