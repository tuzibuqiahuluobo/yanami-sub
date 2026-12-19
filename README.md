<p align="center"><img src="desktop/frontend/public/icon.png" alt="Yanami Sub 应用图标" width="96" height="96"></p>

<h1 align="center">Yanami Sub</h1>

基于 [FineSub](https://github.com/caca2331/finesub) 的 Windows 桌面字幕工作台，提供单任务、批处理、本地 Agent / API 路由、知识库、资源管理和应用内更新。

**[下载正式版 0.3.4](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.4)** · [预览版 0.3.5 RC1.6](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.5-rc.1.post6) · [中文操作手册](docs/manual/README.md)

## 第一次使用：生成一份字幕

1. 在 Windows 10 / 11（64 位）运行安装包。打开「[资源](docs/manual/resources.md)」，点「开始诊断」，按提示准备 Python 和 FFmpeg。
2. 在「新建任务」拖入一个短视频，选择「原始字幕」和「本地 Whisper」。这条路线不需要翻译密钥；首次下载模型需要网络。
3. 点「开始生成」，如有提示再点「开始处理」。任务完成后，在视频旁找同名 `.srt`，或从「历史记录」打开结果。

[![如何生成一段字幕 · 25 秒](docs/manual/media/task-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/task.mp4)

[▶ 观看新建任务演示 · 25 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/task.mp4) · [新建任务详细步骤](docs/manual/task.md) · [配置翻译](docs/manual/settings.md) · [下载已有字幕](docs/manual/tools.md)

## 按页面学操作

点击封面或 ▶ 打开 **1080p · 60 帧** 的无声演示，点击页面名查看图文步骤。如果浏览器下载了 MP4，直接在本地播放即可。

| 操作演示 | 跟着做 |
| :--- | :--- |
| [![一次处理多个文件](docs/manual/media/batch-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/batch.mp4) | **[批处理](docs/manual/batch.md) · [▶ 17 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/batch.mp4)**<br>添加文件 → 核对队列和共享设置 → 开始批处理。 |
| [![打开结果，继续翻译](docs/manual/media/history-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/history.mp4) | **[历史记录](docs/manual/history.md) · [▶ 11 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/history.mp4)**<br>找到已完成的记录 → 打开结果。仅有原始字幕时，可继续纠错翻译。 |
| [![为作品建立术语条目](docs/manual/media/knowledge-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/knowledge.mp4) | **[知识库](docs/manual/knowledge.md) · [▶ 14 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/knowledge.mp4)**<br>条目 → 新建条目 → 填名称和简介 → 创建条目。 |
| [![检查 Python、FFmpeg 和下载组件](docs/manual/media/resources-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/resources.mp4) | **[资源](docs/manual/resources.md) · [▶ 17 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/resources.mp4)**<br>开始诊断 → 检查 Python 和 FFmpeg → 按需安装缺少的项目。 |
| [![切换主题，调整界面动效](docs/manual/media/settings-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/settings.mp4) | **[设置](docs/manual/settings.md) · [▶ 14 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/settings.mp4)**<br>外观与音效 → 选择主题 → 调整动画效果。 |
| [![下载 YouTube 已有字幕](docs/manual/media/tools-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/tools.mp4) | **[工具](docs/manual/tools.md) · [▶ 20 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/tools.mp4)**<br>字幕下载 → 粘贴视频链接 → 识别 → 选择轨道和格式 → 另存字幕。 |
| [![描述问题并在本机打包日志](docs/manual/media/feedback-cover.jpg)](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/feedback.mp4) | **[反馈](docs/manual/feedback.md) · [▶ 20 秒](https://raw.githubusercontent.com/tuzibuqiahuluobo/yanami-sub/main/docs/manual/media/feedback.mp4)**<br>描述问题 → 选择材料 → 生成报告并打包日志。审阅后再决定是否公开提交。 |

演示基于 0.3.5 RC1.6 的预览界面，使用示例文件和模拟数据。频道订阅、旁轨自动对齐等功能仅在预览版提供。

[全部操作手册](docs/manual/README.md) · [常见安装问题](docs/manual/resources.md) · [知识库共享指南](docs/knowledge-sharing.zh-CN.md) · [旧版升级](docs/manual/settings.md)

## 开发、构建与来源

- [桌面端维护与发布](desktop/README_DEV.md) · [GitHub Actions 构建](desktop/docs/cloud-build.md)
- [核心兼容矩阵](docs/core-compatibility.md) · [来源与第三方许可](NOTICE.md)
- 核心固定提交：[889cb7e](https://github.com/caca2331/finesub/tree/889cb7e1908680f2ecab58af7306935159aa581e)，由 [core-source.json](desktop/resources/core-source.json) 管理。
- 桌面迁移锚点：[FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop)。

维护者：[tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo)。FineSub 原作者 / 上游维护者：[caca2331](https://github.com/caca2331)。桌面署名贡献者：caca2331、tuzibuqiahuluobo、回不去的星光。

界面动效感谢 [Justin Finkelman（finktheartist）](https://github.com/finktheartist) 创作的 [Sakuga VFX](https://github.com/finktheartist/sakuga-vfx)。Yanami Sub 基于原版接入这些控件，并适配了滑条和勾选框的尺寸。组件继续遵循 [MIT 许可证及原版权声明](desktop/frontend/public/sakuga-tooltip-LICENSE.txt)，完整文本随安装包分发。

## 许可证

[GNU GPL v3 or later](LICENSE)。随包 FineSub prompt 模板按 [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md) 授权。再分发请保留来源、作者与对应许可。
