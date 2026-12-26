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

<p align="center"><strong>Turn recordings, clips and podcasts into timed subtitles on Windows.</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/manual/README.md">Manual (中文)</a> ·
  <a href="#walkthroughs">Walkthroughs</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/releases">Release notes</a> ·
  <a href="https://github.com/tuzibuqiahuluobo/yanami-sub/issues">Issues</a>
</p>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

**[Preview 0.3.6 RC1.11](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.6-rc.1.post11)** · [Upgrade notes](docs/release-notes-v0.3.6-rc.1.post11.md)

RC1.11 · **Premiere Pro without After Effects**. Tools → Premiere Pro → choose ASS/SRT. Import SRT for editable captions or preview the shortest cue and export sparse transparent MOV + XML for styling. Live adds outlines, Duo separates existing bilingual lines, Cast colors ASS speakers. Rendered text cannot be edited directly. Manual import does not require MCP.

The base package stays below 100 MB excluding runtime, models and optional components. For Bilibili, use Install / reuse biliup in Posting and choose a folder with enough space.

FineSub 0.9.0: in New Task or Batch → Speech recognition, look below speaker diarization for colour ASS, filler handling and partial results. Keep the SRT and optionally prefer ASS for burn-in. Wrong-language fallback needs an explicit language with MOSS Pro or Qwen ASR and may incur fees. Review partial results manually; automatic upload is disabled for tolerant jobs.

## Quick start

Yanami Sub is a Windows desktop app built on [FineSub](https://github.com/caca2331/finesub). Use Whisper for local transcription. If you also want a translation, configure a local agent or an API in Settings.

**[Download 0.3.5 for Windows x64](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/download/v0.3.5/Yanami-Sub-0.3.5-Setup.exe)** · [Release notes](docs/release-notes-v0.3.5.md)

> Upgrading from 0.3.4? Rebuild the Python environment in **Resources**. CUDA 13 needs NVIDIA driver 580 or later. Choose CPU if your GPU is unsupported.

- **Change language:** Open 设置 → 外观与音效 → 界面语言 and choose English. This does not change your subtitles or knowledge entries.
- **[Channel captions](docs/manual/tools.md):** Enter a YouTube handle, download multiple tracks or subscribe to catch new captions on older videos.
- **[Side tracks](docs/manual/task.md):** Match a reference video and its subtitles to a recording. Preview pauses and replays before running a single task or batch.

### Generate your first subtitle file

1. Download the `Setup.exe` installer for 64-bit Windows 10 or 11. Open **Resources → Run diagnostics** and follow the prompts to set up Python and FFmpeg.
2. Drag a short video into **New Task**. Select **Raw subtitles (no LLM)** and local Whisper. You don't need a translation key. The first run needs an internet connection to download any missing models.
3. Click **Start Generating**, then **Start Processing** if prompted. Look for the `.srt` file beside the video, or open the result from **History**.

![Generate subtitles from a local video](docs/manual/media/task.webp)

[New Task guide](docs/manual/task.md) · [Configure translation](docs/manual/settings.md) · [Download existing subtitles](docs/manual/tools.md)

## Walkthroughs

The demos show the Chinese interface. To switch the app to English, open **Settings (设置) → Interface Language (界面语言)** and select **English**. The linked page guides are in Chinese.

| Demo | What to do |
| :--- | :--- |
| ![Queue several videos](docs/manual/media/batch.webp) | **[Batch](docs/manual/batch.md)**<br>Add files, check the shared settings, adjust individual items if needed, then start the batch. |
| ![Find a previous result](docs/manual/media/history.webp) | **[History](docs/manual/history.md)**<br>Find a completed task and open its result. If you only have raw subtitles, continue with correction and translation. |
| ![Create a terminology entry](docs/manual/media/knowledge.webp) | **[Knowledge](docs/manual/knowledge.md)**<br>Create an entry for a series or project. Give it a name and list preferred translations in the description. |
| ![Check the runtime](docs/manual/media/resources.webp) | **[Resources](docs/manual/resources.md)**<br>Run diagnostics, check Python and FFmpeg, and install missing components. For online videos, check yt-dlp too. |
| ![Change the theme and toggle animations](docs/manual/media/settings.webp) | **[Settings](docs/manual/settings.md)**<br>Choose a theme and turn interface animations on or off. |
| ![Download a YouTube subtitle track](docs/manual/media/tools.webp) | **[Tools](docs/manual/tools.md)**<br>Paste a YouTube link, inspect the available tracks, choose a language and format, then save the subtitles. |
| ![Prepare a local diagnostic report](docs/manual/media/feedback.webp) | **[Feedback](docs/manual/feedback.md)**<br>Describe the issue, attach relevant files and package the logs locally. Review them for private information before posting a public issue. |

Recorded in RC1.6 with sample data. The layout and labels may differ slightly in 0.3.5.

[Full manual](docs/manual/README.md) · [Installation help](docs/manual/resources.md) · [Share knowledge entries](docs/knowledge-sharing.zh-CN.md) · [Upgrade from an older version](docs/manual/settings.md)

## Development and credits

- [Build and release the desktop app](desktop/README_DEV.md) · [GitHub Actions builds](desktop/docs/cloud-build.md)
- [Core compatibility](docs/core-compatibility.md) · [Third-party notices](NOTICE.md)
- [core-source.json](desktop/resources/core-source.json) pins FineSub to [3ffc8ea](https://github.com/caca2331/finesub/tree/3ffc8ea07e4ba27599c2c3f32108570a2ce716da).
- The desktop app was originally based on [FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop).

Yanami Sub is maintained by [tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo). [caca2331](https://github.com/caca2331) created and maintains FineSub. Desktop contributors: caca2331, tuzibuqiahuluobo and 回不去的星光.

The interface uses [Sakuga VFX](https://github.com/finktheartist/sakuga-vfx) by [Justin Finkelman (finktheartist)](https://github.com/finktheartist). Yanami Sub adjusts the size of sliders and checkboxes. The installer includes the original [MIT license and copyright notice](desktop/frontend/public/sakuga-tooltip-LICENSE.txt).

## License

Yanami Sub is licensed under the [GNU GPL v3 or later](LICENSE). The bundled FineSub prompt templates are licensed under [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md). Keep the credits, source references and applicable licenses when redistributing.

## Preview · Video encoding and Bilibili

Scan to sign in under Tools → Bilibili assistant with [biliup](https://github.com/biliup/biliup) (standalone, MIT). For local videos and retained video downloads, opt in per single or batch run to encode and upload after translation. **You must confirm every submission individually.**

Restore prepared videos, reuse completed uploads and check review status under Upload manager. RC1.6 adds speed, ETA, pause, cancel, resume from confirmed parts, retry finalization, metadata editing and BV ID verification. Expired sessions restart. Keep the app open for pending encodes. Test encodes, dual subtitle tracks, volume controls and local package export work offline.

[Guide and limits (Chinese)](docs/issue-11-phase2.md) · [Read the proposal and join the discussion · Issue #11](https://github.com/tuzibuqiahuluobo/yanami-sub/issues/11)
