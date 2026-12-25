"""A Firestore emulator for the tests that need one, and a watch on everything that is logged.

The emulator is, in this order: the one at FIRESTORE_EMULATOR_HOST, the file at FIRESTORE_EMULATOR_JAR, or a copy that
the Firebase or Google Cloud command line has downloaded (`gcloud components install cloud-firestore-emulator`).
Without Java or one of these, the tests are skipped and say so. They never talk to a real database.
"""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import logging
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import time
import uuid

import pytest

from billing_api import accounts as accounts_module
from billing_api import service_auth
from billing_api.settings import Settings
from billing_api.tests.fakes import BILLING, CLIENT_ID, CLIENT_SECRET, CRON, FakeGoogle, FakeMailer

SERVICE_KEY = "service-key-for-tests-" + "s" * 20
OLD_SERVICE_KEY = "old-service-key-for-tests-" + "o" * 20
TOKEN_KEY = "token-key-for-tests-" + "t" * 20
EMAIL = "somebody@example.com"
START = datetime(2026, 12, 25, 5, 0, tzinfo=timezone.utc)
SETTINGS = Settings(service_keys=(SERVICE_KEY, OLD_SERVICE_KEY), token_key=TOKEN_KEY)
APP = "https://nutriai-test.streamlit.app"
# As the owner sets it up, with everything on.
FULL = Settings(service_keys=(SERVICE_KEY,), token_key=TOKEN_KEY, trial_credits=15, public_url=BILLING, app_origins=(APP,), google_client_id=CLIENT_ID,
                google_client_secret=CLIENT_SECRET, mail_user="codes@example.com", mail_password="mail-password-for-tests", maintenance_account=CRON)


class Clock:
    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> datetime:
        return self.now

    def pass_time(self, **duration: float) -> datetime:
        self.now += timedelta(**duration)
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


def _find_jar() -> Path | None:
    if named := os.environ.get("FIRESTORE_EMULATOR_JAR"):
        return Path(named) if Path(named).is_file() else None
    found = sorted((Path.home() / ".cache/firebase/emulators").glob("cloud-firestore-emulator-*.jar"))
    if gcloud := shutil.which("gcloud"):
        found += (Path(gcloud).resolve().parent.parent / "platform/cloud-firestore-emulator").glob("*.jar")
    return found[-1] if found else None


@contextmanager
def _emulator(folder: Path):
    if host := os.environ.get("FIRESTORE_EMULATOR_HOST"):
        yield host
        return
    jar = _find_jar()
    if not shutil.which("java"):
        pytest.skip("Java is not installed, so the Firestore emulator cannot run")
    if jar is None:
        pytest.skip("No Firestore emulator: set FIRESTORE_EMULATOR_HOST or FIRESTORE_EMULATOR_JAR (billing_api/tests/conftest.py)")
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    with (folder / "emulator.log").open("w") as log:
        process = subprocess.Popen(["java", "-jar", str(jar), "--host=127.0.0.1", f"--port={port}"], stdout=log, stderr=log, cwd=folder)
        try:
            deadline = time.monotonic() + 30
            while True:
                try:
                    socket.create_connection(("127.0.0.1", port), 1).close()
                    break
                except OSError:
                    if process.poll() is not None or time.monotonic() > deadline:
                        pytest.fail(f"The Firestore emulator did not start: {folder / 'emulator.log'}")
                    time.sleep(0.1)
            os.environ["FIRESTORE_EMULATOR_HOST"] = f"127.0.0.1:{port}"
            yield os.environ["FIRESTORE_EMULATOR_HOST"]
        finally:
            os.environ.pop("FIRESTORE_EMULATOR_HOST", None)
            process.terminate()
            process.wait(10)


@pytest.fixture(scope="session")
def emulator(tmp_path_factory):
    with _emulator(tmp_path_factory.mktemp("emulator")) as host:
        yield host


@pytest.fixture
def client(emulator):
    """An empty database of its own for every test: the emulator keeps projects apart."""
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore
    return firestore.Client(project=f"demo-{uuid.uuid4().hex[:12]}", credentials=AnonymousCredentials())


@pytest.fixture
def store(client):
    from billing_api.store import WalletStore
    return WalletStore(client)


@pytest.fixture
def accounts(store):
    return accounts_module.AccountStore(store, TOKEN_KEY)


@pytest.fixture
def google(clock, secrets_seen):
    secrets_seen += [CLIENT_SECRET, "mail-password-for-tests", "codes@example.com", "ann@gmail.com", "ann@work.example", "bob@gmail.com"]
    fake = FakeGoogle(clock)
    fake.never_logged = secrets_seen  # The app's secrets go there too.
    return fake


@pytest.fixture
def mailer():
    return FakeMailer()


@pytest.fixture
def serve(store, clock, google, mailer):
    """The whole service with a browser in front of it. `settings` changes what the owner has set."""
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from billing_api.app import create_app

    def start(**settings):
        app = create_app(replace(FULL, **settings), store, clock, mailer=mailer, http=google.http)
        return TestClient(app, base_url=BILLING, follow_redirects=False, headers={"X-Forwarded-For": "203.0.113.9"})
    return start


@pytest.fixture
def account() -> str:
    return str(uuid.uuid4())


@pytest.fixture(autouse=True)
def secrets_seen(caplog, capfd, monkeypatch):
    """After every test: no key, token, session, sign-in code or email in any log record, on stdout or on stderr. A test
    adds the addresses it uses itself to this list."""
    secrets = [SERVICE_KEY, OLD_SERVICE_KEY, TOKEN_KEY, EMAIL]

    def remember(module, name):
        real = getattr(module, name)

        def wrapped(*args, **kwargs):
            made = real(*args, **kwargs)
            secrets.append(made)
            return made

        monkeypatch.setattr(module, name, wrapped)

    remember(service_auth, "issue_scan_token")
    remember(accounts_module, "new_code")
    remember(accounts_module, "new_session_token")
    caplog.set_level(logging.DEBUG)
    yield secrets
    # Whatever a test read from capfd itself is not here any more; the tests that do so print no secrets.
    written = capfd.readouterr()
    everything = "\n".join([*(record.getMessage() + str(record.exc_text or "") for record in caplog.get_records("call")), written.out, written.err])
    for secret in secrets:
        # Six digits can be a part of any longer number.
        assert not re.search(rf"(?<!\w){re.escape(secret)}(?!\w)", everything), "a secret was logged"
    # Google's code and tokens. The test client itself logs the addresses it opens, and one of them has the code.
    ours = "\n".join([*(record.getMessage() + str(record.exc_text or "") for record in caplog.get_records("call") if record.name != "httpx"),
                      written.out, written.err])
    assert not any(part in ours for part in ("auth-code-1", "access-1", "eyJ")), "something from Google was logged"


@pytest.fixture
def person(serve, google, mailer):
    from billing_api.tests.person import Person
    return Person(serve(), google, mailer)
