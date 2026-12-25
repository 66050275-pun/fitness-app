#!/usr/bin/env bash
# Puts the Billing API on Google Cloud. Runs in Cloud Shell, from the top folder of the repository:
#
#   bash billing_api/setup.sh all
#
# Every command can run again without harm: it looks first and makes only what is missing. No secret is ever shown, except by
# `streamlit`, and none is put on a command line, where other programs could read it. The guide is docs/BILLING_SETUP.md.
set -Eeuo pipefail
trap 'stop "มีบางอย่างผิดพลาด (บรรทัด $LINENO)" "รันคำสั่งเดิมอีกครั้ง ถ้ายังไม่ได้ ส่งข้อความด้านบนมาถาม แต่อย่าส่งกุญแจหรือรหัส"' ERR
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# gcloud asks nothing on its own.
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

REGION=us-central1
SERVICE=nutriai-billing
JOB=nutriai-billing-maintenance
APIS=(run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com firestore.googleapis.com
      secretmanager.googleapis.com cloudscheduler.googleapis.com)

# ----------------------------------------------------------------------------------------- talking

say() { printf '%s\n' "$*"; }

stop() {
  trap - ERR
  printf '\nหยุด: %s\n' "$1" >&2
  [ $# -lt 2 ] || printf 'ลองทำ: %s\n' "$2" >&2
  exit 1
}

# step "what it does" "what to try when it fails" command ...
# Shows gcloud's own words only when something goes wrong.
step() {
  local what=$1 hint=$2 words
  shift 2
  say "- $what"
  words=$(mktemp)
  if ! "$@" >"$words" 2>&1; then
    tail -n 25 "$words" >&2
    rm -f "$words"
    stop "$what ไม่สำเร็จ" "$hint"
  fi
  rm -f "$words"
}

# A new account or database is not known everywhere at once.
patiently() {
  local try
  for try in 1 2 3 4 5 6; do
    if "$@"; then return 0; fi
    [ "$try" = 6 ] || sleep 5
  done
  return 1
}

# ask "question" [default]   puts the answer into $ANSWER
ask() {
  local shown=""
  [ -z "${2:-}" ] || shown=" [Enter = $2]"
  printf '%s%s: ' "$1" "$shown"
  IFS= read -r ANSWER || stop "ไม่มีคำตอบ" "รันคำสั่งเดิมอีกครั้ง แล้วพิมพ์คำตอบ"
  # Spaces around it, and what pasting on an iPad may add
  ANSWER=$(printf '%s' "$ANSWER" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
  ANSWER=${ANSWER:-${2:-}}
}

ask_hidden() {
  printf '%s (ตัวอักษรจะไม่ขึ้นบนจอ): ' "$1"
  IFS= read -rs ANSWER || stop "ไม่มีคำตอบ" "รันคำสั่งเดิมอีกครั้ง แล้ววางคำตอบ"
  printf '\n'
  # Secrets are plain letters and signs. Copying from Google's pages adds spaces of several kinds.
  ANSWER=$(printf '%s' "$ANSWER" | LC_ALL=C tr -cd '!-~')
  # Nothing shows while it is typed, so people paste again, and then it is there twice.
  say "  ได้รับ ${#ANSWER} ตัวอักษร"
}

ask_number() {
  while :; do
    ask "$1" "$2"
    if [[ $ANSWER =~ ^[0-9]{1,4}$ ]] && ((10#$ANSWER >= $3 && 10#$ANSWER <= $4)); then
      ANSWER=$((10#$ANSWER))
      return
    fi
    say "  ต้องเป็นตัวเลข $3 ถึง $4"
  done
}

# The app's address, as people copy it from the browser: with or without https, with a slash or more at the end.
ask_origins() {
  local part clean cleaned
  while :; do
    ask "ที่อยู่แอป เช่น https://ชื่อแอป.streamlit.app (ถ้ามีหลายที่ คั่นด้วย ,)" "$1"
    cleaned=""
    IFS=, read -ra parts <<<"$ANSWER"
    for part in "${parts[@]}"; do
      clean=$(printf '%s' "$part" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
      [[ $clean == *://* ]] || clean="https://$clean"
      clean=$(printf '%s' "$clean" | sed -E 's#^(https?://[^/?\#]*).*#\1#')
      if ! [[ $clean =~ ^https://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?$ ]]; then
        cleaned=""
        break
      fi
      cleaned="${cleaned:+$cleaned,}$clean"
    done
    if [ -n "$cleaned" ]; then
      ANSWER=$cleaned
      return
    fi
    say "  อ่านที่อยู่นี้ไม่ออก ต้องขึ้นต้นด้วย https:// ลอกจากช่องที่อยู่ของเบราว์เซอร์ตอนเปิดแอป"
  done
}

# ------------------------------------------------------------------------------------ the project

find_project() {
  command -v gcloud >/dev/null || stop "ไม่พบ gcloud" "เปิด Cloud Shell (ปุ่ม >_ ใน console.cloud.google.com) แล้วรันที่นั่น"
  PROJECT=$(gcloud config get-value project 2>/dev/null || true)
  [ -n "$PROJECT" ] && [ "$PROJECT" != "(unset)" ] ||
    stop "ยังไม่ได้เลือกโปรเจกต์" "เลือกโปรเจกต์ nutriai-billing ที่แถบด้านบนของ console แล้วเปิด Cloud Shell ใหม่"
  NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)' 2>/dev/null || true)
  [ -n "$NUMBER" ] || stop "เปิดโปรเจกต์ $PROJECT ไม่ได้" "ตรวจชื่อโปรเจกต์ที่แถบด้านบนของ console และบัญชี Google ที่ใช้"
  URL="https://$SERVICE-$NUMBER.$REGION.run.app"
  RUNNER="$SERVICE@$PROJECT.iam.gserviceaccount.com"
  CRON="$SERVICE-cron@$PROJECT.iam.gserviceaccount.com"
  say "โปรเจกต์: $PROJECT"
}

api_is_on() { [ -n "$(gcloud services list --enabled --filter="config.name=$1" --format='value(config.name)' 2>/dev/null)" ]; }

databases() { gcloud firestore databases list --format='value(name)' | sed 's#.*/##'; }

# The document that says: this script made the database.   marker GET | marker PATCH   prints the HTTP status
marker() {
  local token body=()
  # Google refuses a GET that carries something.
  [ "$1" = GET ] || body=(-H 'Content-Type: application/json' --data '{"fields":{"madeBy":{"stringValue":"billing_api/setup.sh"}}}')
  token=$(gcloud auth print-access-token) || return 1
  curl -s -g -m 30 -o /dev/null -w '%{http_code}' -X "$1" -H @<(printf 'Authorization: Bearer %s' "$token") \
    -H "x-goog-user-project: $PROJECT" "${body[@]}" \
    "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/setup/nutriai-billing"
}

marker_is_there() { [ "$(marker GET)" = 200 ]; }
write_marker() { [ "$(marker PATCH)" = 200 ]; }

# The food library's key can read every database of its project. The wallets must not be next to it.
only_our_database() {
  local found status=404
  # An API that was switched on a moment ago may still refuse. The last try shows Google's own words.
  found=$(patiently databases 2>/dev/null) || found=$(databases) ||
    stop "อ่านรายการฐานข้อมูลของโปรเจกต์นี้ไม่ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง"
  [ -n "$found" ] || return 0
  if [ "$found" = "(default)" ]; then status=$(marker GET || true); fi
  if [ "$status" != 200 ] && [ "$status" != 404 ]; then
    stop "ตรวจไม่ได้ว่าใครสร้างฐานข้อมูลในโปรเจกต์นี้ (Firestore ตอบ $status)" "รอหนึ่งนาทีแล้วรันอีกครั้ง"
  fi
  if [ "$status" = 404 ]; then
    stop "โปรเจกต์ $PROJECT มีฐานข้อมูล Firestore ที่สคริปต์นี้ไม่ได้สร้าง (เช่น คลังอาหาร หรือการติดตั้งที่หยุดระหว่างสร้างฐานข้อมูล)" \
      "สร้างโปรเจกต์ใหม่ชื่อ nutriai-billing แล้วเลือกโปรเจกต์นั้นก่อนรันอีกครั้ง กระเป๋าเครดิตต้องไม่อยู่โปรเจกต์เดียวกับคลังอาหาร"
  fi
}

make_database() {
  if [ -z "$(databases)" ]; then
    step "สร้างฐานข้อมูล Firestore" "รอหนึ่งนาทีแล้วรันอีกครั้ง" \
      gcloud firestore databases create --database='(default)' --location="$REGION" --delete-protection
    step "ทำเครื่องหมายว่าสคริปต์นี้เป็นคนสร้าง" "ลบฐานข้อมูลที่เพิ่งสร้างไม่ได้ง่ายๆ ให้สร้างโปรเจกต์ใหม่แล้วเริ่มใหม่" patiently write_marker
  fi
}

make_account() {
  if ! gcloud iam service-accounts describe "$1@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1; then
    step "สร้างบัญชีบริการ $1" "รันอีกครั้ง" gcloud iam service-accounts create "$1" --display-name="$2"
  fi
}

allow_in_project() {
  step "ให้สิทธิ์ $2" "รอหนึ่งนาทีแล้วรันอีกครั้ง" \
    patiently gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$1" --role="$2" --condition=None
}

# --------------------------------------------------------------------------------------- secrets

make_secret() {
  gcloud secrets describe "$1" >/dev/null 2>&1 ||
    step "สร้างที่เก็บความลับ $1" "รันอีกครั้ง" gcloud secrets create "$1" --replication-policy=automatic
}

# Prints nothing when there is no version yet, and fails when Google does not say.
newest_version() { gcloud secrets versions list "$1" --filter='state:enabled' --limit=1 --format='value(name)' 2>/dev/null; }

# store_secret NAME   reads the secret from its input, and puts the number of its version into $VERSION
store_secret() {
  local value name
  value=$(cat)
  make_secret "$1"
  say "- เก็บค่าลง $1"
  name=$(printf '%s' "$value" | gcloud secrets versions add "$1" --data-file=- --format='value(name)') ||
    stop "เก็บค่าลง $1 ไม่สำเร็จ" "รันอีกครั้ง"
  VERSION=${name##*/}
  [ -n "$VERSION" ] || VERSION=latest
}

make_key() {
  local version key
  make_secret "$1"
  # Not knowing is not the same as having none: a new key would sign everybody out and lock out the AI backend.
  version=$(newest_version "$1") || stop "ตรวจกุญแจ $1 ไม่ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง"
  if [ -z "$version" ]; then
    key=$(openssl rand -hex 32) || stop "สร้างกุญแจ $1 ไม่ได้" "รันอีกครั้ง"
    store_secret "$1" < <(printf '%s' "$key")
  fi
  may_read_secret "$1"
}

may_read_secret() {
  step "ให้บริการอ่าน $1 ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง" patiently gcloud secrets add-iam-policy-binding "$1" \
    --member="serviceAccount:$RUNNER" --role=roles/secretmanager.secretAccessor --condition=None
}

# --------------------------------------------------------------------------------------- service

# Reads the settings of the running service once. Secrets are not in it, only their names. A service that does not exist has
# no settings. Fails when Google does not say, because then the owner's settings would be replaced by our own.
read_service() {
  local found trouble
  SERVICE_ENV=""
  trouble=$(mktemp)
  if found=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json 2>"$trouble"); then
    SERVICE_ENV=$(printf '%s' "$found" | python3 -c '
import json, sys
for item in json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env", []):
    if "value" in item: print(item["name"] + "=" + item["value"])') || return 1
  elif ! grep -q "Cannot find service" "$trouble"; then
    tail -n 25 "$trouble" >&2
    rm -f "$trouble"
    return 1
  fi
  rm -f "$trouble"
}

# setting NAME [default]
setting() {
  local value
  value=$(printf '%s\n' "$SERVICE_ENV" | sed -n "s/^$1=//p")
  printf '%s' "${value:-${2:-}}"
}

service_is_needed() {
  find_project
  read_service || stop "อ่านการตั้งค่าของบริการไม่ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง ถ้ายังไม่เคยติดตั้ง ให้รัน bash billing_api/setup.sh all ก่อน"
  [ -n "$SERVICE_ENV" ] || stop "ยังไม่มีบริการ $SERVICE ในโปรเจกต์นี้" "รัน bash billing_api/setup.sh all ก่อน"
}

update_service() {
  step "ปรับการตั้งค่าของบริการ (ราว 1 นาที)" "อ่านข้อความด้านบน แล้วรันคำสั่งเดิมอีกครั้ง" \
    gcloud run services update "$SERVICE" --region="$REGION" "$@"
}

keep_three_images() {
  local rules
  rules=$(mktemp)
  cat >"$rules" <<'JSON'
[{"name": "keep-newest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 3}},
 {"name": "delete-others", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}]
JSON
  step "เก็บอิมเมจไว้แค่ 3 รุ่นล่าสุด" "รันอีกครั้ง" \
    gcloud artifacts repositories set-cleanup-policies cloud-run-source-deploy --location="$REGION" --policy="$rules" --no-dry-run
  rm -f "$rules"
}

# --------------------------------------------------------------------------------------- commands

all() {
  local origins trial job_command
  find_project
  # Once before anything is changed, if the project can already answer, and once when it surely can.
  if api_is_on firestore.googleapis.com; then only_our_database; fi
  step "เปิดบริการของ Google Cloud ที่ต้องใช้ (ราว 1 นาที)" "ตรวจว่าโปรเจกต์ผูกบัญชีชำระเงินแล้ว: เมนู Billing ใน console" \
    gcloud services enable "${APIS[@]}"
  only_our_database
  make_database
  make_account "$SERVICE" "NutriAI Billing API"
  make_account "$SERVICE-cron" "NutriAI Billing cleanup"
  allow_in_project "$RUNNER" roles/datastore.user
  allow_in_project "$NUMBER-compute@developer.gserviceaccount.com" roles/run.builder
  make_key billing-service-key
  make_key billing-token-key

  read_service || stop "อ่านการตั้งค่าเดิมของบริการไม่ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง"
  say ""
  ask_origins "$(setting APP_ORIGINS)"
  origins=$ANSWER
  ask_number "เครดิตทดลองต่อบัญชี (0 = ไม่ให้)" "$(setting TRIAL_CREDITS 15)" 0 1000
  trial=$ANSWER
  say ""
  # update-..., not set-...: a second run must not forget what `google`, `mail` and `settings` have added.
  step "สร้างและเปิดบริการบน Cloud Run (ครั้งแรกราว 3 ถึง 5 นาที)" "อ่านข้อความด้านบน รอหนึ่งนาที แล้วรันคำสั่งเดิมอีกครั้ง" \
    gcloud run deploy "$SERVICE" --source=billing_api --region="$REGION" --service-account="$RUNNER" --allow-unauthenticated \
    --min-instances=0 --max-instances=2 --memory=512Mi --timeout=60 \
    --update-secrets=BILLING_SERVICE_KEY=billing-service-key:latest,BILLING_TOKEN_KEY=billing-token-key:latest \
    --update-env-vars="^;^PUBLIC_URL=$URL;MAINTENANCE_ACCOUNT=$CRON;APP_ORIGINS=$origins;TRIAL_CREDITS=$trial"

  job_command=create
  if gcloud scheduler jobs describe "$JOB" --location="$REGION" >/dev/null 2>&1; then job_command=update; fi
  step "ตั้งงานล้างข้อมูลทุกครึ่งชั่วโมง" "รอหนึ่งนาทีแล้วรันอีกครั้ง" \
    gcloud scheduler jobs "$job_command" http "$JOB" --location="$REGION" --schedule="*/30 * * * *" --uri="$URL/internal/maintenance" \
    --http-method=POST --oidc-service-account-email="$CRON" --oidc-token-audience="$URL"
  keep_three_images
  step "ตรวจว่าใครก็เปิดบริการได้" \
    "ถ้าข้อความด้านบนมี 403 นโยบายขององค์กรอาจไม่ให้เปิดกับทุกคน (Domain restricted sharing) ใช้บัญชี Google ส่วนตัวสร้างโปรเจกต์ใหม่ ถ้าเป็นข้อความอื่น รอหนึ่งนาทีแล้วรันอีกครั้ง" \
    patiently curl -sS -f -m 20 "$URL/health"
  say ""
  say "เสร็จแล้ว บริการอยู่ที่ $URL"
  say "ต่อไป: bash billing_api/setup.sh google"
}

# Asks Google whether a client ID and the secret from the input belong together, and prints its word for it. The code is made
# up, so nobody signs in: "invalid_grant" means that only the code was wrong, "invalid_client" that the pair is.
google_says() {
  curl -s -m 20 https://oauth2.googleapis.com/token -d grant_type=authorization_code -d code=made-up --data-urlencode client_secret@- \
    --data-urlencode "client_id=$1" --data-urlencode "redirect_uri=$URL/signin/google/callback" |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["error"])' 2>/dev/null || echo "ไม่มีคำตอบที่อ่านได้"
}

google() {
  local client_id answer
  service_is_needed
  say ""
  say "ที่อยู่สำหรับช่อง Authorized redirect URIs ที่ Google:"
  say "$URL/signin/google/callback"
  say ""
  client_id=$(setting GOOGLE_CLIENT_ID)
  while :; do
    while :; do
      ask "Client ID" "$client_id"
      client_id=$ANSWER
      [[ $client_id =~ ^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$ ]] && break
      say "  Client ID ต้องลงท้ายด้วย .apps.googleusercontent.com"
      client_id=""
    done
    while :; do
      ask_hidden "Client secret"
      [ -z "$ANSWER" ] || break
      say "  ยังไม่ได้วาง Client secret"
    done
    answer=$(printf '%s' "$ANSWER" | google_says "$client_id")
    case $answer in
      invalid_client)
        say "  Google บอกว่าสองค่านี้ไม่ใช่คู่กัน ลอกทั้ง Client ID และ Client secret จาก client เดียวกันอีกครั้ง"
        say "  ถ้าปิดหน้าต่างนั้นไปแล้ว: Google Auth Platform > Clients > เลือก client > Add secret"
        continue ;;
      invalid_grant) say "- Google ยืนยันว่าสองค่านี้ใช้ได้" ;;
      redirect_uri_mismatch) say "- สองค่านี้ใช้ได้ แต่ที่อยู่ด้านบนยังไม่อยู่ใน Authorized redirect URIs ของ client นี้ อย่าลืมเพิ่ม" ;;
      *) say "- ตรวจกับ Google ไม่ได้ ($answer) บันทึกค่าไว้ก่อน" ;;
    esac
    break
  done
  store_secret billing-google-secret < <(printf '%s' "$ANSWER")
  may_read_secret billing-google-secret
  update_service --update-env-vars="GOOGLE_CLIENT_ID=$client_id" --update-secrets="GOOGLE_CLIENT_SECRET=billing-google-secret:$VERSION"
  say "เปิดปุ่มเข้าสู่ระบบด้วย Google แล้ว"
}

mail() {
  local user
  service_is_needed
  say ""
  while :; do
    ask "ที่อยู่ Gmail ที่ใช้ส่งรหัส" "$(setting MAIL_USER)"
    user=$(printf '%s' "$ANSWER" | tr '[:upper:]' '[:lower:]')
    [[ $user =~ ^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] && break
    say "  นี่ไม่ใช่ที่อยู่อีเมล"
  done
  while :; do
    ask_hidden "รหัสผ่านสำหรับแอป 16 ตัว (ไม่ใช่รหัสผ่าน Gmail)"
    [[ $ANSWER =~ ^[a-z]{16}$ ]] && break
    say "  รหัสผ่านสำหรับแอปเป็นตัวอักษรเล็ก 16 ตัว สร้างที่ myaccount.google.com/apppasswords"
  done
  store_secret billing-mail-password < <(printf '%s' "$ANSWER")
  may_read_secret billing-mail-password
  update_service --update-env-vars="MAIL_USER=$user" --update-secrets="MAIL_PASSWORD=billing-mail-password:$VERSION"
  say "เปิดการเข้าสู่ระบบด้วยรหัสทางอีเมลแล้ว"
}

settings() {
  local trial price
  service_is_needed
  say ""
  say "กด Enter เพื่อใช้ค่าเดิม"
  ask_number "เครดิตทดลองต่อบัญชี (0 = ไม่ให้)" "$(setting TRIAL_CREDITS 0)" 0 1000
  trial=$ANSWER
  ask_number "ราคาสแกนหนึ่งรูป (เครดิต)" "$(setting PRICE_FOOD_SCAN 3)" 1 100
  price=$ANSWER
  ask_origins "$(setting APP_ORIGINS)"
  update_service --update-env-vars="^;^TRIAL_CREDITS=$trial;PRICE_FOOD_SCAN=$price;APP_ORIGINS=$ANSWER"
  say "บันทึกการตั้งค่าแล้ว"
}

deploy() {
  service_is_needed
  step "สร้างและเปิดรุ่นใหม่ (ราว 3 นาที)" "อ่านข้อความด้านบน ตอนนี้รุ่นเดิมยังทำงานอยู่" \
    gcloud run deploy "$SERVICE" --source=billing_api --region="$REGION"
  say "รุ่นใหม่ทำงานแล้ว การตั้งค่าเดิมยังอยู่ครบ"
}

streamlit() {
  local key
  service_is_needed
  key=$(gcloud secrets versions access latest --secret=billing-service-key) || stop "อ่านกุญแจไม่ได้" "รอหนึ่งนาทีแล้วรันอีกครั้ง"
  say ""
  say "วาง 3 บรรทัดนี้ใน Streamlit: Settings > Secrets เหนือบรรทัด [gcp_service_account]"
  say "บรรทัดสุดท้ายเป็นกุญแจ อย่าส่งให้ใครและอย่าใส่ใน GitHub"
  say ""
  say 'BILLING_MODE = "off"'
  say "BILLING_API_URL = \"$URL\""
  say "BILLING_SERVICE_KEY = \"$key\""
  say ""
  say 'เปลี่ยน "off" เป็น "optional" เมื่อทำ prompt 6 เสร็จและพร้อมทดลอง'
}

check() {
  local public origin
  find_project
  report() {  # report 0|1 "part" "what to do"
    if [ "$1" = 0 ]; then say "พร้อม     $2"; else say "ยังขาด    $2  ->  $3"; fi
  }
  has() { if "$@" >/dev/null 2>&1; then echo 0; else echo 1; fi; }
  answers() { curl -s -f -m 20 "$URL$1"; }
  lets_in() { curl -s -m 20 -D - -o /dev/null -H "Origin: $1" "$URL/v1/public" | tr -d '\r' | grep -qi "^access-control-allow-origin: $1$"; }
  our_database() { api_is_on firestore.googleapis.com && [ "$(databases)" = "(default)" ] && marker_is_there; }
  has_keys() { [ -n "$(newest_version billing-service-key)" ] && [ -n "$(newest_version billing-token-key)" ]; }
  # Only a clear no counts: the button is there also when Google cannot be asked right now.
  google_works() {
    offers google && [ "$(gcloud secrets versions access latest --secret=billing-google-secret | google_says "$(setting GOOGLE_CLIENT_ID)")" != invalid_client ]
  }
  offers() { printf '%s' "$public" | grep -q "\"$1\""; }

  local again="bash billing_api/setup.sh all"
  read_service || true
  report "$(has our_database)" "ฐานข้อมูล" "$again"
  report "$(has has_keys)" "กุญแจ" "$again"
  report "$(has answers /health)" "บริการบน Cloud Run" "$again"
  report "$(has gcloud scheduler jobs describe "$JOB" --location="$REGION")" "งานล้างข้อมูล" "$again"
  public=$(answers /v1/public || true)
  if [ -n "$(setting APP_ORIGINS)" ]; then
    IFS=, read -ra parts <<<"$(setting APP_ORIGINS)"
    for origin in "${parts[@]}"; do report "$(has lets_in "$origin")" "แอปที่ $origin อ่านบริการได้" "bash billing_api/setup.sh settings"; done
  else
    report 1 "ที่อยู่แอป" "$again"
  fi
  report "$(has google_works)" "เข้าสู่ระบบด้วย Google" "bash billing_api/setup.sh google"
  report "$(has offers email)" "เข้าสู่ระบบด้วยอีเมล (ข้ามได้)" "bash billing_api/setup.sh mail"
  if [ -n "$public" ]; then
    say "เครดิตทดลอง: $(setting TRIAL_CREDITS 0) ต่อบัญชี, ราคาสแกน: $(setting PRICE_FOOD_SCAN 3) เครดิต"
  fi
}

usage() {
  say "วิธีใช้ (รันจากโฟลเดอร์บนสุดของ fitness-app ใน Cloud Shell):"
  say "  bash billing_api/setup.sh all        ติดตั้งทุกอย่าง รันซ้ำได้"
  say "  bash billing_api/setup.sh google     เปิดปุ่มเข้าสู่ระบบด้วย Google"
  say "  bash billing_api/setup.sh mail       เปิดการเข้าสู่ระบบด้วยรหัสทางอีเมล"
  say "  bash billing_api/setup.sh settings   เปลี่ยนเครดิตทดลอง ราคา และที่อยู่แอป"
  say "  bash billing_api/setup.sh deploy     ขึ้นรุ่นใหม่หลังโค้ดเปลี่ยน"
  say "  bash billing_api/setup.sh streamlit  พิมพ์ 3 บรรทัดสำหรับ Streamlit Secrets (มีกุญแจ)"
  say "  bash billing_api/setup.sh check      ตรวจว่าส่วนไหนพร้อม"
}

case "${1:-}" in
  all | google | mail | settings | deploy | streamlit | check) "$1" ;;
  help) usage ;;
  *) usage; exit 1 ;;
esac
