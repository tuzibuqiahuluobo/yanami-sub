"""Local MCP stdio adapter. No listener, shell commands or arbitrary bridge dispatch."""
import argparse
from contextlib import ExitStack, redirect_stdout
import json
import os
from pathlib import Path
import sys

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
MEDIA = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".mp3", ".m4a", ".wav", ".flac", ".aac", ".ogg"}


def pipe(stream, reading):
    if stream is not None:
        return stream.buffer
    # Windows GUI builds have no Python console streams. Use inherited pipes only.
    import ctypes
    import msvcrt
    get = ctypes.windll.kernel32.GetStdHandle
    get.restype = ctypes.c_void_p
    handle = get(-10 if reading else -11)
    fd = msvcrt.open_osfhandle(handle, os.O_BINARY | (os.O_RDONLY if reading else os.O_WRONLY))
    return os.fdopen(fd, "rb" if reading else "wb")


class Server:
    def __init__(self, root, translate, factory):
        self.root = root
        self.translate = translate
        self.factory = factory
        self.bridge = None
        self.ids = set()
        self.ready = False

    def tools(self):
        tools = []
        for name, description in (
            ("start_task", "Generate subtitles from a media path relative to the configured root. Default: local ASR."),
            ("task_status", "Get state and output paths for this session's task."),
            ("resume_task", "Continue an interrupted task in place. Translation can consume quota."),
            ("cancel_task", "Stop a running task in this session."),
        ):
            fields = {"task_id": {"type": "string"}}
            if name == "start_task":
                fields = {"path": {"type": "string"}}
                if self.translate:
                    fields["translate"] = {"type": "boolean", "description": "Use configured models; may send content and cost money."}
            tools.append({"name": name, "description": description, "inputSchema": {
                "type": "object", "properties": fields, "required": [next(iter(fields))], "additionalProperties": False}})
        return tools

    def call(self, name, args):
        if not isinstance(args, dict):
            raise ValueError("Expected arguments object")
        if name == "start_task":
            raw = args.get("path")
            translate = args.get("translate", False)
            if (not isinstance(raw, str) or ":" in raw or Path(raw).anchor or ".." in Path(raw).parts
                    or type(translate) is not bool or set(args) - ({"path", "translate"} if self.translate else {"path"})):
                raise ValueError("Use a relative media path and permitted options only")
            media = (self.root / raw).resolve()
            if not media.is_relative_to(self.root) or media.suffix.lower() not in MEDIA or not media.is_file():
                raise ValueError("Media missing or outside configured root")
            if not self.bridge:
                self.bridge = self.factory()
            result = self.bridge.start_task({"input": str(media), "knowledge": "none", "asr": "local",
                                             "stage": "final-srt" if translate else "raw-srt"})
        else:
            key = args.get("task_id")
            if set(args) != {"task_id"} or not isinstance(key, str) or key not in self.ids:
                raise ValueError("Unknown session task")
            if name == "task_status":
                job = next(j for j in self.bridge.jobs.history() if j.task_id == key)
                return self.summary(job.model_dump(mode="json", exclude={"events", "request"}))
            if name == "resume_task":
                result = self.bridge.resume_task(key)
            elif name == "cancel_task":
                result = self.bridge.cancel_task(key)
            else:
                raise ValueError("Unknown tool")
        if not result["ok"]:
            raise ValueError(result["error"]["message"])
        job = result["data"]
        self.ids.add(job["task_id"])
        return self.summary(job)

    @staticmethod
    def summary(job):
        return {k: job[k] for k in ("task_id", "state", "outputs")}

    def dispatch(self, req):
        if not isinstance(req, dict) or req.get("jsonrpc") != "2.0" or not isinstance(req.get("method"), str):
            return {"id": None, "error": {"code": -32600, "message": "Invalid request"}}
        if "id" not in req:
            return None
        method, params = req["method"], req.get("params", {})
        reply = {"id": req["id"]}
        if not isinstance(params, dict):
            reply["error"] = {"code": -32602, "message": "Invalid params"}
        elif method == "initialize":
            version = params.get("protocolVersion")
            self.ready = True
            reply["result"] = {"protocolVersion": version if version in VERSIONS else VERSIONS[0],
                               "capabilities": {"tools": {}}, "serverInfo": {"name": "yanami-sub", "version": "1.0.0"}}
        elif method == "ping":
            reply["result"] = {}
        elif self.ready and method == "tools/list":
            reply["result"] = {"tools": self.tools()}
        elif self.ready and method == "tools/call":
            try:
                content = json.dumps(self.call(params.get("name"), params.get("arguments")), ensure_ascii=False)
                failed = False
            except ValueError as error:
                content, failed = str(error), True
            except Exception:
                content, failed = "Task unavailable. Check desktop resources and task logs.", True
            reply["result"] = {"content": [{"type": "text", "text": content}], "isError": failed}
        else:
            reply["error"] = {"code": -32601, "message": "Initialize first or check method"}
        return reply


def serve(argv, preflight, activate):
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--allow-translation", action="store_true")
    options = parser.parse_args(argv)
    if not options.root.is_absolute() or not options.root.is_dir():
        return 2
    reader, writer = pipe(sys.stdin, True), pipe(sys.stdout, False)
    with ExitStack() as stack:
        stack.enter_context(redirect_stdout(sys.stderr or stack.enter_context(open(os.devnull, "w"))))

        def factory():
            from desktop.backend.launcher.instance import acquire_instance
            guard = acquire_instance()
            if guard is None:
                raise ValueError("Close the Yanami Sub desktop window first.")
            with ExitStack() as resources:
                resources.callback(guard.close)
                if not preflight():
                    raise ValueError("Installation requires repair")
                activate()
                from desktop.backend.launcher.main import (
                    create_backend_services, resolve_application_paths, resolve_application_root, DesktopBridge,
                )
                jobs, batches, service, settings = create_backend_services(resolve_application_paths(resolve_application_root()))
                resources.callback(service.install_manager.shutdown)
                resources.callback(batches.shutdown)
                resources.callback(jobs.shutdown)
                bridge = DesktopBridge(jobs=jobs, batches=batches, resources=service,
                                       resource_installs=service.install_manager, settings=settings)
                stack.enter_context(resources.pop_all())
                return bridge

        server = Server(options.root.resolve(), options.allow_translation, factory)
        while line := reader.readline(1048577):
            if len(line) > 1048576:
                return 2
            try:
                reply = server.dispatch(json.loads(line))
            except (ValueError, RecursionError):
                reply = {"id": None, "error": {"code": -32700, "message": "Parse error"}}
            if reply:
                writer.write((json.dumps({"jsonrpc": "2.0", **reply}) + "\n").encode())
                writer.flush()
    return 0
