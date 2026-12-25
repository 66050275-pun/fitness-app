"""Stands in for `gcloud` and `curl` while billing_api/setup.sh is tested. It remembers what exists in a JSON file.

What it does not know makes the script fail, so a command that nobody looked at cannot slip through.
"""
import json
import os
from pathlib import Path
import sys

FILE = Path(os.environ.get("FAKE_CLOUD", "nowhere"))
PROJECT, NUMBER = "nutriai-billing", "123456789"
URL = f"https://nutriai-billing-{NUMBER}.us-central1.run.app"
MARKER = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/setup/nutriai-billing"
EMPTY = {"calls": [], "created": [], "apis": [], "databases": [], "marker": False, "accounts": [], "bindings": [], "secrets": {}, "service": None,
         "jobs": {}, "policies": None, "firestore_status": None, "project": PROJECT, "fail": None, "deploys": 0,
         # What does not work yet, and how many more times: {"part of a command": 2}
         "slow": {}, "closed": False, "prompts_off": True,
         # The one pair of client ID and secret that Google knows, or None: then it knows all of them. And another answer of Google.
         "pair": None, "google_says": None}


def load() -> dict:
    return {**EMPTY, **(json.loads(FILE.read_text()) if FILE.exists() else {})}


def split(words: list[str]) -> tuple[list[str], dict[str, str]]:
    names, flags = [], {}
    for word in words:
        if word.startswith("--"):
            name, _, value = word[2:].partition("=")
            flags[name] = value
        else:
            names.append(word)
    return names, flags


def pairs(text: str) -> dict[str, str]:
    comma = ","
    if text.startswith("^"):
        comma, text = text[1:].split("^", 1)
    return dict(item.split("=", 1) for item in text.split(comma)) if text else {}


def refuse(text: str) -> None:
    print(f"ERROR: (gcloud) {text}", file=sys.stderr)
    sys.exit(1)


def gcloud(cloud: dict, words: list[str]) -> None:
    names, flags = split(words)
    command = " ".join(names)
    cloud["prompts_off"] &= os.environ.get("CLOUDSDK_CORE_DISABLE_PROMPTS") == "1"
    if cloud["fail"] and cloud["fail"] in " ".join(words) or is_slow(cloud, " ".join(words)):
        refuse("something went wrong at Google")
    if command == "config get-value project":
        print(cloud["project"])
    elif command == f"projects describe {PROJECT}":
        print(NUMBER)
    elif command == "auth print-access-token":
        print("access-token-of-the-owner")
    elif command == "services list":
        wanted = flags["filter"].removeprefix("config.name=")
        print(wanted if wanted in cloud["apis"] else "")
    elif names[:2] == ["services", "enable"]:
        cloud["apis"] = sorted({*cloud["apis"], *names[2:]})
    elif command == "firestore databases list":
        if "firestore.googleapis.com" not in cloud["apis"]:
            refuse("Cloud Firestore API has not been used in this project before or it is disabled.")
        print("\n".join(f"projects/{PROJECT}/databases/{name}" for name in cloud["databases"]))
    elif command == "firestore databases create":
        make(cloud, "databases", flags["database"])
        cloud["database_flags"] = flags
    elif names[:2] == ["iam", "service-accounts"]:
        name = names[3].split("@")[0]
        if names[2] == "describe" and name not in cloud["accounts"]:
            refuse("NOT_FOUND")
        if names[2] == "create":
            make(cloud, "accounts", name)
    elif names[:2] == ["projects", "add-iam-policy-binding"]:
        bind(cloud, names[2], flags)
    elif names[:2] == ["secrets", "add-iam-policy-binding"]:
        bind(cloud, f"secret {names[2]}", flags)
    elif names[:2] == ["secrets", "describe"]:
        if names[2] not in cloud["secrets"]:
            refuse("NOT_FOUND")
    elif names[:2] == ["secrets", "create"]:
        if names[2] in cloud["secrets"]:
            refuse("ALREADY_EXISTS")
        assert "data-file" not in flags
        cloud["secrets"][names[2]] = []
        cloud["created"].append(f"secret {names[2]}")
    elif names[:3] == ["secrets", "versions", "list"]:
        versions = cloud["secrets"][names[3]]
        print(f"projects/{NUMBER}/secrets/{names[3]}/versions/{len(versions)}" if versions else "")
    elif names[:3] == ["secrets", "versions", "add"]:
        assert flags["data-file"] == "-"
        cloud["secrets"][names[3]].append(sys.stdin.read())
        cloud["created"].append(f"version of {names[3]}")
        print(f"projects/{NUMBER}/secrets/{names[3]}/versions/{len(cloud['secrets'][names[3]])}")
    elif names[:3] == ["secrets", "versions", "access"]:
        print(cloud["secrets"][flags["secret"]][-1], end="")
    elif command == "run services describe nutriai-billing":
        if cloud["service"] is None:
            refuse("Cannot find service [nutriai-billing]")
        env = [{"name": name, "value": value} for name, value in cloud["service"]["env"].items()]
        env += [{"name": name, "valueFrom": {"secretKeyRef": {"name": value.split(":")[0], "key": value.split(":")[1]}}} for name, value in cloud["service"]["secrets"].items()]
        print(json.dumps({"spec": {"template": {"spec": {"containers": [{"env": env}]}}}}))
    elif command in ("run deploy nutriai-billing", "run services update nutriai-billing"):
        if cloud["service"] is None:
            if names[1] != "deploy":
                refuse("Cannot find service")
            cloud["created"].append("service")
            cloud["service"] = {"env": {}, "secrets": {}}
        # A flag that sets instead of updating would forget what `google` and `mail` have added.
        assert not {"set-env-vars", "set-secrets", "clear-env-vars"} & set(flags)
        cloud["service"]["env"] |= pairs(flags.get("update-env-vars", ""))
        cloud["service"]["secrets"] |= pairs(flags.get("update-secrets", ""))
        if names[1] == "deploy":
            cloud["deploys"] += 1
            cloud["service"]["flags"] = {**cloud["service"].get("flags", {}), **flags}
    elif names[:2] == ["scheduler", "jobs"]:
        name = names[-1]
        if names[2] == "describe":
            if name not in cloud["jobs"]:
                refuse("NOT_FOUND")
            print("ENABLED")
        elif names[2:4] == ["create", "http"]:
            if name in cloud["jobs"]:
                refuse("ALREADY_EXISTS")
            cloud["created"].append(f"job {name}")
            cloud["jobs"][name] = flags
        elif names[2:4] == ["update", "http"]:
            cloud["jobs"][name] |= flags
        else:
            refuse(f"unknown: {command}")
    elif command == "artifacts repositories set-cleanup-policies cloud-run-source-deploy":
        assert "no-dry-run" in flags
        cloud["policies"] = json.loads(Path(flags["policy"]).read_text())
    else:
        refuse(f"unknown command: {command}")


def is_slow(cloud: dict, call: str) -> bool:
    part = next((part for part, times in cloud["slow"].items() if times and part in call), None)
    if part:
        cloud["slow"][part] -= 1
    return part is not None


def make(cloud: dict, kind: str, name: str) -> None:
    if name in cloud[kind]:
        refuse("ALREADY_EXISTS")
    cloud[kind].append(name)
    cloud["created"].append(f"{kind} {name}")


def bind(cloud: dict, target: str, flags: dict[str, str]) -> None:
    account = flags["member"].removeprefix("serviceAccount:")
    known = [f"{name}@{PROJECT}.iam.gserviceaccount.com" for name in cloud["accounts"]] + [f"{NUMBER}-compute@developer.gserviceaccount.com"]
    if account not in known:
        refuse(f"Service account {account} does not exist.")
    assert flags["condition"] == "None"
    binding = [target, account.split("@")[0], flags["role"]]
    if binding not in cloud["bindings"]:
        cloud["bindings"].append(binding)


def curl(cloud: dict, words: list[str]) -> None:
    address = next(word for word in words if word.startswith("https://"))
    headers = [words[place + 1] for place, word in enumerate(words) if word == "-H"]
    sent = " ".join(Path(header[1:]).read_text() if header.startswith("@") else header for header in headers)
    assert "access-token-of-the-owner" not in " ".join(words), "everybody on the computer can read a command line"
    status, body, extra = 404, "", ""
    if address == "https://oauth2.googleapis.com/token":
        form = dict(word.split("=", 1) for word in words if "=" in word)
        assert (form["grant_type"], form["redirect_uri"]) == ("authorization_code", f"{URL}/signin/google/callback") and "client_secret@-" in words
        pair = [form["client_id"], sys.stdin.read()]
        # Somebody has to prove first that they are the client. Only then does Google look at the code.
        print(cloud["google_says"] or json.dumps({"error": "invalid_grant" if cloud["pair"] in (None, pair) else "invalid_client"}))
        return
    if address.startswith("https://firestore.googleapis.com/"):
        assert address == MARKER and "Bearer access-token-of-the-owner" in sent
        if "PATCH" not in words and "--data" in words:  # So does the real one.
            status = 400
        elif is_slow(cloud, " ".join(words)):
            status = 403
        else:
            if "PATCH" in words and "(default)" in cloud["databases"]:
                cloud["marker"] = True
            status = cloud["firestore_status"] or (200 if cloud["marker"] else 404)
    elif address.startswith(URL) and cloud["closed"]:
        status = 403
    elif address.startswith(URL) and cloud["service"]:
        env, path = cloud["service"]["env"], address.removeprefix(URL)
        if path == "/health":
            status, body = 200, '{"ok":true,"version":"0.1.0"}'
        if path == "/v1/public":
            providers = [name for name, wanted in (("google", "GOOGLE_CLIENT_ID"), ("email", "MAIL_USER")) if wanted in env]
            status, body = 200, json.dumps({"providers": providers, "price": {"foodScan": int(env.get("PRICE_FOOD_SCAN", 3))}, "trialCredits": int(env.get("TRIAL_CREDITS", 0))})
            origin = sent.partition("Origin: ")[2].strip()
            extra = f"access-control-allow-origin: {origin}" if origin in env.get("APP_ORIGINS", "").split(",") else ""
    if "-w" in words:
        print(status, end="")
    elif "-i" in words or "-D" in words:
        print(f"HTTP/2 {status}\n{extra}\n\n{body}")
    elif status == 200:
        print(body)
    else:
        print(f"curl: (22) The requested URL returned error: {status}", file=sys.stderr)
        sys.exit(22)


if __name__ == "__main__":
    state = load()
    state["calls"].append(sys.argv[1:])
    try:
        {"gcloud": gcloud, "curl": curl}[sys.argv[1]](state, sys.argv[2:])
    finally:
        FILE.write_text(json.dumps(state))
