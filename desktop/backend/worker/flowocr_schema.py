"""Run only in the separately installed FlowOCR interpreter, never FineSub's."""
from __future__ import annotations

import argparse
from importlib.metadata import PackageNotFoundError, distribution, entry_points, version
import json
import sys
from unittest.mock import patch


def describe(parser: argparse.ArgumentParser) -> tuple[list, list]:
    fields, commands = [], []
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            help_by_name = {row.dest: row.help for row in action._choices_actions}
            for name, child in action.choices.items():
                fields_below, _ = describe(child)
                commands.append({"name": name, "help": help_by_name.get(name), "fields": fields_below})
            continue
        if isinstance(action, argparse._HelpAction) or action.help == argparse.SUPPRESS:
            continue
        options = sorted(action.option_strings, key=lambda key: not key.startswith("--"))
        fmt = parser._get_formatter()
        hint = fmt._expand_help(action) if action.help else ""
        kind = ("switch" if isinstance(action, argparse.BooleanOptionalAction) else
                "flag" if action.nargs == 0 else "lines" if isinstance(action, argparse._AppendAction)
                or action.nargs in ("*", "+") or isinstance(action.nargs, int) else "value")
        fields.append({"key": options[0] if options else action.dest, "options": options,
                       "required": action.required and (bool(action.option_strings) or action.nargs not in ("*", "?")), "kind": kind, "arity": action.nargs,
                       "choices": [str(item) for item in action.choices] if action.choices is not None else [],
                       "default": str(action.default) if action.default not in (None, "", [], argparse.SUPPRESS) else "",
                       "help": hint, "type": getattr(action.type, "__name__", "str"),
                       "implicit": str(action.const) if action.nargs == "?" and action.const is not None else ""})
    return fields, commands


def validate_runtime(backend: str, expected: str) -> None:
    from packaging.requirements import Requirement

    if sys.version_info[:2] != (3, 12) or version("flowocr") != expected:
        raise ValueError(f"需要 Python 3.12 和 FlowOCR {expected} / Requires Python 3.12 and FlowOCR {expected}")
    if backend not in ("cpu", "nvidia"):
        raise ValueError("Unknown FlowOCR backend")
    conflict = "onnxruntime-gpu" if backend == "cpu" else "onnxruntime"
    try:
        version(conflict)
    except PackageNotFoundError:
        pass
    else:
        raise ValueError(f"{conflict} 与所选环境不匹配 / {conflict} conflicts with {backend}")
    for row in distribution("flowocr").requires or ():
        requirement = Requirement(row)
        if requirement.marker is not None and not requirement.marker.evaluate({"extra": backend}):
            continue
        if not requirement.specifier.contains(version(requirement.name), prereleases=True):
            raise ValueError(f"依赖版本不兼容 / Incompatible dependency: {requirement}")
    import cv2
    import onnx
    import onnxruntime as ort

    cuda = "CUDAExecutionProvider" in ort.get_available_providers()
    if cuda != (backend == "nvidia"):
        raise ValueError("ONNX Runtime 后端与当前选择不符 / ONNX Runtime does not match the selected backend")


def schema() -> dict:
    class Found(BaseException):
        def __init__(self, parser):
            self.parser = parser

    def capture(parser, *_args, **_kwargs):
        raise Found(parser)

    result = {}
    for entry in sorted(entry_points(group="console_scripts"), key=lambda ep: ep.name):
        if not entry.name.startswith("flowocr-") or entry.dist.metadata["Name"].lower() != "flowocr":
            continue
        if entry.name == "flowocr-ocr":
            from flowocr.extract.ocr_args import build_parser
            parser = build_parser()  # The public entry otherwise starts a supervisor child.
        else:
            with patch.object(argparse.ArgumentParser, "parse_args", capture), patch.object(argparse.ArgumentParser, "parse_known_args", capture):
                try:
                    entry.load()()
                except Found as found:
                    parser = found.parser
                else:
                    raise RuntimeError(f"No argument parser for {entry.name}")
        fields, subcommands = describe(parser)
        result[entry.name.removeprefix("flowocr-")] = {"help": parser.description, "fields": fields,
                                                     "subcommands": subcommands}
    return result


def default_models_ready(names: list[str]) -> bool:
    from flowocr import models

    return all((path := models.MODELS[name].dir / filename).is_file() and models.sha256(path) == digest
               for name in names for filename, digest in models.MODELS[name].files.items())


if __name__ == "__main__":
    if sys.argv[1:2] == ["--check-default-models"]:
        sys.exit(0 if default_models_ready(sys.argv[2:]) else 3)
    if len(sys.argv) > 1:
        validate_runtime(*sys.argv[1:])
    print(json.dumps(schema(), ensure_ascii=False))
