<p align="center"><img src="desktop/frontend/public/icon.png" alt="Yanami Sub" width="96" height="96"></p>

<h1 align="center">Yanami Sub</h1>

<p align="center">
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.7.post1"><img src="https://img.shields.io/badge/Release-v0.3.7.post1-1683d8?style=flat-square" alt="Release v0.3.7.post1"></a>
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

<p align="center">
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases/download/v0.3.7.post1/Yanami-Sub-0.3.7.post1-Setup.exe"><strong>↓ 下载 Yanami Sub 0.3.7.post1 正式版</strong></a>
  &nbsp; · &nbsp; Windows 10 / 11 x64 &nbsp; · &nbsp; 33.1 MB
  <br>
  <sub>安装包不含识别模型和可选工具 &nbsp; · &nbsp; <a href="docs/release-notes-v0.3.7.post1.md">本版更新说明</a></sub>
</p>

## 0.3.7 新变化

**字幕下载**：升级后到「工具 → 字幕下载 → 更新工具」。如 YouTube 要求登录验证，可在字幕下载或米家三姐妹页面选择自己的 YouTube `cookies.txt`（Netscape 格式），再重试失败项。仅在本次运行中使用，可随时清除。请勿分享此文件；能否下载取决于平台验证结果和视频可用字幕。

| 场景 | 怎么用 |
| --- | --- |
| 只剩一个视频没跑完 | 在「批处理」继续原批次。已记录且仍在原位置的非空目标文件会跳过。请保留批次目录和成品。 |
| 想知道任务卡在哪 | 查看当前阶段、最近模型响应和活动时间。展开单项日志可搜索、筛选错误和复制；完整记录在共享批次日志中。 |
| 链接读不到画质 | 点击「重新读取」，或选「使用自动画质」继续。批处理在每条链接的「单项设置」里操作。 |
| 更新时还有任务 | 选择「稍后更新」。从本版起，重启或退出更新前会检查单次任务和批处理。 |

## 快速上手

### 从一段视频到一份 SRT

用本地 Whisper 转写原声，不需要翻译密钥。首次使用时需要联网下载模型。

[![从选择视频、设置本地 Whisper 到生成同名 SRT 字幕](docs/manual/media/task.webp)](docs/manual/task.md)

1. **准备环境**　安装后打开 [资源](docs/manual/resources.md) → 开始诊断，按提示安装 Python 和 FFmpeg。没有可用显卡时，请在设置中手动选择 CPU。
2. **选择视频**　把视频拖入 [新建任务](docs/manual/task.md)，输出选「原始字幕」，识别引擎选「本地 Whisper」。
3. **取回字幕**　点击「开始生成」，如有提示再点「开始处理」。完成后，在视频旁找到同名 `.srt`，也可以从 [历史记录](docs/manual/history.md) 打开。

> [!TIP]
> **想把日语视频翻译成中文？** 先在 [设置](docs/manual/settings.md) 配置本地 Agent 或 API，再选择「最终字幕」。已有原始字幕时，可从历史记录继续翻译，不必重新识别。

<details>
<summary><strong>从旧版升级？</strong> 查看运行环境、显卡驱动和联网检索的变化</summary>

- **运行环境**：升级后先在「资源」检查 Python 环境。从 0.3.4 升级请重建环境。更新 PyTorch 可能需要一次约 2 GB 的下载。
- **显卡**：CUDA 13 需要 NVIDIA 580 或更高版本驱动。无可用 GPU 时不会自动切换到 CPU。
- **联网检索**：搜索词可能发送给多家服务商。不希望发送时，请在「纠错翻译」中关闭检索。
- **语音识别**：单次和批处理都能在「说话人分离」下方设置彩色 ASS、语气词和容错。SRT 仍会保留，压制时可优先用 ASS。容错任务不自动上传，请先人工复核。错语种备用转写仅适用于指定语言的 MOSS Pro 或 Qwen ASR，可能额外收费。

</details>

## 按页面学操作

<p align="center"><a href="docs/manual/README.md"><strong>完整手册与 1080p / 60 帧演示</strong></a> &nbsp; · &nbsp; 点击下方动图查看对应教程</p>

### 工具箱 · 只装你需要的功能

第一次打开「工具」，按提示前往「资源」下载工具说明。回到「工具」，点 **＋ 工具名** 查看配置要求，再点下方「下载工具」。显示「已下载」后，点列表上方的「打开工具」。

<p align="center">
  <a href="docs/manual/tools.md"><img src="docs/manual/media/tools.webp" width="720" alt="从安装字幕下载组件到保存 YouTube 人工字幕"></a>
</p>

| 你的素材 | 选择工具 | 可以做什么 |
| :--- | :--- | :--- |
| 播放器中能开关的字幕 | [字幕下载](docs/manual/tools.md#保存一条-youtube-字幕) | 选择语言和格式，也可以[订阅频道](docs/manual/tools.md#按频道下载和订阅)，跟踪旧视频新增的字幕。 |
| 已经印在画面里的字幕 | [FlowOCR](docs/manual/tools.md#用-flowocr-提取硬字幕) | 选定画面区域，从视频中提取带时间轴的文字。 |
| 视频和单独的字幕文件 | [视频压制](docs/manual/tools.md) | 先试压一小段，再把 ASS 或 SRT 字幕压进视频。 |

<sub>0.3.7 正式版暂未开放 B 站投稿助手与 ASS 字幕导入 PR 工具。</sub>

### 处理视频 · 从队列到成品

| [批处理](docs/manual/batch.md) · 一次处理多个文件 | [历史记录](docs/manual/history.md) · 继续上次的任务 |
| :--- | :--- |
| [![添加多个视频并检查共享设置](docs/manual/media/batch.webp)](docs/manual/batch.md) | [![打开字幕结果或继续纠错翻译](docs/manual/media/history.webp)](docs/manual/history.md) |
| 添加文件，统一设置输出，再单独调整有特殊要求的视频。 | 按文件名找到任务，打开成品，或从原始字幕继续翻译。 |

**处理主播录播？** [旁轨自动对齐](docs/manual/task.md#给主播录播加节目参考字幕)可以用原节目视频和字幕匹配录播画面。先预览暂停、回放处的对齐结果，再开始单次或批量处理。

### 管理译名与界面偏好

| [知识库](docs/manual/knowledge.md) · 固定作品和人物译名 | [设置](docs/manual/settings.md) · 调整语言与外观 |
| :--- | :--- |
| [![为访谈系列新建术语条目](docs/manual/media/knowledge.webp)](docs/manual/knowledge.md) | [![切换深色主题和界面动画](docs/manual/media/settings.webp)](docs/manual/settings.md) |
| 新建条目，填写名称和简介。也可以[与他人共享词条](docs/knowledge-sharing.zh-CN.md)。 | 在「外观与音效」切换主题、动效和界面语言。字幕和知识库词条不会随之改变。 |

### 排查问题 · 先诊断，再反馈

| [资源](docs/manual/resources.md) · 检查缺少的组件 | [反馈](docs/manual/feedback.md) · 打包诊断日志 |
| :--- | :--- |
| [![检查 Python 与 FFmpeg 并下载工具资源](docs/manual/media/resources.webp)](docs/manual/resources.md) | [![填写问题描述并审阅本地报告](docs/manual/media/feedback.webp)](docs/manual/feedback.md) |
| 点击「开始诊断」，检查 Python 和 FFmpeg。处理网络视频时也要检查 yt-dlp。 | 描述问题，选取截图或日志，在本机生成报告。公开提交前请先检查隐私信息。 |

<sub>演示使用 0.3.6 界面、示例文件和模拟数据，已缩短等待时间。</sub>

## 开发、构建与来源

[桌面端构建与发布](desktop/README_DEV.md) · [GitHub Actions 构建](desktop/docs/cloud-build.md) · [核心兼容矩阵](docs/core-compatibility.md) · [第三方许可](NOTICE.md)

<details>
<summary>FineSub 核心版本与桌面端来源</summary>

当前使用 [FineSub 0.10.0](https://github.com/caca2331/finesub/tree/d76cf0f2f4423e0a9ef2f2b40b2b0bc8a469905c)，具体提交由 [core-source.json](desktop/resources/core-source.json) 固定。桌面端最初基于 [FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop)。

</details>

维护者：[tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo)。FineSub 原作者 / 上游维护者：[caca2331](https://github.com/caca2331)。桌面署名贡献者：caca2331、tuzibuqiahuluobo、回不去的星光。

界面采用 HarmonyOS Sans、[Motion](https://github.com/motiondivision/motion) 与 [NumberFlow](https://github.com/barvian/number-flow)。在「设置 → 外观」可关闭动效。

## 许可证

[GNU GPL v3 or later](LICENSE)。随包 FineSub prompt 模板按 [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md) 授权。再分发请保留来源、作者与对应许可。
