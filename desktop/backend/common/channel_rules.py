"""Rules shared by the standalone worker and the optional subscriptions tool."""
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

def channel_url(account: str) -> str:
    if not isinstance(account, str) or len(account) > 512:
        raise ValueError("Invalid YouTube account")
    value = account.strip()
    if re.match(r"^(?:https?://)?(?:(?:www|m)\.)?youtube\.com/", value, re.I):
        value = unquote(urlsplit(value if "://" in value else "https://" + value).path).strip("/")
        value = value.removesuffix("/videos")
    elif re.fullmatch(r"UC[\w-]{22}", value, re.ASCII):
        value = "channel/" + value
    elif not value.startswith("@"):
        value = "@" + value
    if not re.fullmatch(r"(?:@|channel/|user/|c/)[\w.-]{1,100}", value) or value.split("/")[-1] in (".", ".."):
        raise ValueError("请输入 YouTube @账号或频道链接 / Enter a YouTube handle or channel URL")
    return "https://www.youtube.com/" + value + "/videos"


def normalize(lang):
    lang = lang.lower().removesuffix("-orig").replace("_", "-")
    return {"zh": "zh-hans", "zh-cn": "zh-hans", "zh-tw": "zh-hant"}.get(lang, lang)


def choose(tracks, config):
    choices = []
    for lang in config["languages"]:
        candidates = [k for k in tracks if normalize(k.split(":", 1)[1]) == normalize(lang)]
        if candidates:
            choices.append(min(candidates, key=lambda k: (k.startswith("auto:"), k.endswith("-orig"), k)))
            if not config["all"]:
                break
    return list(dict.fromkeys(choices))


def youtube_session(path: Path) -> str:
    """Accept only explicitly selected Netscape records scoped to YouTube."""
    try:
        with path.open("rb") as stream:
            data = stream.read(2_000_001)
        if len(data) > 2_000_000:
            raise ValueError
        rows = data.decode("utf-8-sig").splitlines()
        if not rows or rows[0] not in {"# Netscape HTTP Cookie File", "# HTTP Cookie File"}:
            raise ValueError
        selected = []
        for row in rows[1:]:
            fields = row.removeprefix("#HttpOnly_").split("\t")
            if len(fields) != 7 or fields[0] not in (".youtube.com", "youtube.com", "www.youtube.com"):
                continue
            if (fields[1] != ("TRUE" if fields[0].startswith(".") else "FALSE")
                    or fields[3] not in ("TRUE", "FALSE") or not fields[4].isdigit()
                    or not fields[2].startswith("/") or not fields[5]):
                continue
            selected.append(row)
        if not selected:
            raise ValueError
        return "# Netscape HTTP Cookie File\n" + "\n".join(selected) + "\n"
    except (OSError, ValueError):
        raise ValueError("请选择包含 YouTube 登录信息的 Netscape cookies.txt / Invalid YouTube cookies.txt") from None
