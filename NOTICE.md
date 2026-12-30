# 来源、作者与许可说明

Yanami Sub 是 [FineSub](https://github.com/caca2331/finesub) 的衍生 Windows 桌面客户端。

## 来源

- 界面字体：HarmonyOS Sans，Copyright 2021 Huawei Device Co., Ltd. 随软件分发未经修改的字体及[完整授权协议](desktop/frontend/public/fonts/LICENSE.txt)，字体不适用项目代码许可证。

- 上游仓库：<https://github.com/caca2331/finesub>
- 初始桌面端迁移锚点：<https://github.com/caca2331/finesub/tree/0.5.0pre/desktop>
- 当前固定字幕核心：<https://github.com/caca2331/finesub/tree/3ffc8ea07e4ba27599c2c3f32108570a2ce716da>（v0.8.0）
- 下游仓库：<https://github.com/tuzibuqiahuluobo/yanami-sub>

## 作者与维护

- FineSub 原作者 / 上游维护者：`caca2331`
- Yanami Sub 维护者：`tuzibuqiahuluobo`
- 桌面端署名贡献者：`caca2331`、`tuzibuqiahuluobo`、`回不去的星光`

Git 历史保留各项修改的具体作者信息。

## 许可证

Yanami Sub 与随附的 FineSub v0.8.0 代码遵循
[GNU General Public License v3.0 or later](LICENSE)，SPDX 标识为 `GPL-3.0-or-later`。

随 FineSub 核心分发的 `src/finesub/llm/prompt_templates/` 明文模板采用
[Creative Commons Attribution-ShareAlike 4.0 International](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md)。
用于 SOCKS 代理模型下载的 `desktop/resources/wheels/socksio-1.0.0-py3-none-any.whl`
采用 MIT 许可证，许可证原文保存在该 wheel 内的 `socksio-1.0.0.dist-info/LICENSE`。
分发二进制或源码时，应同时保留 GPL、该目录的 CC BY-SA 声明以及本文件中的来源与作者归属。

- [Sakuga VFX](https://github.com/finktheartist/sakuga-vfx/tree/58e1fae697fde98957d4bdad21e9ae8184bed7bf)，Copyright (c) 2026 Justin Finkelman（finktheartist），MIT。`slider.js` 调整了滑块与数值的位置计算并开放样式部件，`checkbox.js` 开放勾号样式部件；其余脚本及共享动画核心保持原版。[许可证原文](desktop/frontend/public/sakuga-tooltip-LICENSE.txt)随文件分发。
- [FlowOCR v1.0.1](https://github.com/caca2331/FlowOCR/releases/tag/v1.0.1)，caca2331，GPL-3.0-or-later。未随 Yanami Sub 安装器分发；用户确认后安装上游发布包，单独执行其 CLI。
