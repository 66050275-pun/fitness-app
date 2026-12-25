"""Everything a person reads on this service's pages and in its mails, in English and Thai.

The app's own texts are in src/i18n/messages.json. This service runs without the app's files, so it has its own list.
"""
from __future__ import annotations

LANGUAGES = ("th", "en")
_TYPE_ONLY_IN_THE_APP = ("Type this code only in the NutriAI app you opened yourself. NutriAI never asks for it in a chat or a call.",
                         "ใส่รหัสนี้เฉพาะในแอป NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์")

TEXTS: dict[str, tuple[str, str]] = {
    # --------------------------------------------------------------- the mail
    "mail_subject": ("Your NutriAI sign-in code", "รหัสเข้าสู่ระบบ NutriAI ของคุณ"),
    "mail_body": ("Your code: {code}\n\n" + _TYPE_ONLY_IN_THE_APP[0] + "\n\nThe code works for 10 minutes and once. If you did not ask for it, you can ignore this mail.\n",
                  "รหัสของคุณ: {code}\n\n" + _TYPE_ONLY_IN_THE_APP[1] + "\n\nรหัสใช้ได้ 10 นาทีและครั้งเดียว ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร\n"),
}


def say(name: str, language: str, **values: object) -> str:
    text = TEXTS[name][0 if language == "en" else 1]
    return text.format(**values) if values else text
