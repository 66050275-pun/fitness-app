"""Photo fingerprints on the server: the same model file and preprocessing as the phone.

numpy and onnxruntime are imported only when a fingerprint is made, so the app stays light
(and keeps working without them) while the food library is off.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import math
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any

import httpx
from PIL import Image

# The single pin shared with the browser: file, revision, checksum and preprocessing.
MODEL = json.loads(
    (Path(__file__).resolve().parents[1] / "src/data/foodEmbeddingModel.json").read_text(encoding="utf-8")
)
EMBEDDING_MODEL_ID: str = MODEL["id"]
DIMENSIONS: int = MODEL["dimensions"]
# Longer strips would need a huge intermediate image. They get no fingerprint and use the AI path.
MAX_ASPECT_RATIO = 8
# The fingerprint sees the centre square, the AI the whole photo. Up to this shape the centre is at least half of it.
MAX_SAVED_ASPECT_RATIO = 1.5
DOWNLOAD_SECONDS = 180
RETRY_DOWNLOAD_AFTER = 900
logger = logging.getLogger(__name__)


def crop_pixels(image: Image.Image) -> Image.Image:
    """Shortest edge to 256 with bicubic, then the centre 224 x 224."""
    edge, crop = MODEL["resizeShortestEdge"], MODEL["cropSize"]
    image = image.convert("RGB")
    width, height = image.size
    if max(width, height) > MAX_ASPECT_RATIO * min(width, height):
        raise ValueError("Photo is too narrow for a fingerprint")
    if width <= height:
        size = (edge, int(edge * height / width))
    else:
        size = (int(edge * width / height), edge)
    image = image.resize(size, Image.Resampling.BICUBIC)
    left, top = (size[0] - crop) // 2, (size[1] - crop) // 2
    return image.crop((left, top, left + crop, top + crop))


def centre_is_most_of(photo: bytes) -> bool:
    """Whether the fingerprint and the AI saw the same picture, more or less. Reads only the size, not the pixels."""
    with Image.open(io.BytesIO(photo)) as image:
        return max(image.size) <= MAX_SAVED_ASPECT_RATIO * min(image.size)


def to_tensor(crop: Image.Image) -> Any:
    """Normalised float32 values in channel, row, column order."""
    import numpy as np

    pixels = np.asarray(crop, np.float32) / np.float32(255)
    normal = (pixels - np.array(MODEL["mean"], np.float32)) / np.array(MODEL["std"], np.float32)
    return normal.transpose(2, 0, 1)[None].astype(np.float32)


def clean_vector(value: Any) -> list[float] | None:
    """A vector that came from outside: the right length, finite, and about unit length. Returned at unit length."""
    if not isinstance(value, list) or len(value) != DIMENSIONS or any(type(x) not in (int, float) for x in value):
        return None
    try:
        norm = math.sqrt(math.fsum(x * x for x in value))
    except (OverflowError, ValueError):
        return None
    # A non-finite number makes the length non-finite, so this check covers it too.
    return [x / norm for x in value] if math.isfinite(norm) and abs(norm - 1) <= 0.02 else None


def cosine_distance(a: list[float], b: list[float]) -> float:
    return 1 - math.fsum(x * y for x, y in zip(a, b, strict=True))


def _is_pinned_model(content: bytes) -> bool:
    return len(content) == MODEL["bytes"] and hashlib.sha256(content).hexdigest() == MODEL["sha256"]


def _download_model(target: Path) -> bytes | None:
    """Stream to a temporary file and rename it only once the checksum is right."""
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=target.parent, suffix=".part")
    temporary = Path(name)
    try:
        deadline = time.monotonic() + DOWNLOAD_SECONDS
        received = 0
        with os.fdopen(handle, "wb") as output, httpx.stream(
            "GET", MODEL["url"], follow_redirects=True, timeout=httpx.Timeout(20, connect=10)
        ) as response:
            response.raise_for_status()
            for chunk in response.iter_bytes():
                received += len(chunk)
                if received > MODEL["bytes"] or time.monotonic() > deadline:
                    return None
                output.write(chunk)
        content = temporary.read_bytes()
        if not _is_pinned_model(content):
            return None
        os.replace(temporary, target)
        return content
    finally:
        temporary.unlink(missing_ok=True)


def kept_model() -> Path:
    """Where the app keeps its verified download."""
    return Path(tempfile.gettempdir()) / "nutriai-models" / f"{MODEL['sha256']}.onnx"


def read_model() -> bytes | None:
    """The verified model file. FOOD_EMBEDDING_MODEL_FILE can point to a copy that is already on disk."""
    local = os.environ.get("FOOD_EMBEDDING_MODEL_FILE", "").strip()
    target = Path(local) if local else kept_model()
    if target.is_file():
        content = target.read_bytes()
        if _is_pinned_model(content):
            return content
    return None if local else _download_model(target)


class FoodEmbedder:
    """One model session per process. Loading never happens on a scan's own thread."""

    def __init__(self):
        self._lock = threading.Lock()
        self._run_lock = threading.Lock()
        self._settled = threading.Event()
        self._loading = False
        self._retry_at = 0.0
        self._session: Any = None

    def warm(self) -> None:
        """Start loading in the background, unless it is loaded, loading, or failed a short while ago."""
        with self._lock:
            if self._session is not None or self._loading or time.monotonic() < self._retry_at:
                return
            self._loading = True
            self._settled.clear()
        threading.Thread(target=self._load, name="nutriai-food-model", daemon=True).start()

    def _load(self) -> None:
        session = None
        try:
            content = read_model()
            if content is None:
                logger.warning("Food library: the dish recogniser could not be downloaded or did not match its checksum")
            else:
                import onnxruntime

                options = onnxruntime.SessionOptions()
                # Small hosts: one thread, and give the working memory back after each photo.
                options.intra_op_num_threads = options.inter_op_num_threads = 1
                options.enable_cpu_mem_arena = False
                options.log_severity_level = 3
                session = onnxruntime.InferenceSession(content, options, providers=["CPUExecutionProvider"])
        except Exception as error:
            logger.warning("Food library: the dish recogniser did not load (%s)", type(error).__name__)
        with self._lock:
            self._session, self._loading = session, False
            if session is None:
                self._retry_at = time.monotonic() + RETRY_DOWNLOAD_AFTER
        self._settled.set()

    def embed(self, photo: bytes, timeout: float) -> list[float] | None:
        """The photo's fingerprint, or None when it cannot be made within the time allowed."""
        deadline = time.monotonic() + timeout
        self.warm()
        # Returns at once when the model is ready, or when a recent attempt failed.
        self._settled.wait(max(0.0, timeout))
        session = self._session
        if session is None:
            return None
        # One photo at a time, opening it included, keeps memory flat when several sessions scan together.
        if not self._run_lock.acquire(timeout=max(0.0, deadline - time.monotonic())):
            return None
        try:
            with Image.open(io.BytesIO(photo)) as image:
                tensor = to_tensor(crop_pixels(image))
            output = session.run([MODEL["output"]], {MODEL["input"]: tensor})[0]
            vector = output[0, 0].astype("float64")
            length = float((vector * vector).sum()) ** 0.5
            return (vector / length).tolist() if math.isfinite(length) and length > 0 else None
        except Exception as error:
            logger.warning("Food library: a fingerprint could not be made (%s)", type(error).__name__)
            return None
        finally:
            self._run_lock.release()
