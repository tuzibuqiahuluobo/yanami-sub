"""Rules shared by the standalone worker and the optional subscriptions tool."""
import re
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
