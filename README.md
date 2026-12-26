<p align="center"><img src="desktop/frontend/public/icon.png" alt="Yanami Sub" width="96" height="96"></p>

<h1 align="center">Yanami Sub</h1>

<p align="center">
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.5"><img src="https://img.shields.io/badge/Release-v0.3.5-1683d8?style=flat-square" alt="Release v0.3.5"></a>
  <img src="https://img.shields.io/badge/UI-中文%20%7C%20English%20%7C%20日本語-8067df?style=flat-square" alt="简体中文 · English · 日本語">
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/stargazers"><img src="https://img.shields.io/github/stars/tuzibuqiahuluobo/yanami-sub?style=flat-square&amp;label=Stars&amp;color=f5a008" alt="GitHub Stars"></a>
  <img src="https://img.shields.io/badge/Python-3.12-24bd90?style=flat-square" alt="Python 3.12">
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-65758c?style=flat-square" alt="Windows 10 / 11 x64">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3%2B-1683d8?style=flat-square" alt="GPLv3+"></a>
</p>

<p align="center"><strong>在 Windows 上为直播录像、视频切片和播客生成带时间轴的字幕。</strong></p>

<p align="center">
  <a href="#快速上手">快速上手</a> ·
  <a href="docs/manual/README.md">完整操作手册</a> ·
  <a href="#按页面学操作">操作演示</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases">更新日志</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/issues">问题反馈</a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<details>
<summary>English Summary</summary>

Yanami Sub is a Windows desktop app built on [FineSub](https://github.com/caca2331/finesub). Transcribe locally with Whisper, translate with a local agent or API, and reuse terminology across batches.

[English README](README.en.md) · [Download for Windows](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/latest)

</details>

**[预览版 0.3.6 RC1.11](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.6-rc.1.post11)** · [升级注意事项](docs/release-notes-v0.3.6-rc.1.post11.md)

RC1.11 · **只使用 Premiere Pro，无需 AE**。工具 → Premiere Pro，选 ASS/SRT。要改文字就导入 SRT；要保留样式就选分段透明 MOV + XML，先试渲染最短句。Live 为直播描边，Duo 分层显示已有双语，Cast 按 ASS 说话人配色。带样式的视频层不能在 PR 里直接改字。手动导入无需 MCP。

基础包限制在 100 MB 以下（不含运行环境、模型和可选组件）。使用 B 站投稿时，在投稿设置里点击「安装 / 复用 biliup」并选择有足够空间的目录。

基于 FineSub 0.9.0。新建任务或批处理 → 语音识别，在说话人分离下方调整彩色 ASS、语气词和容错。原 SRT 仍保留；压制时可优先用 ASS。错语种备用转写仅适用于指定语言的 MOSS Pro / Qwen ASR，可能额外收费。容错任务请先人工复核，不自动上传。

## 快速上手

基于 [FineSub](https://github.com/caca2331/finesub) 的字幕工作台。先用本地 Whisper 生成原文字幕；需要翻译时，再配置本地 Agent 或 API。

**[下载 0.3.5 正式版 · Windows x64](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/download/v0.3.5/Yanami-Sub-0.3.5-Setup.exe)** · [更新说明](docs/release-notes-v0.3.5.md)

> 从 0.3.4 升级？请在「资源」重建 Python 环境。CUDA 13 需要 NVIDIA 580 或更高版本驱动，不兼容时可选择 CPU。

- **界面语言**：在「设置 → 外观与音效 → 界面语言」切换简体中文、English、日本語，不改变字幕和知识库词条。
- **[频道字幕](docs/manual/tools.md)**：输入 YouTube @账号，批量下载字幕，或订阅频道，跟踪旧视频新增的字幕。
- **[旁轨自动对齐](docs/manual/task.md)**：提供原节目视频和字幕，按画面匹配录播。预览暂停、回放等片段后，可单次处理或批量生成。

### 第一次使用：生成一份字幕

1. 在 Windows 10 / 11（64 位）运行安装包。打开「[资源](docs/manual/resources.md)」，点「开始诊断」，按提示准备 Python 和 FFmpeg。
2. 在「新建任务」拖入一个短视频，选择「原始字幕」和「本地 Whisper」。这条路线不需要翻译密钥；首次下载模型需要网络。
3. 点「开始生成」，如有提示再点「开始处理」。任务完成后，在视频旁找同名 `.srt`，或从「历史记录」打开结果。

![如何生成一段字幕](docs/manual/media/task.webp)

[新建任务详细步骤](docs/manual/task.md) · [配置翻译](docs/manual/settings.md) · [下载已有字幕](docs/manual/tools.md)

## 按页面学操作

点击页面名查看详细步骤。

| 操作演示 | 跟着做 |
| :--- | :--- |
| ![一次处理多个文件](docs/manual/media/batch.webp) | **[批处理](docs/manual/batch.md)**<br>添加文件 → 核对队列和共享设置 → 开始批处理。 |
| ![打开结果，继续翻译](docs/manual/media/history.webp) | **[历史记录](docs/manual/history.md)**<br>找到已完成的记录 → 打开结果。仅有原始字幕时，可继续纠错翻译。 |
| ![为作品建立术语条目](docs/manual/media/knowledge.webp) | **[知识库](docs/manual/knowledge.md)**<br>条目 → 新建条目 → 填名称和简介 → 创建条目。 |
| ![检查 Python、FFmpeg 和下载组件](docs/manual/media/resources.webp) | **[资源](docs/manual/resources.md)**<br>开始诊断 → 检查 Python 和 FFmpeg → 按需安装缺少的项目。 |
| ![切换主题，调整界面动效](docs/manual/media/settings.webp) | **[设置](docs/manual/settings.md)**<br>外观与音效 → 选择主题 → 调整动画效果。 |
| ![下载 YouTube 已有字幕](docs/manual/media/tools.webp) | **[工具](docs/manual/tools.md)**<br>字幕下载 → 粘贴视频链接 → 识别 → 选择轨道和格式 → 另存字幕。 |
| ![描述问题并在本机打包日志](docs/manual/media/feedback.webp) | **[反馈](docs/manual/feedback.md)**<br>描述问题 → 选择材料 → 生成报告并打包日志。审阅后再决定是否公开提交。 |

演示录自 RC1.6，使用示例文件和模拟数据，个别按钮和文案与正式版略有不同。

[全部操作手册](docs/manual/README.md) · [常见安装问题](docs/manual/resources.md) · [知识库共享指南](docs/knowledge-sharing.zh-CN.md) · [旧版升级](docs/manual/settings.md)

## 开发、构建与来源

- [桌面端维护与发布](desktop/README_DEV.md) · [GitHub Actions 构建](desktop/docs/cloud-build.md)
- [核心兼容矩阵](docs/core-compatibility.md) · [来源与第三方许可](NOTICE.md)
- 核心固定提交：[3ffc8ea](https://github.com/caca2331/finesub/tree/3ffc8ea07e4ba27599c2c3f32108570a2ce716da)，由 [core-source.json](desktop/resources/core-source.json) 管理。
- 桌面迁移锚点：[FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop)。

维护者：[tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo)。FineSub 原作者 / 上游维护者：[caca2331](https://github.com/caca2331)。桌面署名贡献者：caca2331、tuzibuqiahuluobo、回不去的星光。

界面动效感谢 [Justin Finkelman（finktheartist）](https://github.com/finktheartist) 创作的 [Sakuga VFX](https://github.com/finktheartist/sakuga-vfx)。Yanami Sub 基于原版接入这些控件，并适配了滑条和勾选框的尺寸。组件继续遵循 [MIT 许可证及原版权声明](desktop/frontend/public/sakuga-tooltip-LICENSE.txt)，完整文本随安装包分发。

## 许可证

[GNU GPL v3 or later](LICENSE)。随包 FineSub prompt 模板按 [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md) 授权。再分发请保留来源、作者与对应许可。

## 预览版 · 视频压制与 B 站投稿助手

在「工具 → B 站投稿助手」用 [biliup](https://github.com/biliup/biliup)（独立程序，MIT）扫码登录。新建任务或批处理选择本地视频或保留下载视频的链接，输出翻译成品后，可勾选「翻译后自动压制并上传至 B 站」。默认关闭，**每条视频必须本人最终确认投稿**。

RC1.6「上传管理中心」可查看速度、剩余时间、暂停或取消上传，按已确认分片续传或重试合并。可修改已上传视频的投稿资料，核对 BV 号并追踪审核。会话过期需重传，未开始的压制任务仍需保持软件运行。无需登录也能试压、调整双轨字幕及音量、导出本地投稿包。

[操作指南与已知限制](docs/issue-11-phase2.md) · [查看方案与讨论 · Issue #11](https://github.com/tuzibuqiahuluobo/yanami-sub/issues/11)
