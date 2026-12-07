# Yanami Sub 0.3.4 RC1.4（预览版）

- FlowOCR 直接识别并复用兼容的 CPU 或 NVIDIA 环境，可在工具页选择提前准备好的本机环境目录。
- 新建环境时，先校验资源缓存中的官方 FlowOCR 安装包并尝试离线安装，保留对旧版独立缓存的复用，只有缺少依赖才联网。
- CPU 与 NVIDIA 分开校验，不混装，不替换 FineSub 的 Python 包。已有 OCR 模型目录保持不变。

核心仍为 FineSub 0.7.3；正式版 0.3.3 不变。
