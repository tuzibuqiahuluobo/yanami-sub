"""Worker-only adapters for the pinned FineSub 0.10 core."""
from dataclasses import replace
import json
import os
from pathlib import Path
import re


def quota_exhausted(capsule):
    # Never classify model output, tool results or quoted subtitle text as quota.
    for name in ("events_path", "raw_events_path", "stderr_path"):
        path = getattr(capsule, name, None)
        if not path:
            continue
        try:
            with Path(path).open("rb") as stream:
                stream.seek(max(0, stream.seek(0, 2) - 65536))
                lines = stream.read().decode("utf-8", "replace").splitlines()
        except OSError:
            continue
        for line in reversed(lines):
            if name != "stderr_path":
                try:
                    event = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                if not isinstance(event, dict) or event.get("type") not in ("error", "turn.failed"):
                    continue
                error = event.get("error") or event
                line = str(error.get("message", "") if isinstance(error, dict) else error)
            if re.match(r"^\s*(?:ERROR:\s*)?(?:you['’]ve hit your usage limit|quota exceeded|insufficient_quota|usage_limit_reached)\b", line, re.I):
                return True
    return False


def install():
    if not os.environ.get("CUDA_HOME") and os.environ.get("CUDA_PATH"):
        cuda = Path(os.environ["CUDA_PATH"])
        if cuda.is_absolute() and (cuda / "bin/nvcc.exe").is_file() and (cuda / "include/cuda.h").is_file():
            os.environ["CUDA_HOME"] = str(cuda)
    from finesub.llm.agent import local_agent
    from finesub.llm import output_protocol

    original = local_agent._nonzero_exit_error
    if getattr(original, "_yanami", False):
        return
    check = output_protocol._long_merge_errors

    def classify(capsule, return_code):
        error = original(capsule, return_code)
        if isinstance(error, local_agent.LocalAgentTransientError) and quota_exhausted(capsule):
            return local_agent.LocalAgentQuotaError("Codex usage limit · 额度已用尽，请等待重置或切换账号")
        return error

    def merge(source_ids, start, end, translation, limits):
        if limits.absolute_seconds == 5.6 and 5.6 < end - start <= 6:
            limits = replace(limits, values={**limits.values, "absolute_seconds": 6.0})
        return check(source_ids, start, end, translation, limits)

    classify._yanami = True
    local_agent._nonzero_exit_error = classify
    output_protocol._long_merge_errors = merge
