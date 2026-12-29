# Yanami Sub · MCP

先在桌面版的「资源」装好识别环境，用短视频试跑一次，然后退出桌面版。在支持 [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 的客户端加入下列配置，按实际位置修改两条路径。只指定你愿意交给 Agent 处理的本地素材文件夹，不要用整个盘。

Prepare the runtime and test one file in the desktop app, then close it. Adjust both absolute paths. Only grant access to a dedicated local media folder.

```json
{
  "mcpServers": {
    "yanami-sub": {
      "command": "G:/Yanami Sub/Yanami Sub.exe",
      "args": ["--mcp", "--root", "E:/Media"]
    }
  }
}
```

试着告诉 Agent：「用 Yanami Sub 给 clip.mp4 生成原始字幕，定期查看进度，完成后告诉我字幕路径。」

| [Tool](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) | Arguments | 用途 |
| --- | --- | --- |
| start_task | `{"path":"clip.mp4"}` | 相对路径，本地语音识别 / Local ASR |
| task_status | `{"task_id":"…"}` | 状态与输出路径 / State and outputs |
| resume_task | `{"task_id":"…"}` | 继续中断任务 / Resume |
| cancel_task | `{"task_id":"…"}` | 停止当前任务 / Cancel |

只有在 args 末尾加入 `"--allow-translation"` 后才允许传 `"translate":true`。翻译使用已配置的模型，可能发送内容、消耗额度。这不是给 Agent 本身设置的系统沙箱。

Keep the client connected until completion. One task at a time. Only tasks started in this session are accessible. Add `--allow-translation` and pass `"translate":true` to opt into configured models, which may transmit content and incur charges.

首次启动任务后服务独占桌面实例，断开连接会停止仍在运行的任务。请在退出客户端后到「历史记录」查看日志、继续中断的任务。服务不开放网络端口，不提供读取密钥、删除、投稿或任意命令执行接口。
