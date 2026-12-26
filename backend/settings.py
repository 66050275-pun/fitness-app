"""Server-only Maxplus settings and a small public capability description."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from functools import lru_cache
import hashlib
import json
import logging
import os
from typing import TYPE_CHECKING, Any, Mapping

from .maxplus import AnalysisError, normalize_base_url, normalize_key, normalize_model

if TYPE_CHECKING:
    from .billing_settings import BillingSettings

logger = logging.getLogger(__name__)

LIBRARY_NOTICE_EN = (
    "Your phone turns the food photo into a numeric fingerprint and sends only that to NutriAI, to match a shared library "
    "of dish nutrition kept on Google Cloud. The photo itself goes to the NutriAI server when nothing matches, when the "
    "phone cannot make the fingerprint, or when you add a dish name or ask for a new analysis. It goes on to Maxplus and "
    "its model service only when no library dish is used. NutriAI's server does not save photos. For a new dish, the AI's "
    "description and nutrition estimate may be saved in the shared library with the fingerprint, and other users can see "
    "them. The photo and who scanned it are never saved there. The dish recogniser is downloaded once from Hugging Face. "
    "Provider processing and retention follow their own policies."
)
LIBRARY_NOTICE_TH = (
    "มือถือจะแปลงรูปอาหารเป็นรหัสตัวเลข แล้วส่งเฉพาะรหัสนั้นให้ NutriAI เพื่อหาเมนูที่ตรงกันในคลังอาหารส่วนกลางบน Google Cloud "
    "รูปจะถูกส่งไปเซิร์ฟเวอร์ NutriAI เมื่อไม่พบเมนูที่ตรงกัน เมื่อมือถือสร้างรหัสไม่ได้ หรือเมื่อคุณใส่ชื่อเมนูหรือขอวิเคราะห์ใหม่ "
    "และจะส่งต่อไปยัง Maxplus และบริการโมเดลเฉพาะเมื่อไม่ได้ใช้เมนูจากคลังอาหาร เซิร์ฟเวอร์ NutriAI ไม่เก็บรูป "
    "ถ้าเป็นเมนูใหม่ คำอธิบายเมนูและค่าประมาณโภชนาการจาก AI อาจถูกเก็บในคลังอาหารพร้อมรหัสตัวเลข และผู้ใช้คนอื่นจะเห็นได้ "
    "แต่จะไม่เก็บรูปหรือข้อมูลว่าใครเป็นคนสแกน "
    "ตัวจำเมนูจะโหลดจาก Hugging Face ครั้งเดียว ส่วนการประมวลผลและการเก็บข้อมูลของผู้ให้บริการเป็นไปตามนโยบายของผู้ให้บริการนั้น"
)
BILLING_NOTICE_EN = (
    "When a scan uses credits, NutriAI's billing service gets a random job number, the time, the number of credits and how the scan ended. "
    "It never gets the photo or the dish."
)
BILLING_NOTICE_TH = "เมื่อการสแกนใช้เครดิต ระบบเครดิตของ NutriAI จะได้รับเลขงานแบบสุ่ม เวลา จำนวนเครดิต และสแกนจบอย่างไร ไม่ได้รับรูปหรือชื่ออาหาร"
BILLING_PROTOCOL = "credits-v1"
MAX_NOTICE_LENGTH = 5000


@dataclass(frozen=True)
class AnalysisSettings:
    api_key: str = field(repr=False)
    model: str
    base_url: str
    access_code: str = field(repr=False)
    daily_limit: int
    error: str | None = None
    notice_en: str = "Your food photo passes through NutriAI's server to Maxplus and its model service. The server does not save the photo. Provider processing and retention follow their own policies."
    notice_th: str = "รูปอาหารจะผ่านเซิร์ฟเวอร์ NutriAI ไปยัง Maxplus และบริการโมเดล เซิร์ฟเวอร์ไม่เก็บรูป ส่วนการประมวลผลและการเก็บข้อมูลของผู้ให้บริการเป็นไปตามนโยบายของผู้ให้บริการนั้น"

    # Set only while the shared food library is on: the model whose fingerprints it understands.
    food_library_model: str | None = None

    # Set only while scans can use credits: "optional" or "required", and the address of the billing service.
    billing_mode: str | None = None
    billing_api_url: str = ""

    # Set only while products found on Open Food Facts are saved to their own library.
    off_library: bool = False
    # When the copy of Open Food Facts that can be searched here was made. None: there is none to search.
    off_copy_date: str | None = None
    # The owner's public address for people who ask for that data.
    off_data_contact: str | None = None

    def public_config(self) -> dict:
        public = {"ready": self.error is None, "provider": "Maxplus", "model": self.model if self.error is None else None,
                  "analysisProtocol": "food-choices-v3",
                  "accessCodeRequired": bool(self.access_code), "error": self.error,
                  "notice": {"en": self.notice_en, "th": self.notice_th}}
        if self.food_library_model:
            public["foodLibrary"] = {"enabled": True, "embeddingModel": self.food_library_model}
        if self.billing_mode:
            public["billing"] = {"mode": self.billing_mode, "apiUrl": self.billing_api_url, "protocol": BILLING_PROTOCOL}
        # Version only public metadata. Never hash/return the provider key or access code.
        public["version"] = hashlib.sha256(json.dumps(public, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:24]
        # Added after the version: photo consent is bound to that, and this library never sees a photo.
        if self.off_library:
            public["offLibrary"] = {"enabled": True, **({"copyDate": self.off_copy_date} if self.off_copy_date else {}),
                                    **({"dataContact": self.off_data_contact} if self.off_data_contact else {})}
        return public


@lru_cache(maxsize=2)
def _warn_long_notice(what: str = "Food library is off") -> None:
    # Settings are read twice a second, so this is said once. Only setting names are logged, never their text.
    logger.warning("%s: check the length of MAXPLUS_PHOTO_NOTICE_EN and MAXPLUS_PHOTO_NOTICE_TH", what)


def with_food_library(settings: AnalysisSettings, embedding_model: str) -> AnalysisSettings:
    """The same settings with the shared food library announced. The owner's own notice stays, after the library's."""
    notices = {}
    for name, library_notice in (("notice_en", LIBRARY_NOTICE_EN), ("notice_th", LIBRARY_NOTICE_TH)):
        current = getattr(settings, name)
        notices[name] = library_notice if current == getattr(AnalysisSettings, name) else f"{library_notice} {current}"
    if settings.error:
        return settings
    # The app refuses a longer notice, and the library must not run without its notice.
    if max(map(len, notices.values())) > MAX_NOTICE_LENGTH:
        _warn_long_notice()
        return settings
    return replace(settings, food_library_model=embedding_model, **notices)


def with_billing(settings: AnalysisSettings, billing: BillingSettings) -> AnalysisSettings:
    """The same settings with credits announced. Comes after with_food_library: its sentence follows the notice that is there."""
    if billing.mode == "off" or settings.error:
        return settings
    notices = {"notice_en": f"{settings.notice_en} {BILLING_NOTICE_EN}", "notice_th": f"{settings.notice_th} {BILLING_NOTICE_TH}"}
    # As above: the app refuses a longer notice, and nobody may be charged without having seen it.
    if max(map(len, notices.values())) > MAX_NOTICE_LENGTH:
        _warn_long_notice("Credits are off")
        return settings
    return replace(settings, billing_mode=billing.mode, billing_api_url=billing.api_url, **notices)


def with_off_library(settings: AnalysisSettings, copy_date: str | None = None, data_contact: str = "") -> AnalysisSettings:
    """The same settings with the Open Food Facts library announced. It needs no AI, so it works without a Maxplus key."""
    # A misplaced secret must not become a public address.
    if any(secret and secret in data_contact for secret in (settings.api_key, settings.access_code)):
        data_contact = ""
    return replace(settings, off_library=True, off_copy_date=copy_date, off_data_contact=data_contact or None)


def read_value(secrets: Mapping[str, Any] | None, name: str, default: str = "") -> str:
    """One setting as text, from Streamlit secrets or else the environment. A missing secrets file is fine."""
    try:
        item = secrets[name] if secrets is not None and name in secrets else os.environ.get(name, default)
    except (KeyError, FileNotFoundError):
        item = os.environ.get(name, default)
    return item.strip() if isinstance(item, str) else str(item)


def load_settings(secrets: Mapping[str, Any] | None = None) -> AnalysisSettings:
    def value(name: str, default: str = "") -> str:
        return read_value(secrets, name, default)

    key = value("MAXPLUS_API_KEY")
    model = value("MAXPLUS_MODEL")
    base = value("MAXPLUS_BASE_URL")
    access = value("MAXPLUS_ACCESS_CODE")
    error = None
    try:
        base = normalize_base_url(base)
        if not key or key == "replace-with-your-maxplus-key":
            error = "service_not_configured"
        else:
            key = normalize_key(key)
        if not model or model == "replace-with-an-image-capable-model-id":
            error = "service_not_configured"
        else:
            model = normalize_model(model)
        if access and (len(access) < 16 or len(access) > 256 or any(ord(c) < 32 for c in access)):
            error = "configuration_invalid"
    except AnalysisError:
        error = "configuration_invalid"
    limit = value("MAXPLUS_DAILY_SCAN_LIMIT", "20")
    if not limit.isdecimal() or not 1 <= int(limit) <= 1000:
        error = "configuration_invalid"
        limit = "20"
    notice_en = value("MAXPLUS_PHOTO_NOTICE_EN")
    notice_th = value("MAXPLUS_PHOTO_NOTICE_TH")
    options: dict[str, Any] = {}
    if notice_en or notice_th:
        if not notice_en or not notice_th or max(len(notice_en), len(notice_th)) > MAX_NOTICE_LENGTH:
            error = "configuration_invalid"
        else:
            options = {"notice_en": notice_en, "notice_th": notice_th}
    # A misplaced secret must not become a public model label or notice.
    public_text = (model, notice_en, notice_th)
    if any(secret and any(secret in text for text in public_text) for secret in (key, access)):
        error = "configuration_invalid"
        options = {}
    if key and key in base:
        error = "configuration_invalid"
    return AnalysisSettings(api_key=key, model=model, base_url=base, access_code=access,
                            daily_limit=int(limit), error=error, **options)
