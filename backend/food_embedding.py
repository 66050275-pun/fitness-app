"""Photo fingerprints on the server: the same model file and preprocessing as the phone.

numpy and onnxruntime are imported only when a fingerprint is made, so the app stays light
(and keeps working without them) while the food library is off.
"""

from __future__ import annotations

from collections.abc import Iterator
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
# The views a saved dish can be found by. Settings choose how many come after the original.
VIEWS = ("original", "flip", "rot90", "rot180", "rot270", "zoom")
TURNS = {"flip": Image.Transpose.FLIP_LEFT_RIGHT, "rot90": Image.Transpose.ROTATE_90,
         "rot180": Image.Transpose.ROTATE_180, "rot270": Image.Transpose.ROTATE_270}
ZOOM = 0.85
DOWNLOAD_SECONDS = 180
RETRY_DOWNLOAD_AFTER = 900
logger = logging.getLogger(__name__)


def _shrink(image: Image.Image) -> Image.Image:
    """Shortest edge to 256 with bicubic."""
    edge = MODEL["resizeShortestEdge"]
    image = image.convert("RGB")
    width, height = image.size
    if max(width, height) > MAX_ASPECT_RATIO * min(width, height):
        raise ValueError("Photo is too narrow for a fingerprint")
    if width <= height:
        size = (edge, int(edge * height / width))
    else:
        size = (int(edge * width / height), edge)
    return image.resize(size, Image.Resampling.BICUBIC)


def _centre(image: Image.Image) -> Image.Image:
    crop = MODEL["cropSize"]
    left, top = (image.width - crop) // 2, (image.height - crop) // 2
    return image.crop((left, top, left + crop, top + crop))


def crop_pixels(image: Image.Image) -> Image.Image:
    """Shortest edge to 256 with bicubic, then the centre 224 x 224."""
    return _centre(_shrink(image))


def view_pixels(image: Image.Image, views: tuple[str, ...]) -> dict[str, Image.Image]:
    """The same dish as other photos would show it: turned, mirrored or closer. "original" is crop_pixels."""
    small = _shrink(image)
    crops = {view: _centre(small.transpose(TURNS[view]) if view in TURNS else small) for view in views if view != "zoom"}
    if "zoom" in views:
        # Cut from the full photo: a phone held closer sees more detail, not a blurrier picture.
        left, top = round(image.width * (1 - ZOOM) / 2), round(image.height * (1 - ZOOM) / 2)
        crops["zoom"] = crop_pixels(image.crop((left, top, image.width - left, image.height - top)))
    return crops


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
        self._extra_lock = threading.Lock()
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
        made = self.embed_views(photo, timeout, ("original",))
        return made[0][1] if made else None

    def embed_views(self, photo: bytes, timeout: float, views: tuple[str, ...] = VIEWS) -> list[tuple[str, list[float]]]:
        """(view, fingerprint) for the views made within the time allowed, in the order asked for."""
        return list(self.each_view(photo, timeout, views))

    def each_view(self, photo: bytes, timeout: float, views: tuple[str, ...] = VIEWS) -> Iterator[tuple[str, list[float]]]:
        """The same, one at a time as they are made."""
        deadline = time.monotonic() + timeout
        self.warm()
        # Returns at once when the model is ready, or when a recent attempt failed.
        self._settled.wait(max(0.0, timeout))
        session = self._session
        if session is None:
            return
        crops: dict[str, Image.Image] = {}
        for view in views:
            if crops:
                # Without a pause this thread could take the lock straight back from a scan that waits for it.
                time.sleep(0.01)
            # One photo at a time, opening it included, keeps memory flat when several sessions scan together.
            if not self._take_turn(view, deadline):
                return
            try:
                crops = crops or self._crops(photo, views)
                vector = self._vector(session, crops[view])
            except Exception as error:
                logger.warning("Food library: a fingerprint could not be made (%s)", type(error).__name__)
                return
            finally:
                self._run_lock.release()
            yield view, vector

    def _take_turn(self, view: str, deadline: float) -> bool:
        """Wait for the model. Extra views line up among themselves first, so a lookup has only one of them ahead of it."""
        extra = view != VIEWS[0]
        if deadline <= time.monotonic() or (extra and not self._extra_lock.acquire(timeout=max(0.0, deadline - time.monotonic()))):
            return False
        try:
            return self._run_lock.acquire(timeout=max(0.0, deadline - time.monotonic()))
        finally:
            if extra:
                self._extra_lock.release()

    @staticmethod
    def _crops(photo: bytes, views: tuple[str, ...]) -> dict[str, Image.Image]:
        # On its own, so that the opened photo is gone before anyone else's turn.
        with Image.open(io.BytesIO(photo)) as image:
            return view_pixels(image, views)

    @staticmethod
    def _vector(session: Any, crop: Image.Image) -> list[float]:
        output = session.run([MODEL["output"]], {MODEL["input"]: to_tensor(crop)})[0]
        vector = output[0, 0].astype("float64")
        length = float((vector * vector).sum()) ** 0.5
        if not math.isfinite(length) or length <= 0:
            raise ValueError("Unusable fingerprint")
        return (vector / length).tolist()
