<p align="center"><img src="desktop/frontend/public/icon.png" alt="Yanami Sub 应用图标" width="96" height="96"></p>

<h1 align="center">Yanami Sub</h1>

基于 [FineSub](https://github.com/caca2331/finesub) 的 Windows 桌面字幕工作台，提供单任务、批处理、本地 Agent / API 路由、知识库、资源管理和应用内更新。

**[下载正式版 0.3.4](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.4)** · [查看更新说明](docs/release-notes-v0.3.4.md)

0.3.4 基于 [FineSub v0.7.3](https://github.com/caca2331/finesub/releases/tag/v0.7.3)，正式加入 FlowOCR 画面字幕提取、Agent CLI 一键安装和可关闭的界面动效，并修复知识库搜索与恢复区的排版。

预览版 [0.3.5 RC1.3](docs/release-notes-v0.3.5-rc.1.post3.md) 同步 FineSub 0.8.0。NVIDIA 驱动需 580+，更新后需重建运行环境。新建任务和批处理均支持 Qwen、Gemini Transcribe 1、歌曲补识别和高质量翻译旁轨。桌面转写任务关闭上游匿名统计。

### 旁轨与任务预检

新建任务选择最终字幕 → 纠错翻译 → 高级设置 → 导入旁轨。批处理请在各行分别选择。支持 SRT、VTT、ASS、SSA、B 站 XML 和 YouTube 回放聊天 JSON，合计上限 64 MiB。字幕和弹幕可以分别调整语言与偏移秒数（正数延后）。点击「生成并使用旁轨」后检查条数和时间范围。JSON 保存在任务目录的 `.side-tracks`，移除引用不删除文件。只在本地转换；高质量翻译会将相关内容发送给模型。有节目声时需启用裁判。

任务预检合并同盘需求。网络链接按暂定容量预留，未知时长不计入费用，长视频需额外空间。翻译费用按每 5 分钟一次请求和自填均价模拟，不含转写、重试和裁判等费用。设置中可查看驱动版本，知识库「检查与恢复」可查看命中和风格统计。

## 安装与开始

1. 从 [Releases](https://github.com/tuzibuqiahuluobo/yanami-sub/releases) 下载对应版本的安装器。
2. 退出旧版后安装。已有安装可选择原目录覆盖安装，无需先卸载或清空模型、任务与知识库。
3. 首次使用时在资源页准备 Python 3.12、FFmpeg 等组件；可复用本机受支持的解释器，缺失的依赖与模型按需下载。
4. 在“新建任务”选择本地音视频或粘贴链接，确认识别引擎、输出阶段与模型来源后开始。
5. 只需原始字幕时无需 LLM 凭据；需要纠错翻译时配置 API 密钥，或安装、登录对应 Agent CLI。

**[预览版 0.3.5 RC1.3](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.5-rc.1.post3) · 频道字幕**：在「工具 → 字幕下载」输入 YouTube @账号或频道链接，或在「米家三姐妹」选择原神、星铁、绝区零日服官号。点封面或标题下载单条字幕，勾选视频可按语言批量保存 SRT。默认仅人工字幕，可开启自动字幕。

- **我的订阅**：在频道旁点「订阅」。软件运行时约每 15 分钟检查新视频，往期按视频年龄分批复查；退出软件后不检查。首次读取历史字幕只建立记录。开启「特别关注」后约每 30 分钟复查该视频，优先检查常用语言的人工字幕修订。实际时间受网络、任务数量和限速影响。
- **手动检查**：可查最新、查已知缺失、重试失败或完整扫描；完整扫描可能耗时较长，支持暂停和继续。首次扫描前就有的字幕无法区分是否刚刚补上。
- **自动保存**：在各账号下选语言和目录，按勾选顺序优先或保存所有选中语言；默认只保存新发现的变化，可选补齐历史。原文件不覆盖，修订可手动另存。下载记录可导出 JSON 备份，不含保存目录或字幕正文。仅下载有权使用的字幕。

URL 下载还需要 yt-dlp。首次准备运行环境、模型、URL 下载和在线模型需要可用网络。大文件目录可在应用中迁移；占用随引擎和模型增加，不建议只预留几 GB。

选定网络链接后，应用会检查可下载的视频档位。只有存在真实选择时才显示格式、画质或帧率；不调整就使用默认下载档位。单独下载 YouTube 已有字幕请在「工具 → YouTube 字幕下载」选择轨道与 SRT、VTT 或 TXT，不需要下载视频或调用模型。

## 识别引擎怎么选

| 引擎 | 运行位置与用途 | 注意事项 |
| --- | --- | --- |
| Whisper（默认） | 本地分离、识别、稳定化 | 不把音频交给云端识别服务；GPU 推荐，部分计算可回退 CPU |
| 本地 MOSS | 本地一体转写与说话人标注 | NVIDIA RTX 30 系列或更新，至少 8 GB 显存；首用额外下载约 1.7 GB 模型并编译内核 |
| 混合转写 | MAI2、Scribe 或 Gemini Transcribe 1 生成文字与时间轴，本地 MOSS 标记说话人 | 同时需要所选云端凭据和可运行本地 MOSS 的 NVIDIA 显卡 |
| Gemini Transcribe 1 | 云端一体转写 | 默认免费，仅本次可选付费回退 |
| Qwen-Audio 3.1 | 云端一体转写 | 百炼北京地域 QWEN_ASR，可能计费 |
| MOSS Pro | 云端一体转写 | 配置 MOSS_PRO；超免费额度使用余额须在本次任务中明确开启，默认关闭 |
| MAI-Transcribe-2.5 | 云端一体转写 | 支持 Vercel AI Gateway、OpenRouter 或 Azure，额度随账号 |
| ElevenLabs Scribe | 云端一体转写 | 在设置中填写 ElevenLabs 凭据，额度随账号 |

**选择云端引擎并开始任务，会将音频上传给对应服务商。** 额度、价格和模型可用性以账号为准，不保证永久免费。云端原始回答缓存用于续跑，请勿随意删除。切换引擎不会覆盖已有识别产物；要重新识别请新建任务。

中文素材通常只纠错和基础润色、不翻译；普通话识别会转为简体。具体语言判断和产物语义见 [上游中文素材说明](https://github.com/caca2331/finesub/blob/v0.7.1/docs/manual/chinese.md)。

### 提取视频画面里的字幕

画面里已经有字幕或其他文字时，可用 [FlowOCR 1.0.1](https://github.com/caca2331/FlowOCR/releases/tag/v1.0.1) 识别。新建任务选好本地视频后，点击「提取画面字幕 · FlowOCR」，或直接进入「工具 → FlowOCR」。

首次使用选 CPU（兼容性优先）或 NVIDIA（需兼容 CUDA 13 的驱动）。快速提取输出带时间轴的 SRT；工具页也能逐步调整识别范围、建轨、剧本匹配、字幕导出、排版与烧录等参数。画面文字与语音转写仍各走各的流程；视频不上载，OCR 不调用付费翻译模型。FlowOCR 是独立安装运行的 GPL-3.0-or-later 项目，未把其 Python 包打进 Yanami Sub 安装器。

点击「安装 CPU／NVIDIA 环境」会先查资源页配置和本机常见位置（包括 PATH、当前虚拟环境和 Conda 登记的环境）。找到兼容的就直接复用并记住路径，找不到才请你确认安装。放在其他位置的环境，可以用「选择已有环境」指定含 `Scripts/python.exe` 或 `python.exe` 的目录。安装会先用 `cache/downloads` 里的官方安装包和依赖缓存，只下载缺失内容；CPU 与 NVIDIA 分开验证，已有 OCR 模型继续复用。

默认识别模型缺失或损坏时，Yanami Sub 会校验并导入 [FlowOCR 官方模型包](https://github.com/caca2331/FlowOCR/releases/tag/v1.0.1)。只要模型完整就不会下载。如果网络不通，可把官方 `flowocr-models-1.0.1.zip` 放进 `cache/downloads` 后重试，不用重装 CPU 或 NVIDIA 环境。

## 纠错翻译与本地 Agent

- “自动”优先可用免费 API，没有时使用本地 Agent；也可明确指定 API、某个 Agent 或手动模型路由。
- 设置中每个 Agent 有独立配置入口，路径用文件选择器指定；Codex 有自己的服务档位设置。通用超时、并发与路由仍为公共设置。
- 打开「设置 → 模型路由与本地 Agent → 配置」，Antigravity、Claude Code、Codex、DeepSeek Harness CLI 和 CodeBuddy 都可确认后一键安装。Codex 与 CodeBuddy 需要 Node.js 与 npm。展开「安装与登录」可复制手动命令、查看验证和账号／API Key 步骤；安装不会替你登录或调用模型。
- CLI 就绪只表示程序、版本和所需能力可用，**不代表已登录、有模型权限或有剩余额度**。
- CodeBuddy 使用独立 CLI，不复用旧 WorkBuddy 桌面凭据。自动尝试所有 Agent 不会擅自启用可能扣积分的 CodeBuddy 路由。
- 标准档适合多数任务；精细档可能增加裁判、校对与耗时；快速预设倾向纯文本。实际步骤取决于预设和显式选项。
- 切换任务预设保留知识库读写选择，不再通过“使用预设默认参数”复选框把更新模式覆盖为只读。
- 模型失败会给出认证、额度、限流、权限或网络等排查方向；不能确定时明确说明可能性。仅交付原始字幕时会标明纠错已跳过，不冒充完整成功。

本地 Agent 也可能向其供应商发送任务内容，并非离线模型；联网、音视频支持与计费取决于具体模型和账号。

## 批处理、知识库与日志

- 批处理复用单任务的处理设置，支持本地文件与链接、并发、重试、续跑和运行中追加。
- 通过队列的「单项设置」给某一条指定下载档位、输出名称、补充视频或人工精修字幕。同一批次的翻译项目须使用相同的纠错媒体（纯文本、音频或视频）；不同设置请拆成不同批次。翻译失败但保留原字幕时，点「仅补译这条」复用本条的识别断点。
- 知识库支持浏览、修订、任务反馈、双语字幕材料、预览提案后应用、维护及共享。双语文本可作为术语与润色证据，不等同于音频误听证据。
- 在「知识库 → 条目」可搜索名称、别名或简介，再按类别筛选。要撤销一次修改，在「检查与恢复 → 修订历史」选择「回退」；要重新启用停用的条目，使用列表下方独立的「恢复已停用条目」区。
- 从已有任务精修学习时，可选择单次任务或已完成翻译的批次项目，再选人工精修字幕。自动定位失效时，在“原文件已移动？补选原任务字幕”中选择未经精修的原任务 SRT；如果识别和纠错记录已经丢失，可改用“导入双语字幕”。先生成、审阅，再确认写入；应用同一份提案不重新调用模型。
- “记住上次使用的设置”控制任务、批处理及知识库选项恢复；不记忆任务文件、正文、凭据或一次性的 MOSS 付费许可。
- 每个任务有带时间戳的日志；实际响应模型与候选顺序分开记录。设置底部可查看任务日志及应用日志位置。
- 本地媒体的交付字幕发布到源文件旁；内部产物留在受管目录。名字冲突或已有字幕被人工修改时保守保留，不直接覆盖。
- 反馈页可按重现步骤、预期、实际结果和环境生成 Issue 草稿，把所选日志和截图打包到本机。审阅后可在默认浏览器提交；已登录的 GitHub CLI 可直接提交脱敏摘要，截图需要其支持 `--attach`，完整 ZIP 仍在浏览器附加。仓库是公开的，请先检查正文与附件。启用中间产物清理时，任务/批次仍保留轻量产物记录（种类及大小，不含内容）。

## 从 0.2.x 升级

本次按新依赖锁核对并重建运行环境，首个任务准备可能较慢。用户数据和模型缓存应保留。

- 自定义 model_catalog.psv 改为 model_catalog.toml。在设置中预览转换、核对变更，再备份并应用；已下线模型不会偷偷换成其他模型。
- 显式设置 FINESUB_MODEL_CATALOG 指向 PSV 时，请按上游转换命令生成 TOML，并手动更新环境变量路径；同时存在新旧目录时先人工审阅。
- [api] proxy 不支持 SOCKS，请填写代理软件的 HTTP 端口，不能用 SOCKS 端口代替。
- 旧任务显式选项会保留；精细档行为和耗时可能变化。跨核心版本续跑时部分未完成的 LLM 窗口需要重做，已交付成品不因此改写。
- 正式版默认只接收更高正式版；开启“接收预览版本更新”后可接收更高 RC。预览版默认能接收更高 RC 和正式版，不会降级。

更新分析与验证范围见 [0.7.0 合并计划](desktop/docs/core070-update-plan.md)，操作指南见 [中文使用说明](docs/usage.zh-CN.md)。

界面动效可在「设置 → 外观与音效」一键关闭；关闭后帮助提示仍会显示。

## 知识库怎么共享

在“知识库 → 社区共享”选择一种方式：

- **发给朋友，不用服务器**：选择条目 → 导出 `.md` → 把文件发给对方。接收方选择同名、同类别目标条目 → 选择文件并预览 → 确认导入。没有目标时先在“条目”页创建。只交换正文，不含密钥、任务、日志或修订历史，不是完整备份。导入会修订目标，可能移除文件中未包含的内容，务必先核对；导出不覆盖同名文件。
- **获取社区更新**：直接点击“下载社区更新并合并”，无需注册或填写地址；有冲突时核心保留本地修改并记录冲突。服务在线状态由社区维护者决定。
- **向社区投稿**：首次注册 → 选择条目 → 标记可共享 → 提交审核 → 用报告中的队列编号查询。只有标记内容上传，投稿不等于审核通过；请先检查正文隐私。
- **其他服务器**：展开可选设置，填写维护者给出的 HTTPS 地址（HTTP 仅限 localhost），不是 GitHub 仓库链接或本机目录。留空使用上游配置或内置地址。维护者审核和冲突修复在高级区域，执行模型修复/审核可能消耗额度。

本地文件交换不调用模型、不联网。联网拉取继续使用上游签名与防回滚校验，桌面端不会绕过校验来强行合并。详细步骤见 [共享指南](docs/knowledge-sharing.zh-CN.md)。

视频封装与字幕压制目前仅完成[可行性和风险评估](desktop/docs/video-encoding-assessment.md)，**尚未加入应用**；建议先做可切换软字幕封装，再单独提供烧录字幕。

## 系统与数据

Windows 10 / 11，64 位。Whisper 建议至少 8 GB 内存；支持的 NVIDIA GPU 可加速，具体模型要求见 [上游手册](https://github.com/caca2331/finesub/tree/v0.7.0/docs/manual)。本地 MOSS 不适用于 CPU 或低于要求的显卡。

- 设置、加密 API Key、知识库与历史：%LOCALAPPDATA%/FineSub/user-data。
- 运行环境、模型、缓存、任务：默认位于安装目录，可在应用中迁移。
- 数据目录沿用 FineSub 名称，以兼容同机 CLI。卸载前先备份重要知识库、字幕与凭据。

## 开发、构建与来源

- [桌面端维护与发布](desktop/README_DEV.md) · [GitHub Actions 构建](desktop/docs/cloud-build.md)
- [核心兼容矩阵](docs/core-compatibility.md) · [来源与第三方许可](NOTICE.md)
- 核心固定提交：[3ffc8ea](https://github.com/caca2331/finesub/tree/3ffc8ea07e4ba27599c2c3f32108570a2ce716da)，由 [core-source.json](desktop/resources/core-source.json) 管理。
- 桌面迁移锚点：[FineSub 0.5.0pre/desktop](https://github.com/caca2331/finesub/tree/0.5.0pre/desktop)。

维护者：[tuzibuqiahuluobo](https://github.com/tuzibuqiahuluobo)。FineSub 原作者 / 上游维护者：[caca2331](https://github.com/caca2331)。桌面署名贡献者：caca2331、tuzibuqiahuluobo、回不去的星光。

界面动效感谢 [Justin Finkelman（finktheartist）](https://github.com/finktheartist) 创作的 [Sakuga VFX](https://github.com/finktheartist/sakuga-vfx)。Yanami Sub 基于原版接入这些控件，并适配了滑条和勾选框的尺寸。组件继续遵循 [MIT 许可证及原版权声明](desktop/frontend/public/sakuga-tooltip-LICENSE.txt)，完整文本随安装包分发。

## 许可证

[GNU GPL v3 or later](LICENSE)。随包 FineSub prompt 模板按 [CC BY-SA 4.0](https://github.com/caca2331/finesub/blob/v0.7.0/src/finesub/llm/prompt_templates/LICENSE.md) 授权。再分发请保留来源、作者与对应许可。
