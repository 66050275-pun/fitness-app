"""Limits that hold for the whole server must survive a visitor who empties Streamlit's caches."""

import ast
import threading
import time
from pathlib import Path

import pytest
import streamlit as st

from backend import food_cache, off_library, streamlit_transport
from backend.food_cache_settings import FoodCacheSettings
from backend.maxplus import AnalysisError
from backend.off_library_settings import OffLibrarySettings
from backend.shared import OnePerProcess
from backend.streamlit_transport import ScanBudget

APP = ast.parse((Path(__file__).resolve().parents[1] / "streamlit_app.py").read_text(encoding="utf-8"))


def test_only_things_without_a_limit_are_in_a_cache_that_a_visitor_can_empty():
    cached = {node.name for node in APP.body if isinstance(node, ast.FunctionDef)
              for decorator in node.decorator_list if "cache_resource" in ast.unparse(decorator)}
    assert cached == {"prepare_frontend", "off_product_search", "billing_client"}
    source = ast.unparse(APP)
    assert "ScanBudget(" not in source and "open_food_library" not in source and "open_off_library" not in source


def test_the_scans_of_a_day_stay_counted(monkeypatch):
    assert isinstance(streamlit_transport.SCAN_BUDGET, ScanBudget)
    monkeypatch.setattr(streamlit_transport, "SCAN_BUDGET", budget := ScanBudget())
    budget.reserve(1)
    budget.release()
    st.cache_resource.clear()
    st.cache_data.clear()
    with pytest.raises(AnalysisError, match="daily_limit_reached"):
        streamlit_transport.SCAN_BUDGET.reserve(1)


@pytest.mark.parametrize("module, shared, opener, settings", [
    (food_cache, "shared_food_library", "open_food_library", FoodCacheSettings()),
    (off_library, "shared_off_library", "open_off_library", OffLibrarySettings()),
])
def test_the_libraries_keep_their_limits(module, shared, opener, settings):
    share = getattr(module, shared)
    assert isinstance(share, OnePerProcess) and share.make is getattr(module, opener)
    assert share(settings) is None, "a library that is off"
    # Streamlit reads the Secrets twice a second: the settings are equal every time, and never the same object.
    made, again = [], type(settings)()
    share = OnePerProcess(lambda given: made.append(given) or [given])
    assert again is not settings and share(settings) is share(again) and len(made) == 1


def test_one_for_everybody_until_the_settings_change():
    made = []
    share = OnePerProcess(lambda settings: made.append(settings) or [settings])
    first = share("a")
    st.cache_resource.clear()
    assert share("a") is first and made == ["a"]
    assert share("b") == ["b"] and share("b") is share("b") and made == ["a", "b"]


def test_nothing_is_a_result_too_and_trouble_is_not():
    made = []
    share = OnePerProcess(made.append)
    assert share("a") is None and share("a") is None and made == ["a"]
    answers = iter([OSError("later"), "open"])
    def make(_settings):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer
    share = OnePerProcess(make)
    with pytest.raises(OSError):
        share("a")
    assert share("a") == share("a") == "open"


def test_visitors_that_come_together_share_one():
    made = []
    def make(settings):
        time.sleep(0.05)
        made.append(settings)
        return object()
    share, got = OnePerProcess(make), []
    threads = [threading.Thread(target=lambda: got.append(share("a"))) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert made == ["a"] and len(got) == 8 and len(set(map(id, got))) == 1
