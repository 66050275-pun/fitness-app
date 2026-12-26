# Food photo analysis and Hidden Fat integration

Scope: `66050275-pun/fitness-app`. Maxplus server integration is implemented following `66050275-pun/subject-ai` at commit `96f83e50c93887cb9075bf28ae1077ef49893b58` (read-only reference). The owner selected **Streamlit Secrets** credentials, rather than browser API-key entry. Actual provider credentials/model access and live vision compatibility must be configured/confirmed by the owner. Without complete server configuration the scanner remains available for manual entry and sends no food photos to Maxplus.

An optional [food library](#food-library) can answer a scan before any Maxplus call. It is off by default. Unless a paragraph mentions the library, this document describes the AI flow, which is unchanged while the library is off.

## Enable Maxplus on Streamlit

In **fitness-app's** Streamlit Cloud app, open **Settings → Secrets** and set:

```toml
MAXPLUS_API_KEY = "your-actual-maxplus-key"
MAXPLUS_MODEL = "an-actual-image-capable-model-id"
MAXPLUS_BASE_URL = "https://api.maxplus-ai.cc/v1"
MAXPLUS_DAILY_SCAN_LIMIT = 20
```

Use the exact model ID from your Maxplus account. It must accept OpenAI-style image input (`image_url`); listing a model alone does not prove vision support or quota. No default model, automatic model selection or automatic paid retry is assumed. Subject AI's source likewise states that live Maxplus compatibility was unverified. Keys entered in its browser are not stored in that repository and cannot be imported from it.

The complete template is `.streamlit/secrets.toml.example`. For local Streamlit, use the ignored `.streamlit/secrets.toml` or matching server environment variables. Never use a `VITE_*` key or commit real credentials. Refresh the app after saving Secrets; reboot it if Streamlit has not loaded the new settings.

Optional protections and notices:

- `MAXPLUS_ACCESS_CODE`: a separate service code of 16–256 characters. If set, callers enter it in the scan screen before analysis. It is not the vault PIN, is not written to local storage and clears on vault lock/page close. The server checks it with a constant-time comparison.
- `MAXPLUS_DAILY_SCAN_LIMIT`: 1–1,000 scan attempts per **Asia/Bangkok** calendar day, default 20, shared by this server process. The count is kept outside Streamlit's caches, which any visitor's browser can empty for everybody (`backend/shared.py`). It includes rejected photos after admission (with the food library on, a photo that fails validation before the library search is not counted), can reset on a process restart, and is not a provider billing guarantee. Configure spending limits in Maxplus too.
- Each browser session permits one in-flight request, at least five seconds between image attempts, and at most ten image attempts/hour. Candidate confirmation and the [run for missing nutrients](#picking-again-and-the-run-for-missing-nutrients) continue an already-admitted image attempt and do not count as another scan. Food library searches have their own limits and never use the owner budget; see [Limits](#limits). The owner budget also bounds four active requests across sessions, including confirmations.
- `MAXPLUS_PHOTO_NOTICE_EN` and `MAXPLUS_PHOTO_NOTICE_TH`: optional accurate processing/retention notices; supply both together. Default copy explains NutriAI → Maxplus → model-service processing without promising a provider retention policy.

## Maxplus API method taken from Subject AI

- Official default base: `https://api.maxplus-ai.cc/v1`, with owner-configured paths limited to that HTTPS host. Credentials, ports, queries, fragments, arbitrary hosts and redirects are rejected.
- Bearer authentication is added only by Python on the server.
- `GET {base}/models` reads `data[].id` via the server-side `list_models` helper; it is not called automatically on page load and generates no model answer.
- `POST {base}/chat/completions` uses `model`, `messages` and `max_tokens`. The food request includes a text instruction and a locally/server re-encoded JPEG as an OpenAI-style `image_url` data URL.
- Structured output is requested in the prompt, with no required `response_format` parameter. Parse `choices[0].message.content` (text or text blocks), then validate the food schema with strict Pydantic models before returning it. Unknown nutrition remains null, cooking fat must be included in total fat, and truncation/invalid JSON is an error.
- Bound upstream responses and use a 35-second server read timeout, 45-second primary-request cap and 25-second nutrient-request cap. The whole pipeline is bounded to 210 seconds inside the client's 240-second deadline. Map authentication, billing, quota, model/image support, timeout and response errors to safe EN/TH messages; never echo provider bodies, keys or photos.

## Streamlit transport

`streamlit_component/index.html` is a small, invisible handshaking component based on Subject AI's session bridge pattern. It runs alongside the existing `st.iframe`, forwarding only the typed food-analysis RPC. The application stays in its original srcdoc iframe and original storage origin, with its existing scrolling/viewport behavior; catalog fetches keep their existing CSP destination.

The Python `BrowserSession` is held in `st.session_state`, with request-ID deduplication, frame binding, acknowledgement, per-session events and cancellation. No separate Uvicorn port, public proxy endpoint, global photo cache or frontend provider key is introduced. While credits are on, a result somebody paid for can move to a new session of the same person ([details](#results-that-wait-20-minutes)). Otherwise results are shared between sessions only through the optional food library, which stores dish text, nutrition and photo fingerprints in Firestore, never photos or who scanned them. The RPC fragment reruns/polls independently of the app iframe and discards acknowledged upload payloads in the bridge. Jobs release owned photo payloads after completion. For ambiguous recognition, this session temporarily holds at most five sets of validated candidate nutrition (no photos; with the library on, also the photo's fingerprints), expiring after 20 minutes, cleared on cancellation/frame replacement and removed once the result of a pick is out. It also holds at most five meals that were sent with nutrients missing, for the run that can fill them in, under the same 20-minute and frame rules. Acknowledged response events are removed; remaining session/widget memory is subject to Streamlit's session lifetime.

The backend is registered in the client only when the public configuration is ready. Public config includes provider/model, processing notice and service-code requirement, plus `foodLibrary` while the library is on; never the API key, service code or service-account key. Changing its version resets client consent. Plain `npm run dev` has no Streamlit parent and retains manual entry; use `python -m streamlit run streamlit_app.py` for the connected server flow.

## Client flow

1. Take photos or choose up to five JPEG/PNG/WebP photos using the platform picker. The gallery accepts multiple selections; the camera can append another photo. Each photo represents one dish/portion, with a Skip duplicate action. The camera option is a browser/native picker hint.
2. Locally decode, resize to at most 1,600px per side and re-encode as JPEG. Reject input files over 12 MiB, unreasonable decoded dimensions and prepared payloads over 4 MiB. Re-encoding removes original EXIF metadata and the original filename; visible content in the photo remains visible.
3. Show the configured backend label and EN/TH processing notice. Require explicit consent for the selected queue. Adding photos or changing backend registration resets consent. An optional dish hint (160 characters) is treated as untrusted data, not instructions.
4. Analyze starts a sequential queue and returns to Home. A floating activity pill displays completed milestones and opens the queue. Navigation inside the unlocked app preserves work; Cancel, Clear, page close and vault lock stop work and ignore late responses. With credits a countdown comes first, and a lock or a closed page does not lose a scan that is with the AI ([details](#what-the-app-does)). Each image/confirmation RPC has a 240-second client deadline. No OS background worker or cross-device job exists; ordinary privacy/idle locking remains active.
5. With the food library on, search it first ([flow](#flow)). Otherwise, or when nothing matches, analyze with AI and validate the JSON. A clear high-confidence single dish proceeds to detailed nutrients. An uncertain/low-or-unknown-confidence dish or multiple identities pauses that photo with 1–3 choices, while other photos continue. Selecting ONE candidate resumes its detailed nutrients via a text-only confirmation RPC without another photo upload. If that fails or is stopped, the choices come back and can be picked again. Selecting a library dish returns its stored meal with no AI call. None fitting allows a user-initiated hint/retry or manual entry. Genuine non-food/unrecognizable images remain errors, not forced invented choices.
6. Review and confirm each portion separately in the actual local day's diary. Alternatives and unfinished results never add calories. Scan IDs prevent duplicate confirmation of that draft; different photos of the same dish need the explicit Skip action. Saving one leaves the other results available; a rejected persistence queue restores the draft. Missing nutrition/confidence stays `null`; accepted writes use existing vault status/retry controls.

Manual nutrition entry is available before backend setup and after analysis errors. It uses the same review/accounting flow and is labeled manual. Blank macro values remain unknown; calories, a name and a portion description are required to save.

## Detailed mode and simple mode

**Settings → Display → Detailed mode** (`userPreferences.detailedMode`, saved in the encrypted vault) decides how much the scan screens show. Everyone who used the app before the setting existed starts with it on, so their screens stay the same. A new user, and **Reset Preferences**, start with it off. Code asks `isDetailedMode()` in `src/utils/displayMode.ts`.

- **Detailed** shows everything the screens showed before, plus the side photo.
- **Simple** keeps what is needed to log the meal: name, portion, calories and macros, the first warning, one line about cooking oil, meal type, totals and the buttons. Progress has four plain labels. The service and model name, confidence, the full Hidden Fat card, ingredients, nutrients and the other warnings are in a closed **See analysis details** at the end. The saved-meal dialog folds its scan analysis and nutrients the same way. The photo privacy text, the consent box and the access code are never hidden.

### Side photo

In detailed mode, each photo in the queue can have **one** optional photo from the side, so the AI can see how high the food is or how full a bowl is. It does not count as one of the five photos.

1. It is prepared on the phone like the main photo (JPEG, at most 1,600 px and 4 MB, no EXIF) and kept in memory only. It is released together with its photo: when the meal is saved, skipped or cleared, and when the app is locked or closed. It never enters the vault. If detailed mode is switched off, also in the middle of a scan, it stays in memory but is not sent.
2. Adding one resets the consent box, like any added photo. On a library result it does not, because nothing is sent until the user presses a button that says it sends both photos. A consent given while the side photos were hidden (simple mode) does not cover them: the user is asked again.
3. The food library is searched with the **main photo only**. After a match the phone does not send the side photo. If the phone cannot make a fingerprint, the server searches from the uploaded photo; both photos are then in that one upload, and the server drops the side photo when it finds a match.
4. If the AI is needed, `analyze` carries both (`photo`, `sidePhoto`). The server checks and re-encodes the side photo like the main one and refuses a bad one with `request_invalid`. Both images go to Maxplus in **one** request, the main photo first, with instructions to judge the height from the second and to rely on the first if they show different dishes. In that case the AI only sets `sideMismatch`, and the server adds the warning to this user's result, so nothing about a side photo ends up in the shared library.
5. The result has `views: "top_side"` (otherwise `"top"`), which is saved with the meal. Old meals without it count as `"top"`. The server log gets the line `Food scan: 1 AI photo request with 2 images`, without any content.

**Re-check portion with both photos** appears on a library result that has a side photo. It asks the AI again with `skipCache: true`, but does **not** report the library dish as wrong. If the AI does not answer or the user stops it, the library result comes back with the user's changes. If the AI offered choices and a pick fails or is stopped, the choices stay instead; the library result comes back when a later pick is refused because the choices have expired. **Not this dish** and **None of these, analyze with AI** also send both photos.

Saving to the library is unchanged: the fingerprints, the views and the shape rule use the main photo only.

**Cost:** a side photo roughly doubles the image part of that one AI request. The six nutrient requests stay the same, a library match costs nothing extra, and the scan counts once toward `MAXPLUS_DAILY_SCAN_LIMIT`. Whether the estimates really get better depends on the model and was not measured.

## Transport registration

`src/services/foodAnalysisBackend.ts` exports `registerFoodAnalysisBackend` and these contracts:

```ts
interface FoodAnalysisRequest {
  photo: Blob;
  sidePhoto?: Blob;
  dishHint?: string;
  language: 'en' | 'th';
  signal: AbortSignal;
  onProgress?: (progress: FoodAnalysisProgress) => void;
  // Used only while the food library is on:
  skipLibrary?: boolean;                      // the user turned down the library for this photo
  recogniseOnDevice?: boolean;                // the user's setting; false leaves the fingerprint to the server
  beforePhotoUpload?: () => Promise<void>;    // awaited right before a photo is sent, for the 5.5 s spacing
}

interface FoodAnalysisBackend {
  label: string;
  photoProcessingNotice: { en: string; th: string };
  analyze(request: FoodAnalysisRequest): Promise<unknown>;
  confirmSelection?(request: Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'> & {
    selectionToken: string; candidateId: string;
  }): Promise<unknown>;
  discardSelection?(selectionToken: string): void;
  completeNutrients?(token: string, options: Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'>): Promise<unknown>;
  // Present only while the server offers the food library:
  library?: { rejectMatch(token: string, options: { language: 'en' | 'th'; signal: AbortSignal }): Promise<void> };
}
```

The request also accepts an optional `onProgress(progress)` callback for validated workflow milestones. Progress is a nonterminal event; only the final result/error releases the request.

Register the transport from trusted application initialization before the scan UI renders. Its implementation will call the agreed NutriAI backend with the agreed authentication and payload format. Provider credentials belong on the server. The client has no provider API-key field, arbitrary endpoint input or automatic upload.

The built-in registration is now `initializeStreamlitFoodAnalysis` in `src/services/streamlitFoodAnalysis.ts`. It uses a session-scoped Streamlit RPC to Python; the provider URL and credentials never become browser request destinations or headers. Other future trusted transports can still use the same registration contract.

## Backend response

Final nutrition uses `FoodAnalysisResult` in `src/types/index.ts`. Numbers are finite/non-negative; unknowns are `null`. Bounds are 20,000 kcal, 2,000g per macro and 10,000g serving weight. Confidence is 0–1. The provider prompt includes a JSON shape with `requiresConfirmation`, `question` and 1–3 `candidates`, each with its own whole-portion primary nutrition. Server validation also accepts older flat single-meal replies. A known confidence below 0.65 or missing confidence requires user confirmation; the number is only an AI estimate, not a calibrated accuracy guarantee.

Before detailed nutrients, an ambiguous result uses the public `FoodRecognitionChoices` envelope: `kind: "food_choices"`, opaque `selectionToken`, `question` and 1–3 `{id, name, description, confidence, reason}` items. Macros for all alternatives remain server-side and are not logged. `confirm_food` sends only the token and an `option-1`/`option-2`/`option-3` ID with the same consent/config/access checks. Server-held candidates cannot be replaced by client-supplied nutrition. The token works until its result is out; an expired or used one gets `selection_expired` and requires an explicit photo retry. Library choices use the same envelope with `source: "library"`, an empty `question` and `reason`, and `confidence: null`. Names/notes are requested in the selected language and escaped when rendered.

Example response, for explaining the contract:

```json
{
  "foodName": "Pork basil rice with fried egg",
  "servingDescription": "1 plate, approximately 350 g",
  "servingWeightGrams": 350,
  "calories": 612,
  "protein": 30,
  "carbs": 60,
  "fat": 28,
  "ingredients": ["Rice", "Pork", "Egg", "Basil"],
  "overallConfidence": 0.78,
  "warnings": ["Oil quantity and portion size are approximate."],
  "cookingFat": {
    "estimatedGrams": 10,
    "rangeMinGrams": 6,
    "rangeMaxGrams": 14,
    "confidence": 0.55,
    "sources": ["Cooking oil"],
    "assumptions": ["Cooking oil is included in the 28 g total fat."]
  }
}
```

`cookingFat` remains optional. One image request identifies the primary meal; six sequential text-only requests estimate no more than eight nutrients each. Together they request all 40 app-supported nutrient rows; omitted rows are completed as unknown (`null`), never zero. A known cooking-fat estimate requires a known total fat and cannot exceed it. Ranges must be ordered and contain the estimate. Micronutrients use the existing `MicronutrientProfile` units; known values appear with AI attribution, confidence and a brief estimation note; unknown rows remain available without numeric estimates. See [the complete inventory and Insights integration](MICRONUTRIENTS_INSIGHTS.md).

Ask the provider to estimate likely cooking method/oil/coconut/dressing contributions, describe assumptions and uncertainty, and **include them in total fat and total energy**. A photo supplies estimates rather than a measurement of oil used; an unknown contribution must remain unknown.

## Picking again and the run for missing nutrients

Both work for everybody, need no new photo and do not count toward the daily scan limit. Each takes one of the four active slots while it runs, and both can fail and be repeated: the server only wants five seconds between two runs with the same token (`session_rate_limit`), and the app waits 5.5 seconds by itself.

**Picking again.** The server keeps the choices of an uncertain scan until the result of a pick has been sent. If `confirm_food` fails or the user stops it, the same `selectionToken` works again, for the same or another candidate, and every try starts from an untouched copy of the candidate.

- The 20 minutes count from when the choices were made. A try does not extend them.
- A `cancel` for the `selectionToken` drops the choices. A `cancel` for the running `confirm_food` request does not, unless its result was already sent.
- In the app the item goes back to `needs_choice` with "Could not finish this dish. Pick it again: no new photo is needed." A problem with the service itself, such as a wrong access code, is named in front of it. After `selection_expired` the choices are dropped.
- Library choices are unchanged: no AI, used once.

**The run for missing nutrients.** When some of the six nutrient batches failed or were never tried, an AI result carries one more field. A library result never does.

```json
"missingNutrients": { "token": "5f0c…", "batches": 2 }
```

The review then shows **Some nutrients are missing** with the button **Analyze the missing part (free, once)**. It sends `complete_nutrients` with that token as `resultToken`; consent, access code and configuration are checked as for `confirm_food`. The server asks the AI for the missing batches only, with the same meal text as before, and answers:

```json
{ "kind": "nutrients_completed", "micronutrients": { "vitamins": [], "minerals": [], "otherNutrients": [] }, "missing": 0 }
```

- `micronutrients` has all 40 rows: what was known plus what this run found. `missing` is the number of batches that are still missing.
- The answer uses up the run, also when something is still missing. An error, a cancel, or a run in which every batch failed again (`provider_error`) does not.
- The token is random, bound to the session, frame and configuration, and valid for 20 minutes. A session keeps at most five. When the meal is saved, skipped or cleared, or the vault is locked, the app sends a `cancel` for the token and the server forgets the meal, as with choices.
- Nothing else about the meal changes: not its name, serving, calories, macros or cooking fat, and not what the user typed. Once nothing is missing, the app also removes the server's warning that some batches could not be analyzed. The result of this run is never saved to the food library.
- The app runs it in the scan queue, between two photos, because the bridge carries one request at a time. If the meal is saved or skipped first, the app stops the run and drops its answer.
- An unusable `missingNutrients` field is dropped and the meal is kept.

## Scans that use credits

Off by default. The owner switches it on with `BILLING_MODE` in Streamlit Secrets ([BILLING_SETUP.md](BILLING_SETUP.md), step 6). While credits are off, the public config, the notices, the page's security policy and every scan are as they were. `CLIENT_READY` in `backend/billing_settings.py` says that this version of the app counts down and warns before it charges ([plan](PAYMENT_AND_CREDIT_PLAN.md), D5). With `False` every mode counts as `"off"`.

| Secret | Value |
| --- | --- |
| `BILLING_MODE` | `"off"` (default); `"optional"`: who is signed in uses credits, everybody else scans as before; `"required"`: every AI scan needs credits. The food library and manual entry stay free in every mode |
| `BILLING_API_URL` | The https origin of the billing service, without a path |
| `BILLING_SERVICE_KEY` | At least 32 characters. Only the server has it |

Anything missing or invalid switches credits off, with one line in the log that names the setting. When they are on, the public config has `billing: {mode, apiUrl, protocol: "credits-v1"}`, both photo notices get one more sentence, and the config version changes, so people agree again. `streamlit_app.py` adds the address to `connect-src` of the page. If the page's policy is not as expected, there are no credits in this run.

### What a scan costs

`ScanCharge` in `backend/billing.py` is the only place that decides it. Whatever comes first counts:

| What came first | The billing service hears | Credits |
| --- | --- | --- |
| A result, also one with nutrients missing | settle `result` | full price |
| Up to 3 choices, before any pick | settle `choices` | full price |
| Something failed: the AI, the network, our code, an answer that cannot be used, or no food in the photo | release `system` | 0 |
| The user canceled after the photo went to the AI | settle `user_cancel` | full price |
| The scan ended before the photo went to the AI: after the hold, after a hold without a clear answer, or because the user canceled | release `not_started` | 0 |
| A dish from the library, no free slot, no scan left for today, a request that is not valid, a hold that was refused, or a page that went away before the hold | nothing | 0 |

A pick, its repeats and the free run for missing nutrients never hold credits. For a paid scan they report what the AI has cost with `POST /v1/usage`, without a job number, and trouble there changes nothing.

### Order inside `analyze`

```mermaid
sequenceDiagram
  participant Page as App and bridge
  participant Scan as Scan server
  participant Bill as Billing service
  participant AI as Maxplus
  Page->>Scan: analyze with billing {token, resumeKey}
  Scan->>Scan: checks, food library (a match is free and ends here)
  Scan->>Scan: prepare the photos, take one of 4 slots and one scan of the day
  Scan->>Bill: hold (token, job number)
  Bill-->>Scan: held, or a clear no (slot and scan of the day go back)
  Scan->>Scan: one step under a lock: canceled, or started
  Scan-->>Page: progress with credits {charged, started: true}
  Scan->>AI: photo, then 6 nutrient requests
  AI-->>Scan: answers, with their token usage
  Scan-->>Page: result or choices
  Scan->>Bill: settle or release, repeated until it answers
```

- The job number is the ID of the page's request. The token is read once, for the hold, and is not kept. It never goes to the AI provider, the library or a log.
- `libraryOnly: true` stops after the library, with `{kind: "food_library_miss"}`. The app uses it when there are not enough credits, no account or no billing service.
- `mode: "required"` without `billing` and without a library match gives the error `account_required`. A hold that fails gives `insufficient_credits`, `account_required` (the token was refused) or `billing_unavailable` (anything else, also no answer within 8 seconds).
- Right after the hold the server looks whether the page's line is still open. A page that was closed can seldom say so itself. If it is gone, the hold is released and nothing goes to the AI.
- The answer never waits for the billing service. So after an error the credits can still be held for a moment. `/v1/me` shows them as `wallet.held`, and they are not in `total`. While `held` is above 0 the app reads the balance again a few seconds later, and does not say "not enough credits" before that.
- `close()` repeats after 0.5, 1, 2, 4 … seconds, at most 60 apart, until 8 minutes after the hold. The service gives back a hold that nobody closed after 10 minutes.
- A hold whose answer never came may still have worked, so it is released.
- **One job number pays for one scan.** The number is taken when the request arrives, before anything can happen to it, because the end of a second scan with that number would close the hold of the first one. The second request gets the error `resume_first` when it has the right key, and `request_invalid` otherwise. A number that the billing service was asked about as lost cannot be used any more either.

### Cancel, and a page that is gone

The bridge sends two lists. `cancel` means that the user pressed it, or that the app needs the item no longer. `gone` means that the page went away while the request was running (`pagehide`). The page repeats both until the server has taken a message with them (`turn`).

- After `cancel` of a paid scan the page gets one event `{kind: "cancelled", creditsUsed}`, also when the scan had just finished, was refused, or had never arrived. The server knows whether the cancel came in time, so the app shows this number and not its own guess. `cancel` with the number of a paid scan also throws its waiting result away.
- Nothing is said when the server cannot know it: a page in a new session has to show its key with `resume_scan` before it can cancel that scan. The app has a text for this case.
- A changed config version is no cancel. For a paid scan that has gone out, and for paid choices or a free run that are open, the app must not send `cancel`, as it does today for every request: that costs the full price and deletes the result. It keeps its record and asks `resume_scan` with the new config, which binds the choices and the free run to the new version.
- After a lost connection the page may send its last request again, to a new session. A photo with `billing` is not scanned then, because the first one may have been charged. The answer is the error `resume_first`: the app asks `resume_scan` and goes on from what that says.
- After `gone`, or a new page in the same session, a paid scan whose photo is with the AI goes on, is charged as usual and keeps its slot of the 4. Every other job stops as before, and a hold is released.

### Results that wait 20 minutes

`PaidScanStore` in `backend/paid_scans.py` keeps the end of every paid scan in memory: the public result or the choices, what a pick or the free run needs, and the hash of the app's `resumeKey`. No photo, no token, no account. At most 200 scans, until 20 minutes after their end.

| Request (beside a running scan, no consent fields) | Answer |
| --- | --- |
| `resume_scan {jobId, resumeKey}`, once a second | `{kind: "scan_running"}`; the result or the choices; `{kind: "scan_failed", code}`; or `{kind: "scan_gone", creditsReturned}`. A wrong key gets `scan_gone` with 0. The errors `session_rate_limit` (asked too fast, or about more than 10 lost scans) and `billing_unavailable` are no end: the app keeps its record and asks again |
| `scan_received {jobId}` | None. The app has shown the final result, so it is deleted here |

- `scan_failed` always means that the scan cost nothing. It does not say that credits came back: perhaps none were held. The app may say "Your credits were returned" only if it had seen `credits.started` for that scan, and otherwise "No credits used". `creditsReturned: 0` means only that nothing came back now. The scan may have cost its price or nothing, so the app claims neither and points to the AI credits page.
- The `resumeKey` is 22 to 128 characters of A-Z a-z 0-9 _ and -.
- Choices and the free run move to the page that asked, and work there. One payment gives one dish: only one page can work on it at a time, and after a pick its dish takes the place of the choices. A page that then gets `selection_expired` can ask `resume_scan` for that dish.
- When the store is full, scans that failed go before results that somebody paid for. The store is a constant of the module and not in `st.cache_resource`, which any visitor's browser can empty for everybody.
- For a job this server never got, it asks the billing service (`/lost`). Credits come back only if the server restarted since, which the service sees from `serverRun`, the random name of this memory.
- `snapshot()` sends `session`, a random name of the browser session. The bridge passes it on with the config. When it changes while a paid scan is open, the app has to ask with `resume_scan`. The bridge then frees the place of that scan, or of the pick or free run that was waiting for an answer.

### What the app does

`paysWithCredits()` in `src/services/scanCredits.ts` is the one question: credits are on, and somebody is signed in or the mode is `"required"`. If not, there is no price, no countdown and no other message to the server than before, with one exception in `"optional"`: when the server's `session` changes during a pick or the free run, the app stops waiting at once, because the bridge has given up on that request too.

- **A press** is one action that sends photos toward the AI: Analyze, Retry, None of these, Not this dish, Re-check portion. All its photos share one countdown of 3 seconds (`src/screens/scanPresses.ts`). A press during a running countdown takes the waiting photos along and starts again at 3, so one Cancel is true for all of them. A press has a feature name, so that a photo of a menu can use the same gate later. Picking a dish and the free run for missing nutrients have no countdown.
- **During the countdown** the library lookup already runs. A photo goes out only when the time is over **and** its own lookup had no match. A lookup without an answer is no miss: the photo then goes up without its fingerprint, so that the server looks in the library again before the AI. If every photo is found, the countdown ends at once. Hidden, offline, locked or closed: nothing is sent, and it never starts again by itself. Another screen of the app is no cancel: the pill shows the same number and the same Cancel.
- **Right before a photo goes out** (`passToAI` in `src/screens/paidScans.ts`) the app asks the billing service for a token, compares its price with the one on the screen, and saves `{jobId, resumeKey, startedAt, price}` in the vault. If any of that fails, nothing is sent. Whoever signs out before that, while the mode is `"optional"`, scans without credits.
- **Without enough credits, without an account in `"required"`, or without an answer from the billing service** there is no countdown. The photo is looked up in the library with `libraryOnly`, and without a match the item says why.
- **A cancel** asks first from the moment the photo has left the phone, because it can cost the full price. The server's news that the AI has started arrives up to a second later, and in that time a cancel would cost credits without a question. The app then shows what the server says in `cancelled`, which can also be 0, or points to the AI credits screen when nothing comes within 10 seconds. A photo that waits is removed without a question.
- **A lock, a reload, a new session, a changed config and the 240-second limit** are lost connections and no cancels. The app asks `resume_scan` every 3 seconds, before any other photo of the queue, because the server does one scan at a time. After a reload the result is a new item without a photo, and the pill says "Your last scan is ready". After 5 questions without an answer the item offers **Get the result** instead, and the record stays. Giving up such a scan sends `cancel`, not `scan_received`: it may still run, or its photo may still wait in the bridge.
- **The records** are in the vault under `nutriai_paid_scan`, at most 10, each for 25 minutes, and in no backup. There can be several, because a result counts as delivered (`scan_received`) only when the user has opened its review, and for choices only with the final dish.
- **Another scan of a photo with choices** (Retry, None of these) keeps the choices until the new photo really goes out. A free cancel, too few credits or a silent service give them back.
- **The balance** is read when the scanner opens, before a press while it is not known or too low, and after every scan that went out, every cancel and every result that was fetched.

Tests of the app's part: `tests/scan-countdown.test.ts`, `tests/paid-scan-records.test.ts`, `tests/paid-scan-queue.test.ts`. The last one runs in both looks (`tests/paid-scan-queue-classic.test.ts` is the second run): each look draws the scanner itself, and nobody may pay without seeing the price, the countdown and what a cancel costs.

Tests of the server's part: `tests/test_billing_settings.py`, `tests/test_ai_usage.py`, `tests/test_billing.py`, `tests/test_paid_scan_store.py`, `tests/test_paid_scan.py`, with `tests/fake_billing.py` in place of the service.

## Accounting and persistence

- Cooking fat is a subset of `fat`, not a second food log. In the example, saving unchanged logs **28 g fat once**, including the **10 g** cooking estimate.
- Special Program users can change a known included estimate. Changing **10 → 13 g** changes total fat **28 → 31 g** and calories **612 → 639 kcal**. Repeating the same choice adds nothing. Other food macros remain unchanged.
- When no included amount is known, the user's first included amount identifies part of the existing total. It cannot silently increase the total. Further changes to a known amount use the difference rule. Clearing an included amount removes its classification while retaining current nutrition totals.
- The portion description is editable, with explicit instructions to update totals if the portion changes. For AI and manual results, micronutrients retain their original analysis basis and are not automatically rescaled. Food library results have portion controls that rescale everything together; see [Portions](#portions).
- Schema 9 adds optional `MealItem.scanAnalysis`: scan ID, source, original nutrition/portion/cooking-fat estimates, confidence/warnings, reviewed included cooking grams and edited fields. The meal snapshot stores reviewed nutrition; server-controlled provider/model provenance is preserved in optional metadata (`NutriAI food library` and the original AI model for a library meal; the session token is not saved), and legacy aggregate zeros are only a display/aggregation fallback for unknown values.
- Photo bytes/object URLs, hints, choices, consent, queue state and unfinished review strings are ephemeral and excluded from encrypted snapshots/backups. When a scan is logged, its top photo is re-encoded and kept encrypted on the device ([PRIVACY_AUDIT.md](PRIVACY_AUDIT.md#meal-photos--2026-12-24)); the side photo never is. App navigation preserves them until Clear, page close or vault lock. Saved/skipped items release their photos immediately; finishing all items clears the queue. A server/provider request already accepted may still complete or be billed; Maxplus/model-service retention follows their policies.
- Fat Gauge, Protein Radar and diary totals read the ordinary meal snapshot. The optional standalone extra-fat calculator remains for fat genuinely missing from another logged meal, with a visible instruction to avoid applying it to already-reviewed scan totals.

## Code map

- `foodAnalysisBackend.ts`: trusted transport registration; no default request.
- `aiFoodAnalysisAdapter.ts`: runtime response validation and conversion.
- `foodPhotoService.ts`: local image preparation.
- `foodScanService.ts`: review validation, delta accounting and metadata sanitization.
- `screens/foodScanController.ts`: picker, consent, cancellation, draft edits, confirmation and privacy lifecycle.
- `ScannerScreen.ts` / `FoodResultScreen.ts`: themed EN/TH UI.
- `HiddenFatScanner.ts` / `MealDetailModal.ts`: scan entry, today's results and saved analysis history.
- `appState.ts` / `storagePersistence.ts`: one-entry diary persistence and schema migration.
- `streamlitFoodAnalysis.ts` / `streamlit_component/index.html`: client registration and typed session RPC.
- `backend/settings.py`: server-only key/model/settings plus public capability metadata.
- `backend/maxplus.py`: official-host model listing, one vision request and compact text-only nutrient requests.
- `components/FoodScan/MissingNutrients.ts`: the button for the run for missing nutrients.
- `backend/food_scan_pipeline.py`: six sequential nutrient batches, or only the missing ones, bounded cancellation, partial-result handling and real stage progress.
- `backend/food_analysis.py`: strict server response schema and included-fat validation.
- `backend/streamlit_transport.py`: session jobs, cancellation, deduplication and bounded owner request budget.
- `backend/billing_settings.py`, `backend/billing.py`, `backend/paid_scans.py`: [scans that use credits](#scans-that-use-credits).
- `src/screens/scanPresses.ts`, `src/screens/paidScans.ts`, `src/utils/scanCountdown.ts`, `src/services/scanCredits.ts`, `src/services/paidScanRecords.ts`, `src/components/FoodScan/ScanCredits.ts`: [the app's part of it](#what-the-app-does).
- Food library files: see [its own code map](#library-code-map).

## Batched analysis and percentage progress

The reported production error was `response_invalid` (the UI showed “The AI result could not be validated”). This code can originate from provider JSON parsing or nutrition validation; the screenshot alone does not prove a timeout or size limit. The previous all-in-one request allowed 6,500 output tokens and rejected the entire scan when a detailed nutrient failed validation.

The current workflow:

1. Send the prepared JPEG once to identify the whole portion, calories/macros and included cooking-fat estimate. Keep the output cap at 2,500 tokens. Validate these primary values separately, ignoring unrequested extra detail fields. Bare numeric strings are accepted as numbers; unit-bearing text, negative/non-finite/out-of-bound amounts and inconsistent cooking-fat totals remain invalid.
2. Freeze the validated primary portion. Send six compact **text-only** requests, each with at most eight requested nutrient keys, canonical units and a bounded meal context. Each reply has only `key`, `amount`, `confidence`, `note`, capped at 1,400 output tokens. No profile, PIN or extra photo upload is sent.
3. Merge each validated group into the same 40-row profile. Batch replies cannot replace the food, serving, calories or macros. If a batch is invalid/incomplete, continue with other batches; if a provider timeout/quota/auth/availability error occurs, stop further detail requests. Preserve the primary meal and successful groups, fill unavailable rows with null and show a localized warning before confirmation. There are no automatic paid retries; the user can ask for the missing groups [once more](#picking-again-and-the-run-for-missing-nutrients).
4. Retain one scan ID and one final review/diary confirmation. Partial results are not logged while the workflow is running.

Progress is completed-workflow progress, not elapsed time or upload-byte progress: 0% local preparation, 10% ready to send, 15% server photo accepted, 30% primary meal validated, 40–90% after handled nutrient batches, 95% combining, and 100% once the final combined result is validated. With the food library on, 10% also covers downloading the recogniser, 11% is the fingerprint on the phone, 12% the library search and 14% ready to send after a miss; a library answer then goes straight to 100% or to the choices. A partial-result fallback can advance to combination early; its batch counter remains the actual number handled. The result's warning explains unavailable groups.

Both sidecar and client keep pending requests alive for progress events. Frame/request/generation binding and monotonic per-photo validation ignore stale progress. Cancel and vault lock stop later requests; an already accepted call may still be billed. Back/navigation now preserves the queue. The activity pill and per-photo meters update in place, respect Reduce Motion, and do not replace the current screen/form on every milestone. The queue percentage averages completed milestones; errors/skips count as handled, with separate ready/choice/error labels. 100% does not imply every photo produced a valid result.

The daily limit counts **image scan attempts that go to the AI**, per photo. A photo answered by the food library does not count. One full portion makes at most **seven provider calls** (one image + six text), including an ambiguous image resumed after selection. A pick that failed and is repeated makes up to six text calls again, and the run for missing nutrients one per missing batch. Selecting a candidate does not restart recognition or consume another logical scan; an explicit retry does. Without repeats, five photos therefore make up to 35 provider calls, and the default 20-scan allowance permits up to 140 calls per process/day, with four active jobs globally and one per browser session. Repeated picks and runs for missing nutrients come on top: the daily limit does not count them, and only the 5-second spacing, the 20 minutes and the job limits hold them back. This bounds work but is not a provider billing guarantee. No automatic paid retry is added.

## Food library

An optional, shared list of dish nutrition in Google Cloud Firestore. A small image model turns a photo into a **fingerprint** (384 numbers), and the server finds saved dishes with a similar fingerprint. A close match replaces the AI scan. Owner steps, costs and tuning are in [FOOD_CACHE_SETUP.md](FOOD_CACHE_SETUP.md).

The library is off by default (`FOOD_CACHE_ENABLED`). While it is off, requests, results, notice text, public config and config version are the same as before it was added, and its packages are not loaded. It is used only when Maxplus is configured too.

It was tested with a local Firestore emulator, a local Streamlit server and desktop Chromium. The owner runs it on Streamlit Community Cloud with real Firestore. Nothing in this repository tests that setup.

### Flow

1. The phone prepares the JPEG as before. Then a worker in the browser makes the fingerprint. The first scan downloads the model and the runtime (about 29 MB) and keeps them in Cache Storage.
2. The phone sends `lookup_food` with the fingerprint only. The server returns one of three answers:
   - **Match** (distance up to `FOOD_CACHE_MATCH_DISTANCE`, default 0.08): the stored meal. No photo upload and no Maxplus call.
   - **Choices** (up to `FOOD_CACHE_CHOICE_DISTANCE`, default 0.18): up to 3 stored dishes, nearest first, one per name. A dish is as near as its nearest view. Picking one returns its stored meal without an AI call.
   - **Miss**: the phone continues with step 3.
3. The phone sends `analyze` with the photo and the fingerprint. The normal AI flow runs.
4. After the answer is sent, the server saves a trustworthy result, with fingerprints of the photo turned, mirrored and closer ([Write-back](#write-back)).

If the phone cannot make a fingerprint, it sends `analyze` with the photo only. The server then makes the fingerprint and searches the library **before** it reserves the Maxplus budget. A match or choices end the request there.

The library is skipped, for reading and for writing, when the photo has a **dish name (hint)**: the hint tells the AI something the library cannot know. "Not this dish" and "None of these, analyze with AI" send the same photo again with `skipCache: true`, which skips the search. Its result can still be saved.

### RPC

All actions go through the Streamlit bridge, one at a time. All of them also carry `language`, `consent`, `configVersion` and `accessCode`, with the same checks as before.

| Action | Payload | Result |
| --- | --- | --- |
| `lookup_food` | `vector` (384 finite numbers, length 1 ± 0.02), `embeddingModel` | A meal, library choices, or `{"kind": "food_library_miss"}` |
| `analyze` | `photo`, `dishHint`, optionally `sidePhoto` (see [Side photo](#side-photo)), and with the library `clientVector` + `embeddingModel`, `skipCache` | As before, or a library meal, or library choices |
| `confirm_food` | `selectionToken`, `candidateId` | As before, or the stored meal for a library choice |
| `complete_nutrients` | `resultToken` | `{"kind": "nutrients_completed", …}` (see [above](#picking-again-and-the-run-for-missing-nutrients)). Works without the library too. |
| `reject_cache_match` | `cacheToken` | `{"kind": "cache_match_rejected"}` |

- A library meal has the normal result shape plus `cacheMatch: {"token": "…"}`, with `analysisProvider: "NutriAI food library"`, `analysisModel` set to the AI model that made the estimate, and `overallConfidence: null`.
- The token is random, valid for 20 minutes in one session and frame, and used up by one rejection. The Firestore document ID never leaves the server. An unknown or expired token still gets the normal answer but changes nothing.
- `lookup_food` refuses a wrong length, model or value with `request_invalid`. In `analyze`, an unusable `clientVector` counts as none, and the server makes its own.
- While the library is on, the public config has `foodLibrary: {"enabled": true, "embeddingModel": "<id>"}`. If that ID differs from the app's own, the phone does not make fingerprints.
- While the library is off, the two new actions and the three new `analyze` fields are refused with `request_invalid`.

### Stored document

One document per **view** of a dish, in the collection `FOOD_CACHE_COLLECTION`, because a Firestore vector index covers one fingerprint per document. The original has an automatic ID. Its other views have that ID plus the view's name, such as `…-rot90`, and are full copies with their own `view` and `embedding`.

| Field | Content |
| --- | --- |
| `schemaVersion` | `2`. Version 1 documents, from before the views, are still found: each is a dish of its own with one view. |
| `dishId` | ID of the original's document, the same in all views of a dish |
| `view` | `original`, `flip`, `rot90`, `rot180`, `rot270` or `zoom` |
| `language` | `en` or `th`; a search only finds dishes in the user's language |
| `embeddingModel` | ID of the model that made the fingerprint |
| `foodName`, `servingDescription`, `ingredients`, `warnings` | Text from the AI result |
| `referenceGrams` | Weight of the analyzed portion, also the portion shown first |
| `nutritionPer100g` | `calories`, `protein`, `carbs`, `fat` |
| `micronutrientsPer100g` | The 40 nutrient rows, amounts per 100 g |
| `cookingFatPer100g` | The cooking-fat estimate per 100 g, or `null` |
| `sourceModel` | The Maxplus model that made the estimate |
| `createdAt`, `hitCount`, `rejectCount` | Time and use counts. Only the original's counts are used; in other views they stay 0. |
| `embedding` | The fingerprint of this view, a Firestore vector of 384 numbers |

Unknown values stay `null` and never become 0. Documents that are read back pass the same validation as an AI answer, and a malformed one is ignored. Library values are earlier AI estimates, not measured nutrition, and the app says so.

### Write-back

An AI result is saved only when **all** of these hold:

- no dish hint
- calories and portion weight are known, and the weight is above 0
- all six nutrient batches completed without a failure
- confidence is at least 0.65, or the user picked this dish from the AI's choices in the same language
- the photo is not longer than 1.5:1. The fingerprint sees only the middle square, so a dish at the edge of a longer photo would be saved under the wrong picture.
- the server could make its own fingerprint from the uploaded photo
- the phone's fingerprint, if one was sent, is within 0.02 of the server's. This keeps broken or forged fingerprints out of the shared library.

The server stores its **own** fingerprints. If any view of a saved dish is within `FOOD_CACHE_DEDUPE_DISTANCE` (0.05) of the photo, that dish gets `hitCount + 1` and nothing new is added. After "Not this dish" or "None of these" it gets no hit either, because it is probably the dish the user just turned down.

**Views.** A fingerprint changes when the photo is turned or mirrored, so a new dish is saved with up to `FOOD_CACHE_EXTRA_VIEWS` (default 5) more fingerprints of the same photo: mirrored, turned by 90°, 180° and 270°, and the middle 85%. They need no AI call and no change on the phone.

- They are made on their own thread while the AI works, one at a time, and other users' lookups can go in between. The answer never waits for them. After the answer, saving waits up to 10 s and stores what is ready.
- A view within `FOOD_CACHE_DEDUPE_DISTANCE` of one already kept is left out. A round plate seen from above looks the same when it is turned.
- A view within `FOOD_CACHE_MATCH_DISTANCE` of **another** dish is left out, because it would take that dish's matches. So is a view that could not be checked in time. After "Not this dish", the dish that was turned down does not count here: it is probably the wrong name for this very food.
- The closer view is left out when it is more than 0.10 from the whole photo. The AI names the dish from the whole photo, and a middle that looks different may be another dish. With photos of two dishes, 90% of the closer views would have answered for the wrong one, and with this limit 5%.
- The original and its views are written in one batch: all of them or none.

Measured with one Food-101 photo of each of 101 dishes, and new "scans" made by turning, enlarging and darkening those photos. The limit is the default match distance, 0.08:

| Scan of the same picture | Found with one fingerprint | Found with the views |
| --- | --- | --- |
| Turned by 90° or 270° | 12% | 87% |
| Upside down | 8% | 72% |
| Mirrored | 82% | 90% |
| 1.3× closer | 55% | 76% |
| Turned by 20° to 70° | 11% | 15% |

None of these matches was wrong, and no view caused a wrong match with 1,919 photos of the same dishes by other people. A dish took 4.2 documents on average. Really turning the food also changes the light, the background and the side the camera sees, which this test does not cover.

"Not this dish" adds 1 to the dish's `rejectCount`, whichever view matched. When `rejectCount` is at least 3 and `rejectCount × 3` is at least `hitCount`, the server deletes `embedding` from **all** views of the dish, so searches no longer find it. The documents stay. If the original was deleted by hand, there is no count, and one rejection removes the views that are left.

One browser session counts each dish at most once as a hit (shown or picked) and once as a rejection, so repeating a scan cannot push a shared dish out or keep it in.

### Fallbacks

A library or model problem is never shown as an error. The scan continues on the next path. Only a refusal that also applies to the photo ends the scan: a wrong access code, or a consent that is no longer valid.

| Situation | What happens |
| --- | --- |
| The phone has no WebAssembly SIMD, Worker, Cache Storage or `crypto.subtle`, reports less than 2 GB of memory, has Save-Data on, or the user turned **Recognise dishes on this phone** off | The photo is sent; the server makes the fingerprint |
| The recogniser download takes over 20 s | The same for this photo. The download continues, and later photos do not wait for it again. |
| The download fails | The same. The next photo tries again. |
| The user turns **Recognise dishes on this phone** off during the download | The download stops, and the photo is sent |
| The app is locked during the download | The download finishes and is saved, but the recogniser starts only with the next photo |
| Wrong checksum, a runtime that does not start, or a fingerprint that takes over 5 s | The same, for the rest of the session |
| The photo is longer than 8:1 | No fingerprint on either side; AI scan, nothing saved |
| `lookup_food` is refused with `access_denied` or `consent_required` | The scan ends with that message, and the **photo is not uploaded**: the server would refuse it for the same reason |
| Firestore is slow, fails or has no index | Counts as a miss. The server waits at most 4 s for Firestore; the phone waits at most 8 s for the whole lookup. |
| The server's model is not ready | It waits up to 3 s for the fingerprint, then counts as a miss. Saving waits up to 10 s for it, and without a server fingerprint the AI result is not saved. A failed model load is tried again after 15 minutes. |
| Two other photos are already being searched by the server | This photo waits up to 1 s for a place, then goes to the AI. This limits memory and applies only to photos without a phone fingerprint. |
| Saving, or counting a hit or rejection, fails | Ignored. This runs after the answer is sent and delays nobody. |
| Settings are missing or invalid, the key cannot be read, or packages are missing | The library is off |

### Limits

| Limit | Value |
| --- | --- |
| `lookup_food` per browser session | 1 per second and 60 per hour, separate from the image limits. The app waits 1.2 s between lookups. |
| Library searches per server process | `FOOD_CACHE_DAILY_LOOKUP_LIMIT` per Bangkok day (default 2,000), including searches made from a photo. After that, every search is a miss. The checks before saving are not counted. |
| `analyze` per browser session | Unchanged: 5 s apart and 10 per hour, also when the library answers it |
| Maxplus daily scans and active jobs | Used only when a photo goes to the AI |
| Library tokens per session | 32, the oldest is dropped first |

With the library on, the app's 5.5 s pause between photos applies only to photos that are really uploaded.

### Portions

Only library results have portion controls: 0.5×, 1×, 1.5×, 2× and a field for grams. Calories, macros, cooking fat with its range, and all nutrients change in proportion to the stored weight, and unknown values stay unknown. Every change starts from the meal as it arrived, so rounding does not add up. A calorie, macro or cooking-fat number that the user corrected changes in proportion too, instead of going back to the library's value, and a field the user emptied stays empty. The nutrient table always follows the library's values. The name, the meal type and an edited portion description stay.

### Privacy

- The phone sends the fingerprint for a lookup. It sends the photo when nothing matches, when it cannot make a fingerprint, when there is a dish hint, or when the user asks for a new analysis. The photo goes on to Maxplus only when no library dish is used.
- Stored documents hold no photo, dish hint, user, session, frame or network address. They do hold the fingerprints of the photo and its views, and the AI's text about the dish. The photo is kept in memory only until those are made. The library is shared, so other users can see that text and the numbers. For a photo that may be saved, the AI is told to describe only the food and to leave out names and other personal text. That is an instruction, not a guarantee.
- A fingerprint is not a readable picture, but it is calculated from the user's photo. Treat it as data from the photo, not as anonymous by proof.
- The processing notice changes while the library is on, which resets consent. An owner's custom notice is added after the library notice. If the two together exceed 5,000 characters, the library stays off.
- The service-account key stays on the server. Logs contain error types and setting names, never keys, photos or fingerprints.
- The recogniser is downloaded from Hugging Face, which sees an ordinary request with the user's network address. No photo or fingerprint goes there.

### Model

One pin in `src/data/foodEmbeddingModel.json` is used by the browser and the server: the file, its exact revision, its SHA-256, its size and the preprocessing. The ID is `dinov2-small-q8@8b1f705a3a7f6f062f6bdd21986c1583d3ef105d-cls-v1`. The photo is resized to 256 px on the shorter side, cropped to the middle 224 × 224, and normalized. The fingerprint is the first (CLS) output token, scaled to length 1.

On 30 test photos, the browser's and the server's fingerprints of the same JPEG were 0.0012 to 0.0064 apart, in desktop Chromium. A different model needs a new ID and starts with an empty library; see [Changing the model](FOOD_CACHE_SETUP.md#changing-the-model). Licences are listed in [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md#food-library-and-on-device-recogniser--2026-12-23).

### Library code map

- `backend/food_cache_settings.py`: settings and the service-account key; anything invalid means off.
- `backend/food_embedding.py`: verified model download, preprocessing, and the server's fingerprints of a photo and its views.
- `backend/food_cache.py`: Firestore search, stored documents, write-back, hits and rejections.
- `backend/settings.py`: the library notice and `foodLibrary` in the public config.
- `backend/streamlit_transport.py`: the library actions, session limits, tokens and choices.
- `src/services/foodEmbedding.ts` and `foodEmbeddingRules.ts`: the app's entry point, and the rules for using the photo path instead.
- `src/services/foodEmbeddingFiles.ts` and `foodEmbeddingWorker.ts`: verified download, storage, and the worker that runs the model.
- `src/workers/foodEmbedding.worker.ts` and `src/utils/foodPhotoTensor.ts`: running the model, and preprocessing that matches Python.
- `src/services/streamlitFoodAnalysis.ts`: the order of fingerprint, lookup and photo upload.
- `src/screens/foodScanController.ts`: photo spacing, "Not this dish" reports and portion changes.
- `src/components/FoodScan/LibraryPortion.ts` and `src/utils/libraryPortion.ts`: badge, portion controls and scaling.
- `vite.config.ts`: the page's content security policy, with the recogniser's sources.
- Tests: `tests/test_food_cache.py`, `tests/test_food_embedding.py`, `tests/food-embedding.test.ts`, `tests/food-library.test.ts`, `tests/privacy.spec.ts`.

When `onnxruntime-web` is upgraded, update `RUNTIME_PIN` in `foodEmbeddingWorker.ts` too. A test fails if they do not match.
