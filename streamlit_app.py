"""Streamlit Community Cloud entry point for the NutriAI web preview."""

from __future__ import annotations

import os
from functools import partial
import hashlib
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components
from streamlit.runtime import get_instance
from streamlit.runtime.scriptrunner import get_script_run_ctx

from backend.billing import BillingClient
from backend.billing_settings import BillingSettings, allow_address, load_billing_settings
from backend.food_cache import FoodLibrary, open_food_library
from backend.food_cache_settings import FoodCacheSettings, load_food_cache_settings
from backend.food_embedding import EMBEDDING_MODEL_ID
from backend.off_library import OffLibrary, open_off_library
from backend.off_library_settings import OffLibrarySettings, load_off_library_settings
from backend.off_search import OffSearch, open_off_search
from backend.paid_scans import STORE as paid_scans
from backend.settings import load_settings, with_billing, with_food_library, with_off_library
from backend.streamlit_transport import BrowserSession, ScanBudget


ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"

st.set_page_config(
    page_title="NutriAI",
    page_icon="🥗",
    layout="wide",
    initial_sidebar_state="collapsed",
)


def fingerprint(paths: list[Path]) -> str:
    digest = hashlib.sha256()
    for path in sorted(paths):
        if path.is_file():
            digest.update(path.relative_to(ROOT).as_posix().encode())
            digest.update(b"\0")
            digest.update(path.read_bytes())
    return digest.hexdigest()


@st.cache_resource(show_spinner="NutriAI")
def prepare_frontend(source_signature: str, dependency_signature: str) -> str:
    """Rebuild when frontend sources change; reuse dependencies when their lockfile matches."""
    index_file = DIST / "index.html"
    build_stamp = DIST / ".nutriai-build-signature"
    dependency_stamp = ROOT / "node_modules" / ".nutriai-dependency-signature"
    if not index_file.is_file() or not build_stamp.is_file() or build_stamp.read_text() != source_signature:
        npm_env = os.environ.copy()
        npm_env["npm_config_cache"] = str(Path(tempfile.gettempdir()) / "nutriai-npm-cache")
        if not dependency_stamp.is_file() or dependency_stamp.read_text() != dependency_signature:
            subprocess.run(
                ["npm", "ci", "--no-audit", "--no-fund"],
                cwd=ROOT,
                env=npm_env,
                check=True,
            )
            dependency_stamp.write_text(dependency_signature)
        subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
        build_stamp.write_text(source_signature)

    if not index_file.is_file():
        raise FileNotFoundError("Vite did not create dist/index.html")

    # Serve public exercise PNGs and the dish recogniser's runtime through the existing local component route. Keep the app/vault
    # in its original iframe; do not embed the whole artwork library in its JavaScript payload.
    image_directory = ROOT / "streamlit_component" / "exercise-assets"
    image_directory.mkdir(parents=True, exist_ok=True)
    for image in [*(DIST / "assets").glob("*.png"), *(DIST / "assets").glob("*.wasm")]:
        target = image_directory / image.name
        if not target.is_file() or target.stat().st_size != image.stat().st_size:
            shutil.copyfile(image, target)
    return str(DIST)


@st.cache_data(show_spinner=False)
def load_frontend_html(frontend_path: str, source_signature: str, billing_address: str) -> tuple[str, str]:
    """Inline the Vite output so Streamlit does not expect component handshakes.

    The page may talk to `billing_address`, when there is one. Returns that too, or "" when the page's policy has no place for
    it: then there are no credits.
    """
    assets = Path(frontend_path) / "assets"
    javascript_files = sorted(assets.glob("*.js"))
    css_files = sorted(assets.glob("*.css"))
    if len(javascript_files) != 1 or len(css_files) != 1:
        raise RuntimeError("Expected one bundled JavaScript file and one CSS file in dist/assets")

    html = (Path(frontend_path) / "index.html").read_text(encoding="utf-8")
    if billing_address:
        allowed = allow_address(html, billing_address)
        if allowed is None:
            print("Credits are off: the security policy of the built page is not as expected", flush=True)
            billing_address = ""
        else:
            html = allowed
    javascript = javascript_files[0].read_text(encoding="utf-8")
    stylesheet = css_files[0].read_text(encoding="utf-8")

    # Prevent a literal closing script tag in the bundle from ending the HTML script element.
    javascript = re.sub(
        r"</script",
        lambda _: "<\\/script",
        javascript,
        flags=re.IGNORECASE,
    )
    html, script_count = re.subn(
        r"<script\b[^>]*\bsrc=[\"'][^\"']+\.js(?:\?[^\"']*)?[\"'][^>]*>\s*</script>",
        lambda _: f'<script type="module">{javascript}</script>',
        html,
        count=1,
        flags=re.IGNORECASE,
    )
    html, stylesheet_count = re.subn(
        r"<link\b[^>]*\bhref=[\"'][^\"']+\.css(?:\?[^\"']*)?[\"'][^>]*>",
        lambda _: f"<style>{stylesheet}</style>",
        html,
        count=1,
        flags=re.IGNORECASE,
    )
    if script_count != 1 or stylesheet_count != 1:
        raise RuntimeError("Could not inline the JavaScript and CSS references in dist/index.html")

    return html, billing_address


st.markdown(
    """
    <style>
      [data-testid="stHeader"], [data-testid="stToolbar"], footer { display: none !important; }
      html, body, [data-testid="stApp"], [data-testid="stAppViewContainer"],
      [data-testid="stMain"] { height: 100%; overflow: hidden !important; }
      [data-testid="stMainBlockContainer"] { padding: 0 !important; max-width: none !important; }
      [data-testid="stMain"] { padding-top: 0 !important; }
      [data-testid="stVerticalBlock"] { gap: 0 !important; }
      .stElementContainer:has(iframe[title="NutriAI"]) {
        margin: 0 !important; height: 100vh !important; height: 100dvh !important;
      }
      iframe[title="NutriAI"] {
        display: block; width: 100% !important; border: 0 !important;
        height: 100vh !important; height: 100dvh !important;
      }
      .stElementContainer:has(iframe[title*="nutriai_food_bridge"]) {
        height: 0 !important; min-height: 0 !important; margin: 0 !important; overflow: hidden !important;
      }
      iframe[title*="nutriai_food_bridge"] { height: 0 !important; min-height: 0 !important; }
    </style>
    """,
    unsafe_allow_html=True,
)

try:
    frontend_files = [ROOT / name for name in (
        "package.json", "package-lock.json", "index.html", "tsconfig.json",
        "vite.config.ts", "tailwind.config.js", "postcss.config.js",
    )] + list((ROOT / "src").rglob("*"))
    source_signature = fingerprint(frontend_files)
    dependency_signature = fingerprint([ROOT / "package.json", ROOT / "package-lock.json"])
    frontend_path = prepare_frontend(source_signature, dependency_signature)
    frontend_html, billing_address = load_frontend_html(frontend_path, source_signature, load_billing_settings(st.secrets).api_url)
except (FileNotFoundError, RuntimeError, subprocess.CalledProcessError) as exc:
    st.error("NutriAI could not prepare its web files. Check the app logs and try again.")
    st.exception(exc)
    st.stop()

workspace = components.declare_component("nutriai_food_bridge", path=str(ROOT / "streamlit_component"))


@st.cache_resource(show_spinner=False)
def scan_budget() -> ScanBudget:
    # Shared owner quota counters only. Photos/results/credentials are never cached here.
    return ScanBudget()


@st.cache_resource(show_spinner=False, max_entries=1)
def shared_food_library(cache_settings: FoodCacheSettings) -> FoodLibrary | None:
    # One Firestore client and one recogniser for the whole process. It holds no user data.
    return open_food_library(cache_settings)


@st.cache_resource(show_spinner=False, max_entries=1)
def off_product_library(off_settings: OffLibrarySettings) -> OffLibrary | None:
    # One for the whole process, so its limits hold for every session together. It holds no user data.
    return open_off_library(off_settings)


@st.cache_resource(show_spinner=False, max_entries=1)
def off_product_search(off_settings: OffLibrarySettings) -> OffSearch:
    # One copy of the products in memory for the whole process. It holds no user data.
    return open_off_search(off_settings)


@st.cache_resource(show_spinner=False, max_entries=1)
def billing_client(billing_settings: BillingSettings) -> BillingClient:
    return BillingClient(billing_settings.api_url, billing_settings.service_key, paid_scans.server_run)


if "nutriai_food_transport" not in st.session_state:
    st.session_state.nutriai_food_transport = BrowserSession()


@st.fragment(run_every=0.5)
def render_workspace() -> None:
    session = st.session_state.nutriai_food_transport
    settings = load_settings(st.secrets)
    cache_settings = load_food_cache_settings(st.secrets)
    library = shared_food_library(cache_settings) if cache_settings.enabled else None
    if library is not None:
        settings = with_food_library(settings, EMBEDDING_MODEL_ID)
    billing_settings = load_billing_settings(st.secrets)
    billing = None
    # After new Secrets the page has to load again before it may talk to a new address.
    if billing_settings.mode != "off" and billing_settings.api_url == billing_address:
        settings = with_billing(settings, billing_settings)
        billing = billing_client(billing_settings)
        # A page that is closed can seldom say so itself, and then its photo must not go to the AI any more.
        session.page_is_there = partial(get_instance().is_active_session, get_script_run_ctx().session_id)
    off_settings = load_off_library_settings(st.secrets)
    off_library = off_product_library(off_settings) if off_settings.enabled else None
    off_search = None
    if off_library is not None:
        off_search = off_product_search(off_settings)
        settings = with_off_library(settings, off_search.built_at, off_settings.data_contact)
    value = workspace(
        config=settings.public_config(),
        **session.snapshot(),
        key="nutriai-workspace",
        default=None,
    )
    session.accept(value, settings, scan_budget(), library, off_library, off_search, billing, paid_scans if billing else None)


render_workspace()
st.iframe(frontend_html, height="stretch", alt="NutriAI")
