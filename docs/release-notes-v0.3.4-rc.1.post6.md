# Yanami Sub 0.3.4 RC1.6（预览版）

- 修复 FlowOCR 首次运行时因 Hugging Face 下载默认模型超时而退出的问题。缺少模型或校验失败时，优先复用缓存，或从 FlowOCR 官方 GitHub Release 下载并校验默认模型包。
- 完整模型直接使用，不重复下载；CPU／NVIDIA 环境无需重装。若网络仍不可用，可以手动将官方 `flowocr-models-1.0.1.zip` 放进数据目录下的 `cache/downloads` 后重试。
- Windows 任务栏、系统托盘和安装器快捷方式统一使用新版透明图标，标题栏去掉了深色背景下明显的白框。

核心仍为 FineSub 0.7.3；正式版 0.3.3 不变。
