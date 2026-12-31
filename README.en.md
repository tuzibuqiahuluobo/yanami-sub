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

<p align="center"><strong>Turn recordings, clips and podcasts into timed subtitles on Windows.</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/manual/README.md">Manual (中文)</a> ·
  <a href="#walkthroughs">Walkthroughs</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases">Release notes</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/issues">Issues</a>
</p>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<p align="center">
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases/download/v0.3.7.post1/Yanami-Sub-0.3.7.post1-Setup.exe"><strong>↓ Download Yanami Sub 0.3.7.post1</strong></a>
  &nbsp; · &nbsp; Windows 10 / 11 x64 &nbsp; · &nbsp; 33.1 MB
  <br>
  <sub>Models and optional tools are separate downloads &nbsp; · &nbsp; <a href="docs/release-notes-v0.3.7.post1.md">Release notes</a></sub>
</p>

## What's new in 0.3.7

**Caption downloads:** After upgrading, choose Tools → Subtitle download → Update tool. If YouTube requires sign-in, select your own YouTube `cookies.txt` (Netscape format) in the subtitle or HoYoverse JP view, then retry failed items. The session is held in memory until cleared or the app exits. Never share this file. YouTube verification and caption availability still apply.

| Situation | What to do |
| --- | --- |
| One video left to process | Resume the original batch. Recorded outputs are skipped if they still exist and are not empty. Keep the batch directory and output files in place. |
| A task seems stuck | Check the current stage, latest model response and last activity. Search, filter or copy recent logs per video, or open the shared batch log for the full record. |
| Video quality lookup fails | Retry or use automatic quality. In a batch, open the individual link’s settings. |
| An update is ready during processing | Choose **Update later**. Starting with this version, updates check for active single and batch tasks before exiting or restarting. |

## Quick start

**Switch to English:** Open 设置 → 外观与音效 → 界面语言 and select **English**.

### Turn a video into an SRT file

Local Whisper transcribes speech without a translation key. The first run needs an internet connection to download the model.

[![Choose a video, select local Whisper and generate an SRT file](docs/manual/media/task.webp)](docs/manual/task.md)

1. **Set up the runtime.** Open [Resources](docs/manual/resources.md) → Run diagnostics. Follow the prompts to install Python and FFmpeg. Select CPU manually if you don't have a compatible GPU.
2. **Choose a video.** Drag it into [New Task](docs/manual/task.md). Select **Raw subtitles (no LLM)** and local Whisper.
3. **Find your subtitles.** Click **Start Generating**, then **Start Processing** if prompted. Open the matching `.srt` beside the video or find it in [History](docs/manual/history.md).

> [!TIP]
> **Need a translation?** Configure a local agent or API in [Settings](docs/manual/settings.md) and choose **Final subtitles**. If you already generated raw subtitles, continue from History without transcribing again.

<details>
<summary><strong>Upgrading?</strong> Check runtime, driver and search settings</summary>

- **Runtime:** Check Python in Resources after upgrading. Rebuild the environment if coming from 0.3.4. Updating PyTorch may require a one-time download of about 2 GB.
- **Graphics:** CUDA 13 requires NVIDIA driver 580 or later. The app does not switch to CPU automatically.
- **Search:** Search terms may go to multiple providers. Disable retrieval in correction and translation settings to keep them local.
- **Transcription:** In New Task and Batch, look below speaker diarization for colour ASS, filler handling and partial results. Keep the SRT and optionally prefer ASS for burn-in. Review partial results manually; tolerant jobs disable automatic upload. Wrong-language fallback requires an explicit language with MOSS Pro or Qwen ASR and may incur fees.

</details>

## Walkthroughs

<p align="center"><a href="docs/manual/README.md"><strong>Manual and 1080p / 60 fps videos</strong></a> &nbsp; · &nbsp; Click a demo for its guide (Chinese)</p>

### Install only the tools you need

Open **Tools** and follow the prompt to download the catalog in **Resources**. Return to **Tools**, select **＋** beside a tool to review requirements, then select **Download tool**. Once it says **Downloaded**, select **Open tool** above the list.

<p align="center">
  <a href="docs/manual/tools.md"><img src="docs/manual/media/tools.webp" width="720" alt="Install the caption downloader and save a manually created YouTube track"></a>
</p>

| What you have | Tool | What to do |
| :--- | :--- | :--- |
| Captions you can turn on and off | [Caption download](docs/manual/tools.md#保存一条-youtube-字幕) | Select a language and format, or [subscribe to a channel](docs/manual/tools.md#按频道下载和订阅) to catch new tracks on older videos. |
| Text visible in the picture | [FlowOCR](docs/manual/tools.md#用-flowocr-提取硬字幕) | Select the subtitle area to extract timed text. |
| A video and a separate subtitle file | [Video encoding](docs/manual/tools.md) | Test a short clip before burning ASS or SRT subtitles into the video. |

<sub>Bilibili posting and Premiere import are not available in the 0.3.7 stable release.</sub>

### From queue to finished subtitles

| [Batch · Process multiple files](docs/manual/batch.md) | [History · Resume a task](docs/manual/history.md) |
| :--- | :--- |
| [![Batch · Process multiple files demo](docs/manual/media/batch.webp)](docs/manual/batch.md) | [![History · Resume a task demo](docs/manual/media/history.webp)](docs/manual/history.md) |
| Add files, check shared settings and adjust individual items as needed. | Find a result by filename or continue translating raw subtitles. |

**Working on a reaction video?** [Side track alignment](docs/manual/task.md#给主播录播加节目参考字幕) matches the original video and its captions to the recording. Preview pauses and replays before starting a single task or batch.

### Terminology and preferences

| [Knowledge · Keep names consistent](docs/manual/knowledge.md) | [Settings · Customize the interface](docs/manual/settings.md) |
| :--- | :--- |
| [![Knowledge · Keep names consistent demo](docs/manual/media/knowledge.webp)](docs/manual/knowledge.md) | [![Settings · Customize the interface demo](docs/manual/media/settings.webp)](docs/manual/settings.md) |
| Create a project entry with preferred translations or [share entries](docs/knowledge-sharing.zh-CN.md). | Change the theme, animations or language without changing subtitles or knowledge entries. |

### Troubleshooting

| [Resources · Check components](docs/manual/resources.md) | [Feedback · Prepare a report](docs/manual/feedback.md) |
| :--- | :--- |
| [![Resources · Check components demo](docs/manual/media/resources.webp)](docs/manual/resources.md) | [![Feedback · Prepare a report demo](docs/manual/media/feedback.webp)](docs/manual/feedback.md) |
| Run diagnostics for Python and FFmpeg. Check yt-dlp for online videos. | Describe the issue and attach screenshots or logs locally. Review private information before posting. |

<sub>These demos use the Chinese 0.3.6 interface, sample files, simulated results and shortened wait times.</sub>

## Development and credits

[Desktop builds and releases](desktop/README_DEV.md) · [GitHub Actions builds](desktop/docs/cloud-build.md) · [Core compatibility](docs/core-compatibility.md) · [Third-party notices](NOTICE.md)

<details>
<summary>FineSub version and desktop origins</summary>

[core-source.json](desktop/resources/core-source.json) pins [FineSub 0.10.0](https://github.com/caca2331/finesub/tree/d76cf0f2f4423e0a9ef2f2b40b2b0bc8a469905c). The desktop app was originally based on [FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop).

</details>

Yanami Sub is maintained by [tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo). [caca2331](https://github.com/caca2331) created and maintains FineSub. Desktop contributors: caca2331, tuzibuqiahuluobo and 回不去的星光.

The interface uses HarmonyOS Sans, [Motion](https://github.com/motiondivision/motion) and [NumberFlow](https://github.com/barvian/number-flow). Turn animations off in Settings → Appearance.

## License

Yanami Sub is licensed under the [GNU GPL v3 or later](LICENSE). The bundled FineSub prompt templates are licensed under [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md). Keep the credits, source references and applicable licenses when redistributing.
