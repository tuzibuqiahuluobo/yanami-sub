"""Adapter for the standalone upstream CLI. Never import it into FineSub."""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import subprocess
import threading
import uuid

from finesub_bootstrap.downloader import download_asset
from finesub_bootstrap.models import DownloadAsset
from finesub_bootstrap.processes import terminate_process_tree


VERSION = "1.0.1"
WHEEL_NAME = f"flowocr-{VERSION}-py3-none-any.whl"
WHEEL = DownloadAsset(url=f"https://github.com/caca2331/FlowOCR/releases/download/v{VERSION}/{WHEEL_NAME}",
                      size=992288, sha256="6ea257fffc7d3a5ba036e59e7015391589815541268f014d08a383462c66f006")
BACKENDS = ("cpu", "nvidia")
ENTRIES = frozenset(("ocr", "tracks", "gamescript", "match", "export", "render", "typeset", "burn", "models", "trt", "paths"))
FILES = frozenset(("video", "obs", "doc", "tracks", "ass", "zip", "--video"))
VIDEO_EXTENSIONS = frozenset((".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v", ".ts", ".flv", ".mpg", ".mpeg", ".wmv", ".m2ts"))
ADVANCED_CODE = frozenset(("--matcher", "--preset", "--fx", "--ort-server-extra"))
EMPTY_CHOICE = "__flowocr_empty__"
OUTPUT_NAMES = {"ocr": "observation.jsonl", "gamescript": "script.json", "match": "matched.json",
                "typeset": "overlay.ass", "burn": "burned.mp4"}


def _inside(job_dir: Path, value: str) -> Path:
    target = (job_dir / value).resolve()
    if target == job_dir or not target.is_relative_to(job_dir):
        raise ValueError("输出文件须位于本次结果目录内 / Output must stay inside this run's folder.")
    return target


def _input_path(value: str) -> str:
    path = Path(value).expanduser()
    if not path.is_absolute() or not path.is_file():
        raise ValueError(f"文件不存在或不是本地完整路径 / Choose an existing local file: {value}")
    return str(path.resolve())


def _args(entry: str, sub: str, spec: dict, values: dict, directory: Path, trusted: bool) -> list[str]:
    if not isinstance(values, dict) or any(type(key) is not str or type(v) is not str or len(v) > 16384
                                           or "\0" in v for key, v in values.items()):
        raise ValueError("无效的 FlowOCR 参数 / Invalid FlowOCR options")
    branches = {row["name"]: row for row in spec["subcommands"]}
    if (branches and sub not in branches) or (not branches and sub):
        raise ValueError("请选择一个操作 / Select a subcommand.")
    if entry == "trt" and sub in ("remove", "install") and not trusted:
        raise ValueError("请确认更改 TensorRT 组件或缓存 / Confirm the TensorRT change first.")
    fields = spec["fields"] + (branches[sub]["fields"] if sub else [])
    if set(values).difference(f["key"] for f in fields):
        raise ValueError("含当前命令不支持的参数 / Unknown option for this command")
    positionals, options = ([sub] if sub else []), []
    for field in fields:
        key = field["key"]
        val = values.get(key, "").strip()
        flags = field["options"]
        if val == EMPTY_CHOICE and "" in field["choices"] and flags:
            options.append(f"{key}=")
            continue
        if key in ("--out", "--outdir"):
            if val:
                val = str(_inside(directory, val))
            elif key == "--outdir":
                val = str(directory)
            else:
                name = "restored.script.ass" if entry == "typeset" and values.get("--restore") else OUTPUT_NAMES[entry]
                val = str(directory / name)
        if not val:
            if field["required"] and not (entry == "tracks" and values.get("--print-defaults")):
                raise ValueError(f"请填写 / Required: {key}")
            continue
        if key == "--tag" and (val in (".", "..") or re.search(r'[\\/:*?"<>|]', val)):
            raise ValueError("产物前缀不能包含路径或文件名保留字符 / Tag must be a plain file name.")
        if key in ADVANCED_CODE and not trusted:
            raise ValueError("匹配器、输出预设、特效或自定义推理解释器可能执行本地代码。请确认来源可信。 / Confirm that these extensions are trusted.")
        if key in FILES:
            val = str(_inside(directory, val)) if entry == "models" and sub == "pack" else _input_path(val)
        if not flags and key != "names":
            positionals.append(val)
        elif field["kind"] in ("flag", "switch"):
            if val not in flags:
                raise ValueError(f"无效的开关 / Invalid flag: {key}")
            options.append(val)
        elif field["kind"] == "lines":
            rows = [row.strip() for row in val.splitlines() if row.strip()]
            if len(rows) > 100:
                raise ValueError(f"参数行数过多 / Too many values: {key}")
            if not flags:
                if any(item.startswith("-") for item in rows):
                    raise ValueError(f"无效值 / Invalid value: {key}")
                positionals.extend(rows)
            elif type(field["arity"]) is int:
                if len(rows) != field["arity"] or any(row.startswith("--") for row in rows):
                    raise ValueError(f"每行一个值，共 / One value per line, count: {field['arity']}")
                options.extend([key, *rows])
            else:
                options.extend(f"{key}={row}" for row in rows)
        else:
            if field["choices"] and val not in field["choices"]:
                raise ValueError(f"无效选项 / Invalid choice: {key}")
            options.append(f"{key}={val}")
    return [*positionals, *options]


@dataclass
class Operation:
    id: str
    action: str
    root: Path
    state: str = "running"
    step: str = ""
    error: str = ""
    process: subprocess.Popen | None = None
    stopped: bool = False
    outputs: tuple[str, ...] = ()

    def snapshot(self) -> dict:
        try:
            with (self.root / "flowocr.log").open("rb") as stream:
                stream.seek(max(0, stream.seek(0, os.SEEK_END) - 8192))
                tail = stream.read().decode("utf-8", errors="replace")
        except OSError:
            tail = ""
        return {"id": self.id, "action": self.action, "state": self.state,
                "step": self.step, "error": self.error, "log": tail, "outputs": self.outputs}


class FlowOcrTool:
    def __init__(self, resources):
        self.resources = resources
        self.lock = threading.RLock()
        self.operation: Operation | None = None
        self.schemas: dict[Path, tuple[int, dict]] = {}

    def _env(self) -> dict[str, str]:
        paths = self.resources.runtime.paths
        env = {key: value for key, value in os.environ.items()
               if not key.upper().startswith(("PYTHON", "UV_", "FLOWOCR_", "FINESUB_", "YANAMI_"))
               and not key.upper().endswith(("_API_KEY", "_TOKEN"))}
        temp = paths.cache / "flowocr" / "temp"
        for path in (temp, paths.models / "flowocr"):
            path.mkdir(parents=True, exist_ok=True)
        ffmpeg = self.resources.tool_directory("ffmpeg", "ffmpeg.exe")
        if ffmpeg:
            env["PATH"] = str(ffmpeg) + os.pathsep + env.get("PATH", "")
        env.update(PYTHONUTF8="1", PYTHONUNBUFFERED="1", PYTHONNOUSERSITE="1",
                   FLOWOCR_DATA_ROOT=str(paths.models / "flowocr"), UV_CACHE_DIR=str(temp.parent / "uv"),
                   UV_NO_CONFIG="1", UV_LINK_MODE="copy", TEMP=str(temp), TMP=str(temp), TMPDIR=str(temp))
        return env

    def _venv(self, backend: str) -> Path:
        if backend not in BACKENDS:
            raise ValueError("无效的 FlowOCR 安装类型 / Invalid FlowOCR backend")
        return self.resources.runtime.paths.runtime / "flowocr" / VERSION / backend

    def _schema(self, backend: str) -> dict:
        home = self._venv(backend)
        path = home / "cli-schema.json"
        try:
            if not self._exe(backend, "python").is_file():
                return {}
            mtime = path.stat().st_mtime_ns
            cached = self.schemas.get(path)
            if not cached or cached[0] != mtime:
                doc = json.loads(path.read_text(encoding="utf-8"))
                self.schemas[path] = (mtime, doc if set(doc) == ENTRIES else {})
            return self.schemas[path][1]
        except (OSError, ValueError, TypeError):
            return {}

    def _exe(self, backend: str, name: str) -> Path:
        return self._venv(backend) / "Scripts" / f"{name}.exe"

    def status(self, backend: str = "cpu") -> dict:
        with self.lock:
            schema = self._schema(backend)
            return {"version": VERSION, "backend": backend, "schema": schema,
                    "installed": [name for name in BACKENDS if self._schema(name)],
                    "operation": self.operation.snapshot() if self.operation else None}

    def _start(self, label: str, work) -> dict:
        with self.lock:
            if self.operation and self.operation.state == "running":
                raise ValueError("已有 FlowOCR 操作在运行 / A FlowOCR operation is already running.")
            identifier = uuid.uuid4().hex
            root = (self.resources.runtime.paths.tasks / "flowocr" / identifier).resolve()
            root.mkdir(parents=True)
            op = self.operation = Operation(identifier, label, root)
            threading.Thread(target=self._complete, args=(op, work), daemon=True).start()
            return op.snapshot()

    def _complete(self, op: Operation, work) -> None:
        try:
            op.outputs = tuple(work(op) or ())
        except Exception as error:
            op.error = str(error)
            with self.lock:
                op.state = "cancelled" if op.stopped else "failed"
        else:
            with self.lock:
                op.state = "cancelled" if op.stopped else "completed"

    def _run(self, op: Operation, step: str, args: list, env: dict, *, output: Path | None = None) -> None:
        with (output or op.root / "flowocr.log").open("ab") as stream:
            with self.lock:
                op.step = step
                if op.stopped:
                    raise ValueError("已取消 / Cancelled")
                if output is None:
                    stream.write(f"\n--- {step} ---\n".encode("utf-8")); stream.flush()
                child = op.process = subprocess.Popen(
                    [str(x) for x in args], cwd=op.root, env=env, stdout=stream,
                    stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
            try:
                code = child.wait()
            finally:
                with self.lock:
                    op.process = None
            if code or op.stopped:
                if output is not None:
                    with (op.root / "flowocr.log").open("ab") as log:
                        log.write(output.read_bytes()[-8192:])
                raise ValueError(f"{step} 未完成（退出码 {code}），请查看运行日志 / See run log.")

    def install(self, backend: str) -> dict:
        home = self._venv(backend)
        runtime = self.resources.runtime
        if not runtime.python_executable.is_file():
            raise ValueError("请先在资源页安装 Python 运行环境 / Install Python from Resources first.")

        def work(op):
            uv = runtime.uv_executable()
            env = self._env()
            op.step = "Download & verify FlowOCR wheel"
            wheel = download_asset(WHEEL, runtime.paths.cache / "flowocr" / WHEEL_NAME,
                                   lambda _progress: None, should_pause=lambda: op.stopped)
            self._run(op, "Python venv", [uv, "venv", "--allow-existing", "--no-python-downloads", "--python", runtime.python_executable, home], env)
            py = self._exe(backend, "python")
            self._run(op, "Install FlowOCR", [uv, "pip", "install", "--python", py, f"{wheel}[{backend},learned]"], env)
            self._run(op, "Check OCR runtime", [py, "-I", "-c", "import cv2, onnxruntime, sklearn"], env)
            schema_file = op.root / "schema.json"
            script = runtime.app_source / "desktop" / "backend" / "worker" / "flowocr_schema.py"
            self._run(op, "Read FlowOCR options", [py, "-I", "-X", "utf8", script], env, output=schema_file)
            doc = json.loads(schema_file.read_text(encoding="utf-8"))
            if set(doc) != ENTRIES:
                raise ValueError("FlowOCR 命令清单与预期版本不符 / Unexpected FlowOCR CLI manifest.")
            tmp = home / "cli-schema.tmp"
            tmp.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            tmp.replace(home / "cli-schema.json")

        return self._start(f"install-{backend}", work)

    def run(self, backend: str, entry: str, sub: str, values: dict, trusted: bool) -> dict:
        schema = self._schema(backend)
        if not schema:
            raise ValueError("请先安装所选 FlowOCR 环境 / Install the selected FlowOCR runtime first.")
        if entry not in ENTRIES and entry != "quick":
            raise ValueError("未识别的 FlowOCR 操作 / Unknown FlowOCR command.")
        if entry in ("ocr", "quick", "burn") and not self.resources.tool_directory("ffmpeg", "ffmpeg.exe"):
            raise ValueError("请先在资源页配置 FFmpeg / Install FFmpeg from Resources first.")

        def work(op):
            env = self._env()
            if entry == "quick":
                if not isinstance(values, dict) or set(values).difference({"video", "--quality", "--ocr-lang", "--start", "--end"}):
                    raise ValueError("无效的快速提取配置 / Invalid quick-extract options")
                ocr_values = values if backend != "cpu" else {**values, "--device": "cpu", "--hwaccel": EMPTY_CHOICE}
                args = _args("ocr", "", schema["ocr"], ocr_values, op.root, False)
                video = Path(_input_path(values.get("video", "")))
                if video.suffix.lower() not in VIDEO_EXTENSIONS:
                    raise ValueError("请选择视频文件，不支持纯音频 / Select a video file, not audio.")
                self._run(op, "1/2 · OCR", [self._exe(backend, "flowocr-ocr"), *args], env)
                self._run(op, "2/2 · SRT", [self._exe(backend, "flowocr-tracks"), str(op.root / OUTPUT_NAMES["ocr"]),
                                       "--outdir", op.root, "--tag", video.stem], env)
            else:
                args = _args(entry, sub, schema[entry], values, op.root, trusted is True)
                self._run(op, f"flowocr-{entry} {sub}".strip(), [self._exe(backend, f"flowocr-{entry}"), *args], env)
            return sorted(str(path.relative_to(op.root)) for path in op.root.rglob("*")
                          if path.is_file() and path.name != "flowocr.log" and path.resolve().is_relative_to(op.root))[:300]

        return self._start(entry, work)

    def output(self, identifier: str, relative: str) -> Path:
        with self.lock:
            if not self.operation or self.operation.id != identifier:
                raise ValueError("未找到这次 FlowOCR 操作 / FlowOCR operation not found.")
            root = self.operation.root
            if relative == "":
                return root
            path = _inside(root, relative)
            if not path.is_file():
                raise ValueError("未找到产物 / Output not found.")
            return path

    def cancel(self) -> None:
        with self.lock:
            if not self.operation or self.operation.state != "running":
                return
            self.operation.stopped = True
            process = self.operation.process
        if process and process.poll() is None:
            terminate_process_tree(process)
