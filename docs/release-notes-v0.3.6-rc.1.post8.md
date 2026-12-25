## Yanami Sub 0.3.6 RC1.8 · 预览版

- 新建任务 / 批处理 → 最终字幕 → 纠错翻译：支持直接选用 Codex Astra 音频或视频。请先登录 FineSub 专用 Codex；快捷选择将替换当前模型覆盖。
- 知识库 → 检查与恢复 → 迁移字幕风格：可先查看计划。调用模型可能计费，生成并写入会重新运行，需另行确认。
- 设置 → 模型路由 → 旧版配置转换：预览 Decision 1 → 2 的模型 ID 变更，确认后备份并转换 config.toml。自定义模型目录仍需自行核对。
- 批处理导入清单时可选择恢复备用转写和容错；额外发送音频及付费许可不继承。分轨 ASS 与主字幕按同一套上游颜色映射。
- 单次和批处理结果可展开复核时间码，查看 ASR 区间或纠错窗口起点；缺少记录时请打开原报告。分轨列表默认折叠。最终投稿仍需本人确认。
- 保持 FineSub 0.9.0 和现有运行环境。Premiere 联动仍在评估，未加入此版本。

English: Astra audio/video shortcuts replace model overrides. Review style and Decision migrations, confirm imported fallback and partial results, and inspect review timecodes and consistent speaker colours. No Premiere integration in this release.

日本語：Astra 音声・動画の選択はモデル指定を置き換えます。スタイルと Decision の移行、再試行設定の確認、要確認時刻と話者別配色に対応。Premiere 連携は検討中です。
