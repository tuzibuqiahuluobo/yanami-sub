"""An explicit text-only suggestion. No access to files, uploads or tools."""

import re
import httpx


def generate(settings, data):
    model = data.get("model", "")
    if data.get("confirm") is not True or not re.fullmatch(
        r"gemini-[A-Za-z0-9.-]{1,80}", model
    ):
        raise ValueError("copyError")
    lang = {"zh": "Simplified Chinese", "ja": "Japanese", "en": "English"}.get(
        data.get("language"), "Simplified Chinese"
    )
    try:
        key = settings.reveal_api_keys()["gemini_free"][0]["key"]
        text = data["title"][:200] + "\n" + data.get("description", "")[:4096]
        response = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            headers={"x-goog-api-key": key},
            timeout=35,
            follow_redirects=False,
            json={
                "systemInstruction": {
                    "parts": [
                        {
                            "text": f"Write only a short video description in {lang}. Use only facts in the supplied text. Do not add claims of ownership or authorization."
                        }
                    ]
                },
                "contents": [{"parts": [{"text": text}]}],
            },
        )
        response.raise_for_status()
        suggestion = response.json()["candidates"][0]["content"]["parts"][0][
            "text"
        ].strip()
        if not suggestion:
            raise ValueError
        return {"suggestion": suggestion[:2000]}
    except Exception:
        raise ValueError("copyError") from None
