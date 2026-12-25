"""setup.sh with a made-up Google Cloud. What the real one does with these commands is not tested anywhere."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

import pytest

from billing_api.settings import load_settings
from billing_api.tests.fake_cloud import EMPTY, URL

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "billing_api/setup.sh"
APP = "https://nutriai-test.streamlit.app"
CLIENT_ID = "123-abc.apps.googleusercontent.com"
pytestmark = pytest.mark.skipif(not all(map(shutil.which, ("bash", "openssl"))), reason="needs bash and openssl")


class Cloud:
    def __init__(self, folder: Path):
        self.file = folder / "cloud.json"
        self.bin = folder / "bin"
        self.bin.mkdir()
        for name in ("gcloud", "curl"):
            (self.bin / name).write_text(f'#!/bin/sh\nexec "{sys.executable}" "{ROOT}/billing_api/tests/fake_cloud.py" {name} "$@"\n')
            (self.bin / name).chmod(0o755)
        # Nobody wants to wait for a cloud that is not there.
        (self.bin / "sleep").write_text("#!/bin/sh\n")
        (self.bin / "sleep").chmod(0o755)

    def run(self, command: str, *typed: str, ok: bool = True) -> str:
        env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "FAKE_CLOUD": str(self.file)}
        done = subprocess.run(["bash", str(SCRIPT), *command.split()], input="".join(f"{line}\n" for line in typed), env=env, cwd=ROOT,
                              capture_output=True, text=True, timeout=60)
        self.printed = done.stdout + done.stderr
        assert (done.returncode == 0) == ok, self.printed
        return self.printed

    def set(self, **changes) -> None:
        self.file.write_text(json.dumps({**(self.state if self.file.exists() else EMPTY), **changes}))

    @property
    def state(self) -> dict:
        return json.loads(self.file.read_text())


@pytest.fixture
def cloud(tmp_path):
    return Cloud(tmp_path)


@pytest.fixture
def ready(cloud):
    cloud.run("all", APP, "")
    return cloud


def test_the_script_can_be_read_by_bash():
    subprocess.run(["bash", "-n", str(SCRIPT)], check=True)
    assert "set -x" not in SCRIPT.read_text(encoding="utf-8")


def test_all(ready):
    state = ready.state
    assert state["databases"] == ["(default)"] and state["marker"]
    assert (state["database_flags"]["location"], "delete-protection" in state["database_flags"]) == ("us-central1", True)
    assert state["accounts"] == ["nutriai-billing", "nutriai-billing-cron"]
    assert sorted(state["bindings"]) == [
        ["nutriai-billing", "123456789-compute", "roles/run.builder"], ["nutriai-billing", "nutriai-billing", "roles/datastore.user"],
        ["secret billing-service-key", "nutriai-billing", "roles/secretmanager.secretAccessor"],
        ["secret billing-token-key", "nutriai-billing", "roles/secretmanager.secretAccessor"]]
    flags = state["service"]["flags"]
    assert {name: flags[name] for name in ("source", "region", "service-account", "min-instances", "max-instances", "memory", "timeout")} == {
        "source": "billing_api", "region": "us-central1", "service-account": "nutriai-billing@nutriai-billing.iam.gserviceaccount.com", "min-instances": "0",
        "max-instances": "2", "memory": "512Mi", "timeout": "60"}
    assert "allow-unauthenticated" in flags
    job = state["jobs"]["nutriai-billing-maintenance"]
    assert (job["schedule"], job["uri"], job["http-method"], job["oidc-token-audience"], job["oidc-service-account-email"], job["location"]) == (
        "*/30 * * * *", f"{URL}/internal/maintenance", "POST", URL, "nutriai-billing-cron@nutriai-billing.iam.gserviceaccount.com", "us-central1")
    assert [policy["action"]["type"] for policy in state["policies"]] == ["Keep", "Delete"] and state["policies"][0]["mostRecentVersions"] == {"keepCount": 3}


def environment(state) -> dict:
    """What the service finds when it starts."""
    service = state["service"]

    def secret(reference):
        name, version = reference.split(":")
        return state["secrets"][name][-1 if version == "latest" else int(version) - 1]
    return {**service["env"], **{name: secret(reference) for name, reference in service["secrets"].items()}}


def test_the_service_starts_with_these_settings(ready):
    env = environment(ready.state)
    settings = load_settings(env)
    assert (settings.public_url, settings.app_origins, settings.trial_credits, settings.price_food_scan) == (URL, (APP,), 15, 3)
    assert settings.maintenance_account == "nutriai-billing-cron@nutriai-billing.iam.gserviceaccount.com" and not settings.dev
    keys = [env["BILLING_SERVICE_KEY"], env["BILLING_TOKEN_KEY"]]
    assert all(re.fullmatch(r"[0-9a-f]{64}", key) for key in keys) and keys[0] != keys[1]


def test_a_second_run_makes_nothing_new(ready):
    before = ready.state
    ready.run("all", "", "")
    after = ready.state
    assert after["created"] == before["created"] and after["secrets"] == before["secrets"] and after["bindings"] == before["bindings"]
    assert environment(after) == environment(before) and after["jobs"].keys() == before["jobs"].keys()


def test_a_second_run_keeps_what_was_set_up_since(ready):
    ready.run("google", CLIENT_ID, "google-secret-1")
    ready.run("mail", "codes@example.com", "abcd efgh ijkl mnop")
    ready.run("settings", "20", "4", f"{APP},https://b.example")
    before = environment(ready.state)
    ready.run("all", "", "")
    assert environment(ready.state) == before
    assert (before["TRIAL_CREDITS"], before["PRICE_FOOD_SCAN"], before["APP_ORIGINS"]) == ("20", "4", f"{APP},https://b.example")
    assert before["GOOGLE_CLIENT_SECRET"] == "google-secret-1" and before["MAIL_PASSWORD"] == "abcdefghijklmnop"
    assert load_settings(before).google_on and load_settings(before).mail_on


@pytest.mark.parametrize("fail", ["services enable", "firestore databases create", "service-accounts create nutriai-billing-cron", "roles/run.builder",
                                  "secrets create billing-token-key", "run deploy", "scheduler jobs create", "set-cleanup-policies"])
def test_after_a_stop_in_the_middle_it_can_go_on(cloud, fail):
    cloud.set(fail=fail)
    printed = cloud.run("all", APP, "7", ok=False)
    assert "หยุด" in printed and "ลองทำ" in printed and "something went wrong at Google" in printed
    cloud.set(fail=None)
    cloud.run("all", APP, "7")
    state = cloud.state
    assert len(state["created"]) == len(set(state["created"])) and load_settings(environment(state)).trial_credits == 7
    assert state["jobs"] and state["policies"]


def test_a_project_with_somebody_elses_database(cloud):
    cloud.set(apis=["firestore.googleapis.com"], databases=["(default)"])
    printed = cloud.run("all", APP, "", ok=False)
    state = cloud.state
    assert "คลังอาหาร" in printed and "โปรเจกต์ใหม่" in printed
    assert state["created"] == [] and state["apis"] == ["firestore.googleapis.com"] and state["service"] is None


def test_a_second_database_beside_ours(ready):
    ready.set(databases=["(default)", "food"])
    before = ready.state["created"]
    assert "โปรเจกต์ใหม่" in ready.run("all", "", "", ok=False) and ready.state["created"] == before


def test_a_database_that_shows_up_only_after_the_api_is_on(cloud):
    cloud.set(databases=["(default)"])
    cloud.run("all", APP, "", ok=False)
    assert cloud.state["created"] == [] and cloud.state["bindings"] == []


def test_when_firestore_does_not_answer_nobody_is_sent_away(ready):
    """Not reachable is not the same as somebody else's."""
    ready.set(firestore_status=503)
    before = ready.state["created"]
    printed = ready.run("all", "", "", ok=False)
    assert "503" in printed and "โปรเจกต์ใหม่" not in printed and ready.state["created"] == before


def test_no_project(cloud):
    cloud.set(project="")
    assert "โปรเจกต์" in cloud.run("all", ok=False)


@pytest.mark.parametrize("typed, stored", [
    (["https://nutriai-test.streamlit.app/"], APP), (["nutriai-test.streamlit.app"], APP), (["  https://NutriAI-test.streamlit.app/?embed=true "], APP),
    (["http://nutriai-test.streamlit.app", APP], APP), (["", "not an address", APP], APP), ([f"{APP}/, https://b.example"], f"{APP},https://b.example")])
def test_the_address_as_people_paste_it(cloud, typed, stored):
    cloud.run("all", *typed, "0")
    env = environment(cloud.state)
    assert env["APP_ORIGINS"] == stored and env["TRIAL_CREDITS"] == "0"
    load_settings(env)


def test_a_number_that_is_none(cloud):
    cloud.run("all", APP, "many", "-1", "1001", "12")
    assert environment(cloud.state)["TRIAL_CREDITS"] == "12"


def test_no_answer_to_a_question(cloud):
    assert "หยุด" in cloud.run("all", ok=False)
    assert cloud.state["service"] is None


def test_google(ready):
    printed = ready.run("google", "wrong", CLIENT_ID, "google-secret-1")
    assert f"{URL}/signin/google/callback" in printed and "google-secret-1" not in printed
    state = ready.state
    assert environment(state)["GOOGLE_CLIENT_ID"] == CLIENT_ID and environment(state)["GOOGLE_CLIENT_SECRET"] == "google-secret-1"
    assert ["secret billing-google-secret", "nutriai-billing", "roles/secretmanager.secretAccessor"] in state["bindings"]
    # A new secret needs a new reference, or the running service would go on with the old one.
    first = state["service"]["secrets"]["GOOGLE_CLIENT_SECRET"]
    ready.run("google", "", "google-secret-2")
    assert ready.state["service"]["secrets"]["GOOGLE_CLIENT_SECRET"] != first and environment(ready.state)["GOOGLE_CLIENT_SECRET"] == "google-secret-2"
    assert environment(ready.state)["GOOGLE_CLIENT_ID"] == CLIENT_ID


def test_mail(ready):
    printed = ready.run("mail", "nobody", "Codes@Example.com", "short", "abcd efgh ijkl mnop")
    env = environment(ready.state)
    assert (env["MAIL_USER"], env["MAIL_PASSWORD"]) == ("codes@example.com", "abcdefghijklmnop") and load_settings(env).mail_on
    assert "abcd" not in printed


@pytest.mark.parametrize("command", ["google", "mail", "settings", "deploy", "streamlit"])
def test_nothing_works_before_all(cloud, command):
    assert "setup.sh all" in cloud.run(command, ok=False) and cloud.state["created"] == []


def test_settings_keep_what_is_not_changed(ready):
    ready.run("settings", "", "5", "")
    env = environment(ready.state)
    assert (env["TRIAL_CREDITS"], env["PRICE_FOOD_SCAN"], env["APP_ORIGINS"]) == ("15", "5", APP)


def test_deploy(ready):
    before = environment(ready.state)
    ready.run("deploy")
    assert ready.state["deploys"] == 2 and environment(ready.state) == before


def test_streamlit_prints_the_block_and_nothing_else_prints_a_secret(ready):
    ready.run("google", CLIENT_ID, "google-secret-1")
    ready.run("mail", "codes@example.com", "abcdefghijklmnop")
    secrets = [value for versions in ready.state["secrets"].values() for value in versions]
    assert len(secrets) == 4
    for command, typed in (("all", ["", ""]), ("google", ["", "google-secret-1"]), ("mail", ["", "abcdefghijklmnop"]), ("settings", ["", "", ""]), ("deploy", []), ("check", [])):
        printed = ready.run(command, *typed)
        assert not any(secret in printed for secret in secrets), command
    printed = ready.run("streamlit")
    key = ready.state["secrets"]["billing-service-key"][0]
    lines = [line for line in printed.splitlines() if " = " in line]
    assert lines == ['BILLING_MODE = "off"', f'BILLING_API_URL = "{URL}"', f'BILLING_SERVICE_KEY = "{key}"']
    assert ready.state["secrets"]["billing-token-key"][0] not in printed
    # No secret was ever on a command line, where other programs can read it.
    assert not any(secret in " ".join(call) for call in ready.state["calls"] for secret in secrets)


def test_check(cloud):
    assert "ยังขาด" in cloud.run("check")
    cloud.run("all", APP, "")
    printed = cloud.run("check")
    assert "พร้อม" in printed and "setup.sh google" in printed and "setup.sh mail" in printed
    cloud.run("google", CLIENT_ID, "google-secret-1")
    cloud.run("mail", "codes@example.com", "abcdefghijklmnop")
    assert "ยังขาด" not in cloud.run("check")


@pytest.mark.parametrize("command", ["", "help", "everything"])
def test_without_a_command_it_explains_itself(cloud, command):
    printed = cloud.run(command, ok=command == "help")
    assert all(f"setup.sh {name}" in printed for name in ("all", "google", "mail", "settings", "deploy", "streamlit", "check"))
    assert not cloud.file.exists() or cloud.state["created"] == []


def test_the_image():
    folder = ROOT / "billing_api"
    dockerfile = (folder / "Dockerfile").read_text(encoding="utf-8")
    assert dockerfile.startswith("# ") or dockerfile.startswith("FROM ")
    assert "FROM python:3.13-slim" in dockerfile and re.search(r"^COPY \. billing_api/?$", dockerfile, re.M) and re.search(r"^USER (?!root)", dockerfile, re.M)
    assert "$PORT" in dockerfile or "${PORT" in dockerfile
    # The web server's own log would hold addresses with what is in them.
    assert "--no-access-log" in dockerfile
    left_out = (folder / ".dockerignore").read_text(encoding="utf-8").split()
    assert "tests" in left_out and "**/__pycache__" in left_out
