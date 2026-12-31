"""Only the bundled allowlist can identify an installable component."""
import hashlib
import json
from pathlib import Path
import sys
import threading
import types

import httpx
from finesub_bootstrap.fsops import write_atomic

BASE = "https://github.com/tuzibuqiahuluobo/yanami-sub/releases/download/v0.3.7/"
PINS = {
    "catalog": "ca9d7595c00cadc68ce3faeac6585e7761c8dcdb8eead76dc51a678981b5e03d",
    "captions": "969cb18e7786c1664c26016f537bfd29e6873d7266a996d20a8539e362fbc116",
    "flowocr": "8893e49d336fe47fe9bd1a0f7c7810eb20cd0b942ad2d60b071379ccba5e21f0",
    "encode": "49978f0092bf3c9f46e5956bf032c8e4955d8c33a06e2c8536c5d691adea1b43"
}
LIMIT = 512 * 1024


def verified(key, data):
    return len(data) <= LIMIT and hashlib.sha256(data).hexdigest() == PINS[key]


def download(key):
    url = BASE + f"yanami-{key}.txt"
    with httpx.stream("GET", url, follow_redirects=True, timeout=30) as response:
        response.raise_for_status()
        data = bytearray()
        for block in response.iter_bytes(16384):
            data.extend(block)
            if len(data) > LIMIT:
                raise ValueError("Oversized component")
    return bytes(data)


class ToolStore:
    def __init__(self, user_data, resources, media):
        self.root = Path(user_data) / "tool-components"
        self.resources = resources
        self.media = media
        self.instances = {}
        self.lock = threading.Lock()

    def path(self, key):
        return self.root / (key + "-" + PINS[key] + ".txt")

    def read(self, key):
        try:
            with self.path(key).open("rb") as stream:
                data = stream.read(LIMIT + 1)
            if verified(key, data):
                return data
        except OSError:
            pass
        return None

    def status(self):
        catalog = self.read("catalog")
        old = self.root / "captions-d9c5ff1da6794d079c0f03a1546b110a3ab6557db070ec9bab63cb1dbe5911a5.txt"
        upgrade = catalog and old.is_file() and not self.read("captions")
        return {"catalog": json.loads(catalog) if catalog else {},
                **({"upgrade": ["captions"]} if upgrade else {}),
                "installed": [k for k in PINS if k != "catalog" and self.read(k)] if catalog else []}

    def install(self, key):
        if key not in PINS or (key != "catalog" and not self.read("catalog")):
            raise ValueError("Unknown tool or missing catalog")
        if not self.read(key):
            data = download(key)
            if not verified(key, data):
                raise ValueError("Component verification failed")
            self.root.mkdir(parents=True, exist_ok=True)
            write_atomic(self.path(key), data.decode("utf8"))
        result = self.status()
        if not result["catalog"] or (key != "catalog" and key not in result["installed"]):
            raise ValueError("Component unavailable")
        return result

    def get(self, key):
        with self.lock:
            if key in self.instances:
                return self.instances[key]
            data = self.read(key)
            if not data or not self.read("catalog") or key not in ("captions", "encode", "flowocr"):
                raise ValueError("Download the tool first")
            # Execute the exact verified bytes, never import a mutable cache path or a .pyc.
            name = "_yanami_" + key
            module = types.ModuleType(name)
            module.__file__ = str(self.path(key))
            sys.modules[name] = module
            try:
                exec(compile(data, module.__file__, "exec"), vars(module))
                if key == "encode":
                    instance = module.VideoStudio(self.resources)
                elif key == "captions":
                    instance = module.CaptionSubscriptions(self.root.parent, self.media)
                else:
                    instance = module.FlowOcrTool(self.resources)
            except BaseException:
                sys.modules.pop(name, None)
                raise
            self.instances[key] = instance
            return instance
