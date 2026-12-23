"""The server fingerprint must keep matching the committed one, and the phone's preprocessing."""

import gc
import gzip
import hashlib
import io
import json
import os
import threading
import time
import weakref
from pathlib import Path

import pytest
from PIL import Image

np = pytest.importorskip("numpy")

from backend import food_embedding
from backend.food_cache_settings import FoodCacheSettings
from backend.food_embedding import (EMBEDDING_MODEL_ID, VIEWS, FoodEmbedder, cosine_distance, crop_pixels, kept_model,
                                    to_tensor, view_pixels)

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


def test_views_are_the_photo_turned_mirrored_and_closer():
    # Square, so that turning the picture and turning the crop are the same thing.
    image = sample_image().crop((0, 0, 480, 480))
    views = view_pixels(image, VIEWS)
    assert list(views) == list(VIEWS) and all(crop.size == (224, 224) for crop in views.values())
    original = views["original"]
    assert original.tobytes() == crop_pixels(image).tobytes()
    turn = Image.Transpose
    for view, how in (("flip", turn.FLIP_LEFT_RIGHT), ("rot90", turn.ROTATE_90), ("rot180", turn.ROTATE_180), ("rot270", turn.ROTATE_270)):
        assert views[view].tobytes() == original.transpose(how).tobytes()
    assert views["zoom"].tobytes() == crop_pixels(image.crop((36, 36, 444, 444))).tobytes()
    assert list(view_pixels(image, ("rot90", "zoom"))) == ["rot90", "zoom"]


def slow_session(seconds, runs):
    class Session:
        def run(self, names, inputs):
            runs.append(time.monotonic())
            time.sleep(seconds)
            return [np.ones((1, 257, 384), dtype=np.float32)]
    return Session()


def test_views_open_the_photo_once_and_stop_at_the_deadline(monkeypatch):
    opened, runs, original = [], [], Image.open
    monkeypatch.setattr(food_embedding.Image, "open", lambda *args: opened.append(1) or original(*args))
    photo = (FIXTURES / "food-sample.jpg").read_bytes()
    made = ready_embedder(slow_session(0, runs)).embed_views(photo, 5)
    assert [view for view, _ in made] == list(VIEWS) and len(runs) == 6 and opened == [1]
    made = ready_embedder(slow_session(0.2, runs)).embed_views(photo, 0.5)
    assert 1 <= len(made) < 6 and [view for view, _ in made] == list(VIEWS)[:len(made)]
    assert ready_embedder(slow_session(0, runs)).embed_views(b"not a photo", 5) == []


def test_views_made_before_a_failure_are_kept():
    runs = []

    class Session:
        def run(self, names, inputs):
            runs.append(1)
            if len(runs) == 3:
                raise RuntimeError("out of memory")
            return [np.ones((1, 257, 384), dtype=np.float32)]

    embedder = ready_embedder(Session())
    made = embedder.embed_views((FIXTURES / "food-sample.jpg").read_bytes(), 5)
    assert [view for view, _ in made] == ["original", "flip"]
    assert not embedder._run_lock.locked() and not embedder._extra_lock.locked()


def test_an_opened_photo_is_let_go_before_anyone_elses_turn(monkeypatch):
    # Four scans with a photo open each would be the memory peak that the lock is there to prevent.
    images, original = [], Image.open

    def watched(*args):
        image = original(*args)
        images.append(weakref.ref(image))
        return image

    monkeypatch.setattr(food_embedding.Image, "open", watched)
    each = ready_embedder(slow_session(0, [])).each_view((FIXTURES / "food-sample.jpg").read_bytes(), 5)
    assert next(each)[0] == "original"
    gc.collect()
    assert len(images) == 1 and images[0]() is None


def test_only_one_extra_view_waits_beside_a_lookup():
    runs = []
    embedder = ready_embedder(slow_session(0, runs))
    photo = (FIXTURES / "food-sample.jpg").read_bytes()
    scans = [threading.Thread(target=embedder.embed_views, args=(photo, 10, ("flip",))) for _ in range(3)]
    with embedder._run_lock:
        for scan in scans:
            scan.start()
        deadline = time.monotonic() + 5
        while not embedder._extra_lock.locked() and time.monotonic() < deadline:
            time.sleep(0.001)
        # One has the place next to the model. The others wait behind it, not beside the lookup.
        assert embedder._extra_lock.locked() and runs == []
    for scan in scans:
        scan.join(10)
    assert len(runs) == 3 and not embedder._extra_lock.locked()


def test_several_scans_hold_up_a_lookup_by_one_view():
    runs = []
    embedder = ready_embedder(slow_session(0.1, runs))
    photo = (FIXTURES / "food-sample.jpg").read_bytes()
    scans = [threading.Thread(target=embedder.embed_views, args=(photo, 30, VIEWS[1:])) for _ in range(4)]
    for scan in scans:
        scan.start()
    while len(runs) < 2:
        time.sleep(0.001)
    before = len(runs)
    assert embedder.embed(photo, 5) is not None
    # At most the view that runs, the one waiting next to the lookup, and one that starts while it returns.
    assert len(runs) - before <= 4
    for scan in scans:
        scan.join(10)


def test_another_scan_gets_its_turn_between_two_views():
    runs = []
    embedder = ready_embedder(slow_session(0.1, runs))
    photo = (FIXTURES / "food-sample.jpg").read_bytes()
    views = threading.Thread(target=embedder.embed_views, args=(photo, 10))
    views.start()
    while not runs:
        time.sleep(0.001)
    assert embedder.embed(photo, 5) is not None
    # It waited for the view that was running, not for all six: the others came after it.
    assert len(runs) <= 4
    views.join(10)


def model_file(monkeypatch) -> None:
    # The copy the app has already downloaded and checked will do. The tests themselves never download.
    path = os.environ.get("FOOD_EMBEDDING_MODEL_FILE") or str(kept_model())
    if not Path(path).is_file():
        pytest.skip("Set FOOD_EMBEDDING_MODEL_FILE to a copy of the model pinned in src/data/foodEmbeddingModel.json")
    monkeypatch.setenv("FOOD_EMBEDDING_MODEL_FILE", path)
    pytest.importorskip("onnxruntime")


def test_a_turned_photo_finds_the_stored_view(monkeypatch, capsys):
    model_file(monkeypatch)
    embedder, photo = FoodEmbedder(), (FIXTURES / "food-sample.jpg").read_bytes()
    views = dict(embedder.embed_views(photo, 60))
    assert list(views) == list(VIEWS) and views["original"] == embedder.embed(photo, 60)
    with Image.open(io.BytesIO(photo)) as image:
        turned = {view: image.transpose(food_embedding.TURNS[view]) for view in ("flip", "rot90", "rot180", "rot270")}
    limit = FoodCacheSettings().match_distance
    for view, image in turned.items():
        # Saved without loss, so this measures the turn and not another JPEG round.
        output = io.BytesIO()
        image.save(output, "PNG")
        query = embedder.embed(output.getvalue(), 60)
        assert cosine_distance(query, views[view]) < limit / 4
    with capsys.disabled():
        print("\n  distance from the original: " + ", ".join(
            f"{view} {cosine_distance(views['original'], vector):.3f}" for view, vector in views.items()) + f" (match limit {limit})")


def test_model_gives_the_committed_vector(monkeypatch):
    model_file(monkeypatch)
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
