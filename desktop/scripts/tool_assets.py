"""Produce byte-stable optional assets. Review the hashes before pinning them."""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FILES = {"catalog": "toolkit/catalog.json", "captions": "backend/common/channels.py",
         "flowocr": "backend/worker/flowocr_tool.py", "encode": "backend/launcher/video_studio.py"}


def payload(key):
    return (ROOT / "desktop" / FILES[key]).read_text("utf8").encode("utf8")


if __name__ == "__main__":
    target = ROOT / "dist" / "tools"
    target.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        data = payload(name)
        (target / f"yanami-{name}.txt").write_bytes(data)
        print(name, hashlib.sha256(data).hexdigest())
