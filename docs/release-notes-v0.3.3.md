# Yanami Sub 0.3.3 正式版

Windows x64 正式版，从 0.3.2 正式版或 0.3.3 RC 预览版可直接升级，不用先卸载，不会清空任务、设置、知识库或模型缓存。

## 本次上游修复

- 核心升级到 [FineSub 0.7.3](https://github.com/caca2331/finesub/releases/tag/v0.7.3)：应用管理的 FFmpeg 下载切换到 9.1，修复旧 9.0 下载地址失效导致的 404。已安装旧版内置 FFmpeg 的用户，下次准备组件时可能需要重新下载一次；可用的系统 FFmpeg 仍按原规则复用。

## 从 0.3.2 正式版升级，还会收到这些改进

- **语音识别**：新增可选的混合转写——由云端服务生成文字与时间轴，本地 MOSS 标记说话人。需要云端凭据和支持的 NVIDIA 显卡，默认识别引擎不变。合入 0.7.2 的本地 MOSS 长音频转写、日语断句和术语改进。
- **批处理**：区分大小写不同的视频链接；翻译项目混用纯文本、音频和视频时，会在启动或继续前提示拆批。完整完成、仅取得原字幕和失败分开统计，并发及重试不能超出范围。
- **知识库**：「从字幕学习」现在可选已翻译的批次项目。导入人工精修 SRT 后先审阅提案，再决定是否写入。
- **性能**：减少空闲资源检查、历史重复读取和批处理写盘。日志仍逐行保留，追加项目及任务结果仍会保存。
- **移除两项实验功能**：不再提供节目切片与 SRT 的时间轴对齐、按主播／节目角色分组导出。普通说话人分轨和已导出的文件保留；用过旧节目参考的任务如需重跑，请新建任务。

从 FineSub 0.7.1 首次升级时，应用将核对并按需重建 Python 运行环境。FineSub 0.7.3 没改 0.7.2 的 Python 依赖锁，已就绪的 0.3.3 RC 环境不必因此重建。这次未加入 FlowOCR。

## English

- Upgrades to FineSub 0.7.3 and fixes an install-time FFmpeg download 404 by switching the managed build to 9.1.
- Adds optional cloud transcription with local MOSS speaker labels; clearer batch results, case-sensitive video links, and knowledge learning from translated batch items.
- Reduces idle requests and repeated disk writes. Removes experimental programme clip alignment and role-grouped export, while keeping ordinary speaker tracks and existing files.
