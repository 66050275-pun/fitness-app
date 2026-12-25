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
    assert state["policies"][1]["condition"] == {"tagState": "any"}


def test_what_a_new_project_needs(ready):
    """Things that nobody misses here and that stop the real one."""
    ready.run("google", CLIENT_ID, "google-secret-1")
    ready.run("mail", "codes@example.com", "abcdefghijklmnop")
    ready.run("deploy")
    state = ready.state
    assert state["prompts_off"], "a question would wait for ever, because `step` hides it"
    assert set(state["apis"]) == {f"{name}.googleapis.com" for name in ("run", "cloudbuild", "artifactregistry", "firestore", "secretmanager", "cloudscheduler")}
    calls = [" ".join(call[1:]) for call in state["calls"] if call[0] == "gcloud"]
    assert all("--region=us-central1" in call for call in calls if call.startswith("run "))
    assert all("--location=us-central1" in call for call in calls if call.startswith(("scheduler ", "artifacts ")))
    assert all("--source=billing_api" in call for call in calls if call.startswith("run deploy"))
    for secret in ("billing-service-key", "billing-token-key", "billing-google-secret", "billing-mail-password"):
        assert [f"secret {secret}", "nutriai-billing", "roles/secretmanager.secretAccessor"] in state["bindings"]


def test_google_takes_a_moment_to_know_what_is_new(cloud):
    cloud.set(slow={"add-iam-policy-binding": 2, "PATCH": 2, "databases list": 3, "/health": 0})
    cloud.run("all", APP, "")
    assert cloud.state["marker"] and len(cloud.state["bindings"]) == 4 and not any(cloud.state["slow"].values())


def test_a_marker_that_cannot_be_written(cloud):
    """Without it the next run would take the database for somebody else's, so nothing may go into it."""
    cloud.set(slow={"PATCH": 99})
    assert "โปรเจกต์ใหม่" in cloud.run("all", APP, "", ok=False)
    assert cloud.state["service"] is None and cloud.state["secrets"] == {}


@pytest.mark.parametrize("apis", [[], ["firestore.googleapis.com"]])
def test_when_the_databases_cannot_be_listed(cloud, apis):
    """Not knowing is not the same as having none."""
    cloud.set(apis=apis, databases=["(default)", "food"], fail="databases list")
    printed = cloud.run("all", APP, "", ok=False)
    assert "อ่านรายการฐานข้อมูล" in printed and "something went wrong at Google" in printed
    assert cloud.state["created"] == [] and cloud.state["bindings"] == []


def test_a_key_is_never_replaced_because_google_does_not_answer(ready):
    before = ready.state["secrets"]
    ready.set(fail="versions list billing-token-key")
    assert "ตรวจกุญแจ" in ready.run("all", "", "", ok=False) and ready.state["secrets"] == before


@pytest.mark.parametrize("command, typed", [("all", ["", ""]), ("settings", ["", "", ""]), ("google", [CLIENT_ID, "google-secret-1"])])
def test_settings_are_never_replaced_because_google_does_not_answer(ready, command, typed):
    ready.run("settings", "20", "4", f"{APP},https://b.example")
    before = environment(ready.state)
    ready.set(fail="run services describe")
    printed = ready.run(command, *typed, ok=False)
    assert "อ่านการตั้งค่า" in printed and "something went wrong at Google" in printed and environment(ready.state) == before


def test_a_service_that_nobody_can_open(cloud):
    """An organization may forbid it, and gcloud only warns."""
    cloud.set(closed=True)
    printed = cloud.run("all", APP, "", ok=False)
    assert "403" in printed and "นโยบายขององค์กร" in printed and "เสร็จแล้ว" not in printed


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
                                  "secrets create billing-token-key", "versions add billing-token-key", "run deploy", "scheduler jobs create", "set-cleanup-policies"])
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
    cloud.run("all", APP, "many", "-1", "1001", "09")
    assert environment(cloud.state)["TRIAL_CREDITS"] == "9"
    cloud.run("settings", "1001", "1000", "0", "101", "100", "")
    assert (environment(cloud.state)["TRIAL_CREDITS"], environment(cloud.state)["PRICE_FOOD_SCAN"]) == ("1000", "100")
    load_settings(environment(cloud.state))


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


def test_a_secret_of_another_client(ready):
    """Google knows whether the two belong together, so it is asked before anything is stored."""
    ready.set(pair=[CLIENT_ID, "google-secret-1"])
    printed = ready.run("google", CLIENT_ID, "google-secret-0", "", "google-secret-1")
    assert "ไม่ใช่คู่กัน" in printed and "google-secret-" not in printed
    assert ready.state["secrets"]["billing-google-secret"] == ["google-secret-1"] and environment(ready.state)["GOOGLE_CLIENT_SECRET"] == "google-secret-1"


@pytest.mark.parametrize("says", ["", "<html>", '{"error": "invalid_request"}', "[]"])
def test_when_google_does_not_say_whether_the_pair_is_right(ready, says):
    ready.set(google_says=says or " ")
    printed = ready.run("google", CLIENT_ID, "google-secret-1")
    assert "ตรวจกับ Google ไม่ได้" in printed and environment(ready.state)["GOOGLE_CLIENT_SECRET"] == "google-secret-1"


def test_an_address_that_is_not_in_the_list(ready):
    ready.set(google_says='{"error": "redirect_uri_mismatch"}')
    printed = ready.run("google", CLIENT_ID, "google-secret-1")
    assert "Authorized redirect URIs" in printed.split("Client secret")[-1] and environment(ready.state)["GOOGLE_CLIENT_ID"] == CLIENT_ID


def test_a_secret_with_what_copying_adds(ready):
    """Google shows the password for apps with spaces that are none, and some pages add characters that nobody sees."""
    ready.run("google", CLIENT_ID, "", "  ", "\u200bGOCSPX-a_b-1\u00a0\r")
    ready.run("mail", "codes@example.com", "abcd\u00a0efgh\u00a0ijkl\u00a0mnop")
    env = environment(ready.state)
    assert (env["GOOGLE_CLIENT_SECRET"], env["MAIL_PASSWORD"]) == ("GOCSPX-a_b-1", "abcdefghijklmnop")


def test_how_much_was_pasted_is_told(ready):
    printed = ready.run("google", CLIENT_ID, "", "google-secret-1")
    assert re.findall(r"ได้รับ (\d+) ตัวอักษร", printed) == ["0", "15"]


def test_a_secret_does_not_show_while_it_is_typed(ready):
    """On a real terminal, where every other answer is seen."""
    env = {**os.environ, "PATH": f"{ready.bin}:{os.environ['PATH']}", "FAKE_CLOUD": str(ready.file)}
    owner, terminal = os.openpty()
    process = subprocess.Popen(["bash", str(SCRIPT), "google"], stdin=terminal, stdout=terminal, stderr=terminal, env=env, cwd=ROOT, start_new_session=True)
    os.close(terminal)
    shown, typed = "", [("Client ID", CLIENT_ID), ("Client secret", "google-secret-1")]
    while True:
        if typed and shown.endswith(": ") and typed[0][0] in shown.rsplit("\n", 1)[-1]:
            os.write(owner, f"{typed.pop(0)[1]}\n".encode())
        try:
            piece = os.read(owner, 1000)
        except OSError:  # The script is done and has closed its side.
            break
        if not piece:
            break
        shown += piece.decode(errors="replace")
    os.close(owner)
    assert process.wait(30) == 0 and CLIENT_ID in shown and "google-secret-1" not in shown
    assert environment(ready.state)["GOOGLE_CLIENT_SECRET"] == "google-secret-1"


def test_mail(ready):
    printed = ready.run("mail", "nobody", "Codes@Example.com", "short", "abcd efgh ijkl mnop")
    env = environment(ready.state)
    assert (env["MAIL_USER"], env["MAIL_PASSWORD"]) == ("codes@example.com", "abcdefghijklmnop") and load_settings(env).mail_on
    assert "abcd" not in printed
    first = ready.state["service"]["secrets"]["MAIL_PASSWORD"]
    ready.run("mail", "", "bcdefghijklmnopq")
    assert ready.state["service"]["secrets"]["MAIL_PASSWORD"] != first and environment(ready.state)["MAIL_PASSWORD"] == "bcdefghijklmnopq"


@pytest.mark.parametrize("command", ["google", "mail", "settings", "deploy", "streamlit"])
def test_nothing_works_before_all(cloud, command):
    assert "setup.sh all" in cloud.run(command, ok=False) and cloud.state["created"] == []


def test_settings_keep_what_is_not_changed(ready):
    ready.run("settings", "", "5", "")
    env = environment(ready.state)
    assert (env["TRIAL_CREDITS"], env["PRICE_FOOD_SCAN"], env["APP_ORIGINS"]) == ("15", "5", APP)


def test_the_price_is_the_one_of_the_service_until_it_is_changed(ready):
    ready.run("settings", "20", "", "")
    assert (environment(ready.state)["TRIAL_CREDITS"], environment(ready.state)["PRICE_FOOD_SCAN"]) == ("20", "3")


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
    assert any("oauth2.googleapis.com" in " ".join(call) for call in ready.state["calls"])
    # No secret was ever on a command line, where other programs can read it.
    assert not any(secret in " ".join(call) for call in ready.state["calls"] for secret in secrets)


def test_streamlit_without_the_key_prints_no_half_block(ready):
    ready.set(fail="versions access")
    assert "BILLING_" not in ready.run("streamlit", ok=False)


PARTS = {"database": "ฐานข้อมูล", "key": "กุญแจ", "service": "บริการบน Cloud Run", "job": "งานล้างข้อมูล", "address": "ที่อยู่แอป", "app": f"แอปที่ {APP} อ่านบริการได้",
         "google": "เข้าสู่ระบบด้วย Google", "email": "เข้าสู่ระบบด้วยอีเมล (ข้ามได้)"}


@pytest.mark.parametrize("change, missing", [
    ({}, []), ({"marker": False}, ["database"]), ({"databases": ["(default)", "food"]}, ["database"]), ({"jobs": {}}, ["job"]),
    ({"secrets": "billing-service-key"}, ["key"]), ({"secrets": "billing-token-key"}, ["key"]), ({"env": "APP_ORIGINS"}, ["address"]),
    ({"env": "GOOGLE_CLIENT_ID"}, ["google"]), ({"pair": [CLIENT_ID, "another-secret"]}, ["google"]), ({"google_says": "<html>"}, []), ({"env": "MAIL_USER"}, ["email"]), ({"closed": True}, ["service", "app", "google", "email"]),
    ({"service": None}, ["service", "address", "google", "email"]), ({"fail": "run services describe"}, ["address"])])
def test_check_names_what_is_missing(ready, change, missing):
    ready.run("google", CLIENT_ID, "google-secret-1")
    ready.run("mail", "codes@example.com", "abcdefghijklmnop")
    state = ready.state
    if name := change.get("secrets"):
        change = {"secrets": {**state["secrets"], name: []}}  # The place is there and holds nothing.
    if name := change.get("env"):
        change = {"service": {**state["service"], "env": {other: value for other, value in state["service"]["env"].items() if other != name}}}
    ready.set(**change)
    printed = ready.run("check").splitlines()
    assert [line.split("->")[0].removeprefix("ยังขาด").strip() for line in printed if line.startswith("ยังขาด")] == [PARTS[part] for part in missing]
    if not missing:
        assert [line.removeprefix("พร้อม").strip() for line in printed if line.startswith("พร้อม")] == [text for part, text in PARTS.items() if part != "address"]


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
