# Yanami Sub 0.3.3 RC1.1

Windows x64 预览版，核心仍为 FineSub 0.7.2。正式版仍为 0.3.2。

- **资源页少做重复检查**：一打开就检查，空闲时改为约每 5 秒检查一次。下载和安装仍在前台快速刷新；上一次检查没结束时，不重复发请求。
- **批处理减少写盘**：普通进度合并保存，日志继续逐行记录。追加项目、单项结果、批次结束或退出时仍保留应保存的状态，继续批次的方式不变。

从 RC1.0 升级可继续用已准备好的运行环境；首次从 FineSub 0.7.1 升级仍需重建一次。正式版用户可打开「接收预览版本更新」或手动下载安装器。完整核心更新见 [RC1.0 公告](https://github.com/tuzibuqiahuluobo/yanami-sub/releases/tag/v0.3.3-rc.1)。

## English

This preview keeps FineSub 0.7.2. The Resources page still checks immediately, then waits five seconds between idle checks. Active installs retain fast refreshes without stacking pending requests. Ordinary batch progress writes are coalesced while appends, item results, terminal states and logs are still saved. A healthy RC1.0 runtime can be reused. Stable remains on 0.3.2.
