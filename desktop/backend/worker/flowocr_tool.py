"""Adapter for the standalone upstream CLI. Never import it into FineSub."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
from itertools import chain, islice
import json
import os
from pathlib import Path
import re
import subprocess
import threading
import time
import uuid

from finesub_bootstrap.downloader import download_asset
from finesub_bootstrap.fsops import write_atomic
from finesub_bootstrap.models import DownloadAsset
from finesub_bootstrap.processes import terminate_process_tree

from desktop.backend.resources.python_interpreter import common_install_locations, load_configured_interpreter

VERSION = "1.0.1"
WHEEL_NAME = f"flowocr-{VERSION}-py3-none-any.whl"
WHEEL = DownloadAsset(url=f"https://github.com/caca2331/FlowOCR/releases/download/v{VERSION}/{WHEEL_NAME}",
                      size=992288, sha256="6ea257fffc7d3a5ba036e59e7015391589815541268f014d08a383462c66f006")
MODEL_PACK_NAME = f"flowocr-models-{VERSION}.zip"
MODEL_PACK = DownloadAsset(url=f"https://github.com/caca2331/FlowOCR/releases/download/v{VERSION}/{MODEL_PACK_NAME}",
                           size=138758630, sha256="cc08b988ce27c3da2ceaadb3bd5067fd4cd9ce3542fe6283088e4d2bb243eb30")
BACKENDS = ("cpu", "nvidia")
ENTRIES = frozenset(("ocr", "tracks", "gamescript", "match", "export", "render", "typeset", "burn", "models", "trt", "paths"))
FILES = frozenset(("video", "obs", "doc", "tracks", "ass", "zip", "--video"))
VIDEO_EXTENSIONS = frozenset((".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v", ".ts", ".flv", ".mpg", ".mpeg", ".wmv", ".m2ts"))
ADVANCED_CODE = frozenset(("--matcher", "--preset", "--fx", "--ort-server-extra"))
EMPTY_CHOICE = "__flowocr_empty__"
OUTPUT_NAMES = {"ocr": "observation.jsonl", "gamescript": "script.json", "match": "matched.json",
                "typeset": "overlay.ass", "burn": "burned.mp4"}


def _installed_pythons(user_data: Path, backend: str):
    """Enumerate known locations, then let the FlowOCR probe check compatibility."""
    preferred = load_configured_interpreter(user_data)
    if preferred:
        yield preferred
    profile = Path.home()
    roots = [Path(os.environ[name]) for name in ("VIRTUAL_ENV", "CONDA_PREFIX") if os.environ.get(name)]
    roots.extend((profile / "FlowOCR/.venv", profile / f"FlowOCR/env-{backend}",
                  profile / ".venvs/flowocr", profile / f".venvs/flowocr-{backend}",
                  profile / ".virtualenvs/flowocr", profile / ".local/share/pipx/venvs/flowocr"))
    if os.environ.get("UV_TOOL_DIR"):
        roots.append(Path(os.environ["UV_TOOL_DIR"]) / "flowocr")
    if os.environ.get("APPDATA"):
        roots.append(Path(os.environ["APPDATA"]) / "uv/data/tools/flowocr")
    try:
        with (profile / ".conda/environments.txt").open(encoding="utf-8", errors="replace") as registry:
            roots.extend(Path(line.strip()) for line in registry.read(32_768).splitlines())
    except OSError:
        pass
    roots.extend(Path(value.strip().strip('"')) for value in os.environ.get("PATH", "").split(os.pathsep))
    for root in roots:
        if root.is_absolute() and not root.drive.startswith("\\\\"):
            yield root / "python.exe"
            if root.name.lower() != "scripts":
                yield root / "Scripts/python.exe"
    yield from common_install_locations()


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
        self.schemas: dict[tuple[Path, str], tuple[tuple[int, int], dict]] = {}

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
                   FLOWOCR_DATA_ROOT=str(paths.models / "flowocr"), UV_CACHE_DIR=str(paths.cache / "uv"),
                   UV_NO_CONFIG="1", UV_LINK_MODE="copy", TEMP=str(temp), TMP=str(temp), TMPDIR=str(temp))
        return env

    def _venv(self, backend: str) -> Path:
        if backend not in BACKENDS:
            raise ValueError("无效的 FlowOCR 安装类型 / Invalid FlowOCR backend")
        return self.resources.runtime.paths.runtime / "flowocr" / VERSION / backend

    @staticmethod
    def _scripts(python: Path) -> Path:
        return python.parent if python.parent.name.lower() == "scripts" else python.parent / "Scripts"

    def _inspect(self, backend: str, python: Path, *, refresh: bool = False, probe: bool = True,
                 timeout: float = 25) -> dict:
        scripts = self._scripts(python)
        site = scripts.parent / "Lib" / "site-packages"
        stamp = (python.stat().st_mtime_ns, site.stat().st_mtime_ns)
        if not (site / f"flowocr-{VERSION}.dist-info").is_dir():
            raise ValueError(f"找不到 FlowOCR {VERSION} / FlowOCR {VERSION} is not installed here")
        if not all((scripts / f"flowocr-{name}.exe").is_file() for name in ENTRIES):
            raise ValueError("FlowOCR 命令不完整 / FlowOCR command files are incomplete")
        key = (python, backend)
        cached = self.schemas.get(key)
        if cached and cached[0] == stamp and not refresh:
            return cached[1]
        if not probe:
            return {}

        runtime = self.resources.runtime
        script = runtime.app_source / "desktop/backend/worker/flowocr_schema.py"
        self.schemas[key] = (stamp, {})
        try:
            result = subprocess.run(
                [str(python), "-I", "-B", "-X", "utf8", str(script), backend, VERSION],
                cwd=scripts, env=self._env(), capture_output=True, timeout=timeout,
                encoding="utf-8", errors="replace",
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
        except subprocess.TimeoutExpired as error:
            raise ValueError("检查 FlowOCR 环境超时 / Runtime check timed out") from error
        if result.returncode:
            message = result.stderr.strip().splitlines()
            raise ValueError(message[-1][:500] if message else "FlowOCR 环境检查失败 / Runtime check failed")
        try:
            doc = json.loads(result.stdout.strip().splitlines()[-1])
            if not isinstance(doc, dict) or set(doc) != ENTRIES:
                raise ValueError("Unexpected FlowOCR CLI manifest")
        except (IndexError, ValueError) as error:
            raise ValueError("无法读取 FlowOCR 命令清单 / Could not read the FlowOCR CLI options") from error
        self.schemas[key] = (stamp, doc)
        return doc

    def _remember(self, backend: str, python: Path) -> None:
        marker = self._venv(backend).with_suffix(".path")
        marker.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(marker, str(python))

    def _ready(self, backend: str, *, probe: bool = True, discover: bool = False) -> tuple[Path, dict] | None:
        home = self._venv(backend)
        runtime = self.resources.runtime
        candidates = [home / "Scripts/python.exe", runtime.python_executable]
        try:
            selected = Path(home.with_suffix(".path").read_text(encoding="utf-8").strip())
            if selected.is_absolute():
                candidates.insert(0, selected)
        except (OSError, ValueError):
            pass
        extras = islice(_installed_pythons(runtime.paths.user_data, backend), 256) if discover else ()
        started = time.monotonic() if discover else None
        seen: set[Path] = set()
        for python in chain(candidates, extras):
            if not python.is_absolute() or python in seen:
                continue
            if discover and python not in candidates and python.drive.startswith("\\\\"):
                continue
            seen.add(python)
            remaining = 25 - (time.monotonic() - started) if started is not None else 25
            if remaining <= 0:
                break
            try:
                schema = self._inspect(backend, python, probe=probe, timeout=remaining)
            except (OSError, ValueError):
                continue
            if schema:
                if python not in candidates:
                    self._remember(backend, python)
                return python, schema
        return None

    def status(self, backend: str = "cpu", *, discover: bool = False) -> dict:
        with self.lock:
            self._venv(backend)
            probe = not (self.operation and self.operation.state == "running")
            runtimes = {name: self._ready(name, probe=probe and backend == name,
                                         discover=discover and probe and backend == name) for name in BACKENDS}
            ready = runtimes[backend]
            return {"version": VERSION, "backend": backend, "schema": ready[1] if ready else {},
                    "runtime_path": str(ready[0]) if ready else "",
                    "installed": [name for name, runtime in runtimes.items() if runtime],
                    "operation": self.operation.snapshot() if self.operation else None}

    def use_environment(self, backend: str, directory: str) -> dict:
        self._venv(backend)
        folder = Path(directory)
        if not folder.is_absolute() or not folder.is_dir():
            raise ValueError("请选择现有环境目录 / Choose an existing runtime folder")
        folder = folder.resolve()
        python = next((file for file in (folder / "Scripts/python.exe", folder / "python.exe") if file.is_file()), None)
        if python is None:
            raise ValueError("所选目录中没有 python.exe / No python.exe in the selected folder")

        def work(op):
            op.step = "Check local FlowOCR environment"
            self._inspect(backend, python, refresh=True)
            with self.lock:
                if op.stopped:
                    return
                self._remember(backend, python)

        return self._start(f"reuse-{backend}", work)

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

    def _run(self, op: Operation, step: str, args: list, env: dict, *, missing_models_ok: bool = False) -> int:
        with (op.root / "flowocr.log").open("ab") as stream:
            with self.lock:
                op.step = step
                if op.stopped:
                    raise ValueError("已取消 / Cancelled")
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
            if op.stopped or (code and not (missing_models_ok and code == 3)):
                raise ValueError(f"{step} 未完成（退出码 {code}），请查看运行日志 / See run log.")
            return code

    def _prepare_ocr_models(self, op: Operation, python: Path, values: dict, env: dict) -> None:
        required = []
        if not values.get("--det-onnx", "").strip():
            required.append("det")
        if not values.get("--rec-onnx", "").strip() and values.get("--ocr-lang", "").strip() in ("", "zh", "auto"):
            required.append("rec")
        if not required:
            return
        runtime = self.resources.runtime
        inspector = runtime.app_source / "desktop/backend/worker/flowocr_schema.py"
        missing = self._run(op, "检查本地 OCR 模型 / Checking local OCR models",
                            [python, "-I", "-B", "-X", "utf8", inspector, "--check-default-models", *required],
                            env, missing_models_ok=True)
        if not missing:
            return
        cache = runtime.paths.cache / "downloads" / MODEL_PACK_NAME
        from desktop.backend.common.preflight import MIB, enforce, volumes
        enforce(volumes([(cache.parent, "OCR cache", 0 if cache.is_file() else MODEL_PACK.size / MIB),
                         (Path(env["FLOWOCR_DATA_ROOT"]) if env.get("FLOWOCR_DATA_ROOT") else cache.parent,
                          "OCR models", 2 * MODEL_PACK.size / MIB)]))
        cli = self._scripts(python) / "flowocr-models.exe"

        def download_progress(progress):
            op.step = f"下载官方 OCR 模型包 / Downloading OCR models · {progress.downloaded * 100 // MODEL_PACK.size}%"

        op.step = "准备官方 OCR 模型包 / Preparing official OCR models"
        try:
            bundle = download_asset(MODEL_PACK, cache, download_progress, should_pause=lambda: op.stopped)
            self._run(op, "校验并导入 OCR 模型 / Verify and import OCR models", [cli, "install", bundle], env)
        except Exception as error:
            if op.stopped:
                raise
            with (op.root / "flowocr.log").open("a", encoding="utf-8") as stream:
                stream.write(f"官方模型包未能使用 / Official model pack failed: {error}\n")
            try:
                self._run(op, "尝试备用模型源 / Trying alternate model source", [cli, "fetch", *required], env)
            except ValueError as fallback_error:
                if op.stopped:
                    raise
                raise ValueError(
                    f"OCR 模型未能下载或导入，不用重装 CPU／NVIDIA 环境。请检查网络，"
                    f"或从 FlowOCR GitHub 发布页下载 {MODEL_PACK_NAME}，放入 {cache.parent} 后重试。"
                    f" / Could not prepare OCR models. Check your connection or save the official {MODEL_PACK_NAME}"
                    f" to {cache.parent}, then retry."
                ) from fallback_error

    def install(self, backend: str) -> dict:
        home = self._venv(backend)
        runtime = self.resources.runtime
        def work(op):
            op.step = "Check existing FlowOCR environments"
            if self._ready(backend, discover=True):
                op.step = "Use existing FlowOCR environment"
                return
            if op.stopped:
                return
            conflict = "onnxruntime_gpu" if backend == "cpu" else "onnxruntime"
            if any((home / "Lib/site-packages").glob(f"{conflict}-*.dist-info")):
                raise ValueError("此目录的 CPU / NVIDIA 依赖不匹配，请选择正确的已有环境。 / Select an existing runtime for the correct backend.")
            if not runtime.python_executable.is_file():
                raise ValueError("请先在资源页安装 Python 运行环境，或选择已有 FlowOCR 环境 / Install Python from Resources or choose an existing FlowOCR environment.")
            from desktop.backend.common.preflight import enforce, volumes
            budget = 700 if backend == "cpu" else 4000
            enforce(volumes([(home, "FlowOCR", budget), (runtime.paths.cache, "FlowOCR cache", budget)]))
            uv = runtime.uv_executable()
            env = self._env()
            downloads = runtime.paths.cache / "downloads"
            previous_wheel = runtime.paths.cache / "flowocr" / WHEEL_NAME
            op.step = "Check local FlowOCR wheel"
            wheel = None
            for candidate in (downloads / WHEEL_NAME, previous_wheel):
                try:
                    if candidate.stat().st_size != WHEEL.size:
                        continue
                    with candidate.open("rb") as stream:
                        if hashlib.file_digest(stream, "sha256").hexdigest() == WHEEL.sha256:
                            wheel = candidate
                            break
                except OSError:
                    continue
            if wheel is None:
                op.step = "Download & verify missing FlowOCR wheel"
                wheel = download_asset(WHEEL, previous_wheel, lambda _progress: None, should_pause=lambda: op.stopped)
            self._run(op, "Python venv", [uv, "venv", "--allow-existing", "--no-python-downloads", "--python", runtime.python_executable, home], env)
            py = home / "Scripts/python.exe"
            args = [uv, "pip", "install", "--python", py, f"{wheel}[{backend},learned]"]
            if downloads.is_dir():
                args.extend(("--find-links", downloads))
            old_cache = previous_wheel.parent / "uv"
            caches = [env, {**env, "UV_CACHE_DIR": str(old_cache)}] if old_cache.is_dir() else [env]
            for cache in caches:
                try:
                    self._run(op, "Install from local packages", [*args, "--offline"], cache)
                    break
                except ValueError:
                    if op.stopped:
                        raise
            else:
                self._run(op, "Install missing dependencies", args, env)
            op.step = "Check OCR runtime"
            self._inspect(backend, py, refresh=True)

        return self._start(f"install-{backend}", work)

    def run(self, backend: str, entry: str, sub: str, values: dict, trusted: bool) -> dict:
        ready = self._ready(backend)
        if not ready:
            raise ValueError("请先安装所选 FlowOCR 环境 / Install the selected FlowOCR runtime first.")
        python, schema = ready
        scripts = self._scripts(python)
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
                self._prepare_ocr_models(op, python, values, env)
                self._run(op, "1/2 · OCR", [scripts / "flowocr-ocr.exe", *args], env)
                self._run(op, "2/2 · SRT", [scripts / "flowocr-tracks.exe", str(op.root / OUTPUT_NAMES["ocr"]),
                                       "--outdir", op.root, "--tag", video.stem], env)
            else:
                args = _args(entry, sub, schema[entry], values, op.root, trusted is True)
                if entry == "ocr":
                    self._prepare_ocr_models(op, python, values, env)
                self._run(op, f"flowocr-{entry} {sub}".strip(), [scripts / f"flowocr-{entry}.exe", *args], env)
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
