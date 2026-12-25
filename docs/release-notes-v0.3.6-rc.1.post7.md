## Yanami Sub 0.3.6 RC1.7 · 预览版

- 同步 [FineSub 0.9.0](https://github.com/caca2331/finesub/releases/tag/v0.9.0)。已有可用的 0.8.0 Python 环境和模型可继续使用。
- 新建任务和批处理 → 语音识别：原文或最终 SRT 可附带 ASS，调整描边色，合并未命名小轨。分轨编号改为主要轨优先，旧 CSV 不会重写。需统一编号时重新跑纠错。自动压制可优先选用最终 ASS。
- 翻译新增语气词档位。旧历史任务恢复时默认保留附和。知识库首次打开时核心会移除未改动的出厂语气词约定，可查修订历史和回退。
- MOSS Pro / Qwen ASR 指定语言后可将错语种片段交给 MAI2、Scribe 或 Gemini，可能收费。MAI2 修补需单独同意。容错默认关闭；开启后需复核，不自动上传。投稿仍须本人确认。
- 新增 Gemini Helium、OpenCode 2.3.2+（纯文本）、Codex Astra（先登录 FineSub 专用 Codex，手动指定 local-codex-gpt-6_3-astra）。自定义配置请将 gemini-free-decision-1 / gemini-paid-decision-1 的尾号改为 2；旧单目标未完成的弹幕缓存会另存备份。
- English: FineSub 0.9.0 reuses the 0.8.0 environment. Single and batch jobs share ASS, filler, retry and review controls. Review tolerant tasks manually before uploading. Update custom Decision 1 IDs to Decision 2.
- 日本語：FineSub 0.9.0 は 0.8.0 の環境を再利用します。単体・一括で ASS、相づち調整、区間再試行に対応。エラー許容時は自動送信せず、手動確認が必要です。独自設定の Decision 1 は 2 に変更してください。
