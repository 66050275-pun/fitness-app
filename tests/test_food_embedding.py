"""The server fingerprint must keep matching the committed one, and the phone's preprocessing."""

import gzip
import hashlib
import json
import os
from pathlib import Path

import pytest
from PIL import Image

np = pytest.importorskip("numpy")

from backend import food_embedding
from backend.food_embedding import EMBEDDING_MODEL_ID, FoodEmbedder, cosine_distance, crop_pixels, kept_model, to_tensor

FIXTURES = Path(__file__).parent / "fixtures"
SAMPLE = json.loads((FIXTURES / "food-sample.json").read_text(encoding="utf-8"))


def sample_image() -> Image.Image:
    pixels = gzip.decompress((FIXTURES / "food-sample.rgb.gz").read_bytes())
    assert hashlib.sha256(pixels).hexdigest() == SAMPLE["rgbSha256"]
    return Image.frombytes("RGB", (SAMPLE["width"], SAMPLE["height"]), pixels)


def test_preprocessing_matches_the_fixture_exactly():
    crop = crop_pixels(sample_image())
    assert crop.size == (224, 224)
    assert hashlib.sha256(crop.tobytes()).hexdigest() == SAMPLE["cropSha256"]
    tensor = to_tensor(crop)
    assert tensor.shape == (1, 3, 224, 224) and tensor.dtype == np.float32
    for sample in SAMPLE["tensorSamples"]:
        assert float(tensor.reshape(-1)[sample["index"]]) == pytest.approx(sample["value"], abs=1e-5)


@pytest.mark.parametrize("size", [(100, 100), (1600, 1200), (1200, 1600), (1600, 201), (225, 224)])
def test_every_usual_shape_gives_a_224_pixel_crop(size):
    assert crop_pixels(Image.new("L", size)).size == (224, 224)


def test_a_very_narrow_photo_gets_no_fingerprint():
    with pytest.raises(ValueError):
        crop_pixels(Image.new("RGB", (1600, 1)))


def ready_embedder(session) -> FoodEmbedder:
    embedder = FoodEmbedder()
    embedder._session = session
    embedder._settled.set()
    return embedder


def test_the_vector_is_the_first_token_at_unit_length():
    # Needs no model file, so another pooling or a missing normalisation is always noticed.
    output = np.arange(1, 257 * 384 + 1, dtype=np.float32).reshape(1, 257, 384)

    class Session:
        def run(self, names, inputs):
            assert names == [food_embedding.MODEL["output"]] and list(inputs) == [food_embedding.MODEL["input"]]
            return [output]

    first = output[0, 0].astype("float64")
    vector = ready_embedder(Session()).embed((FIXTURES / "food-sample.jpg").read_bytes(), 5)
    assert vector == pytest.approx((first / np.linalg.norm(first)).tolist())


def test_a_photo_is_not_opened_before_its_turn(monkeypatch):
    # An opened photo takes far more memory than the file, so waiting photos must stay closed.
    opened = []
    monkeypatch.setattr(food_embedding.Image, "open", lambda *args: opened.append(1))
    embedder = ready_embedder(object())
    with embedder._run_lock:
        assert embedder.embed(b"photo", 0.01) is None
    assert opened == []


def test_model_gives_the_committed_vector(monkeypatch):
    # The copy the app has already downloaded and checked will do. The test itself never downloads.
    path = os.environ.get("FOOD_EMBEDDING_MODEL_FILE") or str(kept_model())
    if not Path(path).is_file():
        pytest.skip("Set FOOD_EMBEDDING_MODEL_FILE to a copy of the model pinned in src/data/foodEmbeddingModel.json")
    monkeypatch.setenv("FOOD_EMBEDDING_MODEL_FILE", path)
    pytest.importorskip("onnxruntime")
    vector = FoodEmbedder().embed((FIXTURES / "food-sample.jpg").read_bytes(), 60)
    assert SAMPLE["embeddingModel"] == EMBEDDING_MODEL_ID
    assert vector is not None and len(vector) == 384
    assert sum(x * x for x in vector) == pytest.approx(1)
    # Different processors round the 8-bit model slightly differently; 0.01 is the drift we accept.
    assert cosine_distance(vector, SAMPLE["vector"]) < 0.01


class Response:
    def __init__(self, chunks):
        self.chunks = chunks

    def __enter__(self):
        return self

    def __exit__(self, *error):
        return False

    def raise_for_status(self):
        pass

    def iter_bytes(self):
        return iter(self.chunks)


@pytest.mark.parametrize(("chunks", "accepted"), [([b"good ", b"model"], True), ([b"evil ", b"model"], False),
                                                  ([b"good "], False), ([b"good model", b"x"], False)])
def test_download_is_kept_only_with_the_pinned_checksum(monkeypatch, tmp_path, chunks, accepted):
    monkeypatch.delenv("FOOD_EMBEDDING_MODEL_FILE", raising=False)
    monkeypatch.setattr(food_embedding.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setitem(food_embedding.MODEL, "bytes", 10)
    monkeypatch.setitem(food_embedding.MODEL, "sha256", hashlib.sha256(b"good model").hexdigest())
    calls = []
    monkeypatch.setattr(food_embedding.httpx, "stream", lambda *args, **options: calls.append(args[1]) or Response(chunks))
    assert food_embedding.read_model() == (b"good model" if accepted else None)
    files = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert [path.read_bytes() for path in files] == ([b"good model"] if accepted else [])
    food_embedding.read_model()
    assert calls == [food_embedding.MODEL["url"]] * (1 if accepted else 2)


def test_failed_load_answers_quickly_and_is_not_repeated(monkeypatch, tmp_path):
    attempts = []
    monkeypatch.setattr(food_embedding, "read_model", lambda: attempts.append(1))
    embedder = FoodEmbedder()
    photo = (FIXTURES / "food-sample.jpg").read_bytes()
    assert embedder.embed(photo, 5) is None and embedder.embed(photo, 5) is None
    assert attempts == [1]
