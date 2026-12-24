# Food library setup (Google Cloud Firestore)

The food library is optional and is **off** until you finish these steps. When it is on, a scan first looks for the same dish in a shared list of dish nutrition. A match answers without a Maxplus call, and usually without uploading the photo. How it works inside is described in [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md#food-library).

**What has been checked so far:** the code was tested with a local Firestore emulator, a local Streamlit server and desktop Chromium. The owner runs it on Streamlit Community Cloud with real Firestore, but nothing in this repository tests that setup. The emulator answers searches without any index, so it does not prove that your index or your service account's role is right. Do the check in step 8 before you rely on the library.

You need:

- a working Maxplus setup in the same Streamlit app (the library is not used without it)
- a Google account

Button names in the Google Cloud console may differ slightly from the ones below.

## Setup

### 1. Create a Google Cloud project

Create a **new project only for this library** in the [Google Cloud console](https://console.cloud.google.com/). The role in step 4 gives access to every Firestore database in its project, so do not share the project with anything else.

If Google asks for a billing account, link one. Then open **Billing → Budgets & alerts** and set a small monthly budget with email alerts. A budget only sends emails. It does not stop spending.

### 2. Turn on the Cloud Firestore API

Open **APIs & Services → Library**, search for **Cloud Firestore API**, and press **Enable**.

### 3. Create the database

Open **Firestore → Create database** and choose:

| Setting | Value |
| --- | --- |
| Database ID | `(default)`. The free daily quota applies to one database per project, and named databases do not get it. |
| Edition | Standard |
| Mode | Firestore Native |
| Security rules | Restrictive. The app uses a service account, so phones and browsers never need direct access. |
| Location | `nam5` (multi-region) or `us-central1` (Iowa). You cannot change it later. |

You do not need to create a collection. The app creates it with the first saved dish.

### 4. Create a service account and its key

1. Open **IAM & Admin → Service accounts → Create service account**, for example `nutriai-food-library`.
2. Give it one role: **Cloud Datastore User** (`roles/datastore.user`). It can read and write data, and nothing else is needed.
3. Open the new account, then **Keys → Add key → Create new key → JSON**. A file is downloaded, once only.

Treat this file like a password. Do not commit it, email it or paste it into a chat. If it leaks, delete the key on the same page and create a new one.

If Google refuses to create a key, your organization blocks them with the policy `iam.disableServiceAccountKeyCreation`. An organization administrator has to allow it for this project.

### 5. Create the search index

Open **Cloud Shell** (the `>_` button at the top of the console), make sure your new project is selected, and run this command exactly:

```sh
gcloud firestore indexes composite create --collection-group=food_cache_v1 --query-scope=COLLECTION --field-config=order=ASCENDING,field-path=language --field-config=order=ASCENDING,field-path=embeddingModel --field-config=field-path=embedding,vector-config='{"dimension":"384","flat":"{}"}' --database='(default)'
```

The index belongs to one collection in one database. If you change `FOOD_CACHE_COLLECTION` or `FOOD_CACHE_DATABASE` in step 6, change `--collection-group` or `--database` here too.

Check that it is ready:

```sh
gcloud firestore indexes composite list --database='(default)'
```

Wait until its state is `READY`. Until then every library search fails, so scans use the AI and **nothing is saved**.

### 6. Paste the secrets into Streamlit

In Streamlit Community Cloud, open the app's **Settings → Secrets**. Keep your `MAXPLUS_*` lines at the top and add this block **below** them:

```toml
FOOD_CACHE_ENABLED = true
FOOD_CACHE_COLLECTION = "food_cache_v1"
FOOD_CACHE_DATABASE = "(default)"
FOOD_CACHE_MATCH_DISTANCE = 0.08
FOOD_CACHE_CHOICE_DISTANCE = 0.18
FOOD_CACHE_DEDUPE_DISTANCE = 0.05
FOOD_CACHE_DAILY_LOOKUP_LIMIT = 2000
FOOD_CACHE_EXTRA_VIEWS = 5
# Optional: our own copy of the Thai products of Open Food Facts, see docs/OPEN_FOOD_FACTS.md.
OFF_USER_AGENT = "NutriAI/1.11 (replace-with-your-contact-email)"
# Shown to everybody in Profile. Set it before you offer the app to the public.
# OFF_DATA_CONTACT = "replace-with-your-public-email"

[gcp_service_account]
type = "service_account"
project_id = "replace-with-your-project-id"
private_key_id = "replace-with-your-private-key-id"
private_key = "-----BEGIN PRIVATE KEY-----\nreplace-with-your-private-key\n-----END PRIVATE KEY-----\n"
client_email = "replace-with-your-service-account@your-project-id.iam.gserviceaccount.com"
client_id = "replace-with-your-client-id"
auth_uri = "https://accounts.google.com/o/oauth2/auth"
token_uri = "https://oauth2.googleapis.com/token"
auth_provider_x509_cert_url = "https://www.googleapis.com/oauth2/v1/certs"
client_x509_cert_url = "replace-with-your-client-certificate-url"
universe_domain = "googleapis.com"
```

Copy each value from the JSON file. Three things to watch:

- **`[gcp_service_account]` must be the last block.** In TOML, every line below that heading belongs to it. A `MAXPLUS_*`, `FOOD_CACHE_*` or `OFF_*` line below it is not found. The same is true for any other `[table]` you already have.
- Copy `private_key` as one line, with its `\n` parts, inside double quotes.
- Use the same names as the JSON file, but write `name = "value"` instead of `"name": "value",`.

If you prefer, paste the whole JSON file between three single quotes instead of the table. This line must then stand **above** any `[table]`:

```toml
gcp_service_account = '''
{ paste the whole JSON file here }
'''
```

What the settings mean:

| Setting | Default | Meaning |
| --- | --- | --- |
| `FOOD_CACHE_ENABLED` | `false` | Turns the library on |
| `FOOD_CACHE_COLLECTION` | `food_cache_v1` | Firestore collection for the dishes |
| `FOOD_CACHE_DATABASE` | `(default)` | Firestore database |
| `FOOD_CACHE_MATCH_DISTANCE` | `0.08` | Up to this distance, the dish is shown as the answer |
| `FOOD_CACHE_CHOICE_DISTANCE` | `0.18` | Up to this distance, up to 3 dishes are offered as choices |
| `FOOD_CACHE_DEDUPE_DISTANCE` | `0.05` | A new AI result this close to a saved dish counts as the same dish and is not saved again |
| `FOOD_CACHE_DAILY_LOOKUP_LIMIT` | `2000` | Library searches per Bangkok day in one server process. After that, scans use the AI. A restart resets the count. |
| `FOOD_CACHE_EXTRA_VIEWS` | `5` | How many turned, mirrored and closer views are saved with a new dish, 0 to 5. See [Write-back](FOOD_SCAN_BACKEND.md#write-back). |

`OFF_USER_AGENT` belongs to a second, separate library: packaged products from Open Food Facts are kept in `off_products_v1` and can be searched in the app. Open Food Facts asks for a contact address in this form and sees it. Leave the line out if you do not want that library. Everything about it, with its other settings and the nightly import, is in [OPEN_FOOD_FACTS.md](OPEN_FOOD_FACTS.md).

The default distances are strict. [Tune the distances](#tune-the-distances) has two values to try once the library works. The distances must be from 0 to 1, and `CHOICE` must be the largest. Any invalid value turns the library off. Scans then work as they do without it.

For a server without Streamlit Secrets, use the same names as environment variables and put the whole JSON key into `GCP_SERVICE_ACCOUNT`. `FOOD_EMBEDDING_MODEL_FILE` can point to a copy of the model file on the server, which skips the server's download. The copy must be the exact file pinned in `src/data/foodEmbeddingModel.json`.

### 7. Reboot the app

Save the secrets and reboot the app from its menu.

- Everyone is asked to agree to photo processing again. The notice text changes because the library changes what is sent and stored.
- The server downloads the model (24.4 MB) from Hugging Face in the background. It keeps the file in its temporary folder, so a fresh server downloads it again.
- The library adds about **145 MB** of server memory (measured on a development machine, not on Streamlit). Streamlit documents 690 MB to 2.7 GB per app, as of February 2024. If the app restarts or slows down after this change, check memory first.

If you use your own `MAXPLUS_PHOTO_NOTICE_EN` and `MAXPLUS_PHOTO_NOTICE_TH`, the app puts the library notice in front of them. Keep yours under **4,200 characters in English and 4,300 in Thai**. If one is longer, the library stays off, and the log names the two settings.

### 8. Check that it works

1. Open **Profile → App Settings**. With the library on, there is a switch **Recognise dishes on this phone**. If it is missing, the library is off: look at the log.
2. Scan a clear photo of one dish **without a dish name**. The first scan shows "Downloading the dish recogniser (29 MB, one time)", then "Checking the NutriAI food library…", then the normal AI steps.
3. In the Google Cloud console, open **Firestore → `food_cache_v1`**. There should be up to 6 new documents with the dish name and the same `dishId`, one for each view of the photo (`view`). The one with `view` = `original` has the counts, now `hitCount` 0. A result is saved only when all the rules in [Write-back](FOOD_SCAN_BACKEND.md#write-back) hold, so try a clear photo of another dish if nothing appears. A photo longer than 3:2, such as 16:9, is never saved.
4. Clear the queue and scan the **same photo** again. The result should show **From the NutriAI food library**, and `hitCount` of the original should become 1. Then turn the food or the phone by a quarter or half turn and scan once more: that should come from the library too.
5. Change the portion with the 0.5× to 2× buttons, then try **Not this dish**. `rejectCount` should become 1, and the photo should go through a normal AI scan.

If something is wrong, open the app's log (**Manage app**). Most problems are logged only once until the app restarts, with the error type and no details. Keys and photos are never logged.

| Log line or symptom | Likely cause |
| --- | --- |
| `Food library is off: check …` | The named setting is missing or invalid. For `the length of MAXPLUS_PHOTO_NOTICE_…`: your own notice is too long (step 7). |
| `Open Food Facts library …` | It belongs to the other library. See [OPEN_FOOD_FACTS.md](OPEN_FOOD_FACTS.md#turn-it-on). Scans are not affected. |
| `Food library: starting failed (…)` | The private key cannot be read, or a package from `requirements.txt` is missing |
| `Food library: lookup failed (FailedPrecondition)` | The index is missing, still building, or made for another collection or database |
| `… failed (PermissionDenied)` | The service account lacks the Cloud Datastore User role, or the API is off |
| `… failed (NotFound)` | The database does not exist, or `FOOD_CACHE_DATABASE` is wrong |
| `… failed (RefreshError)` | The key was deleted, or was copied incompletely |
| `Food library: the dish recogniser did not load (…)` | `ConnectError`, `ConnectTimeout` or `HTTPStatusError`: the server cannot reach Hugging Face, or was refused. Another type: the recogniser could not start. It tries again with the first photo after 15 minutes. |
| `Food library: the dish recogniser could not be downloaded or did not match its checksum` | Hugging Face answered, but the download took over 3 minutes or was not the pinned file. The same retry applies. With `FOOD_EMBEDDING_MODEL_FILE` set: that file is missing or is not the pinned one. |
| No log line, and no switch in App Settings | `FOOD_CACHE_ENABLED` is not set, or Maxplus is not configured |

The error types in this table are what Google's library is expected to report. They were not seen on real Google Cloud.

## Turn it off

Set `FOOD_CACHE_ENABLED = false` and save. Scans go back to the AI flow, the old notice returns, and everyone is asked to agree again. This also turns off the Open Food Facts library in the app, unless you set `OFF_LIBRARY_ENABLED = true`. Its nightly import runs on GitHub and has [its own switch](OPEN_FOOD_FACTS.md#turn-it-off). The app does not touch Firestore while both are off.

- Saved dishes stay in Firestore. To remove them, delete the collection or the database in the console.
- If you will not use the library again, stop that import first, then also delete the service account key and remove the `[gcp_service_account]` block.
- Phones that downloaded the recogniser keep about 39 MB until the browser's data for this site is cleared. Do not ask people to clear it just for this: that also deletes their encrypted diary unless they have a backup.

## Costs

**These are estimates**, made from [Google's price page](https://cloud.google.com/firestore/pricing) as read in December 2026 and from the code. No real bill was checked. Prices depend on the location and can change.

Google's free quota, for one database per project, is 50,000 reads and 20,000 writes a day and 1 GiB of storage. Above it, the page listed prices from about $0.03 per 100,000 reads, depending on the location.

| Action | Estimated use |
| --- | --- |
| One library search | 1 read per 100 saved **views** in that language, plus 1 read per view found (at most 10) |
| Checks before saving a new dish | Up to 6 such searches, each finding at most 1 view |
| Saving a dish | Up to 6 writes, one per view |
| Counting a hit | 1 write |
| **Not this dish** | 1 write and 1 read, plus up to 6 reads and 6 writes if the dish is removed from search |
| One saved dish | Up to 6 views of roughly 10 KB each, plus Firestore's own indexes |

A dish has up to 6 views (`FOOD_CACHE_EXTRA_VIEWS` + 1). In a test with 101 dishes it was 4.2 on average, because views that look alike are not saved twice. Dishes saved before the views were added have one, because there is no photo left to turn. A scan of such a dish from another side adds it again, as a dish of its own with all its views. The views need no new index and no other step in Google Cloud.

Two examples, counting searches only:

- 1,000 dishes in one language are at most 6,000 views, or about 70 reads per search. The free quota covers about 700 searches a day.
- At 2,000 searches a day (the default limit), that is about 140,000 reads. The part above the free quota costs about $0.03 to $0.05 a day, at $0.03 to $0.06 per 100,000 reads.

Saving a new dish costs more reads than looking one up, because every view is compared with the saved dishes first. In a library of 1,000 dishes that is up to 6 writes and about 370 reads, so the free quota covers about 130 new dishes a day.

To spend fewer reads, lower `FOOD_CACHE_EXTRA_VIEWS`. It is a number from 0 to 5 and stands for the first views of this list: mirrored, 90°, 180°, 270°, closer. **0** saves only the photo as it was taken. This changes new dishes only.

A library answer saves up to seven Maxplus calls and does not count toward `MAXPLUS_DAILY_SCAN_LIMIT`. The photo fingerprint has no fee: the phone or your own server makes it, with a free model.

## Tune the distances

The distance says how different two photos look to the recogniser: 0 is the same, larger is less alike. **The default match distance of 0.08 is strict. In practice it matches only the same or a nearly identical photo.** With the defaults, expect most scans to use the AI and most library answers to be choices.

This was measured with 2,020 public Food-101 photos: all 101 dishes of that set, 20 photos of each. A test library was filled with 1, 5 or 10 random photos of every dish, and all other photos were looked up in it. The numbers are the average of 20 such libraries for each size.

- **Found**: scans with a library photo within the distance.
- **Right**: of those, how often the nearest photo shows the same dish.
- **In top 3**: of those, how often the right dish is among the up to 3 nearest photos within the distance.

| Distance limit | 1 photo per dish: found / right | 5 per dish: found / right / in top 3 | 10 per dish: found / right / in top 3 |
| --- | --- | --- | --- |
| 0.08 (default `MATCH`) | 0.0% | 0.0% | 0.1% / 100% / 100% |
| 0.10 | 0.1% / 100% | 0.2% / 100% / 100% | 0.4% / 100% / 100% |
| 0.12 | 0.2% / 94% | 0.8% / 98% / 98% | 1.4% / 95% / 95% |
| 0.15 | 0.8% / 92% | 2.9% / 93% / 94% | 4.4% / 93% / 95% |
| 0.18 (default `CHOICE`) | 2.0% / 90% | 6.5% / 93% / 94% | 9.3% / 92% / 95% |
| 0.25 | 8.7% / 82% | 21.5% / 86% / 90% | 28.9% / 87% / 91% |
| 0.30 | 17.1% / 78% | 37.3% / 81% / 87% | 46.7% / 82% / 89% |

Read these numbers with care:

- The photos come from the web and were taken by different people. Photos of one person's regular plate, or of the same shop, should be closer to each other, so the library may answer more often than in this test. That was not measured.
- Most dishes in the set are Western, and pad thai is its only Thai dish. With many similar dishes, such as rice plates and curries, expect more wrong matches.
- The table is for one fingerprint per photo. The views of a dish make a search find a little more, right and wrong. In a separate test with one library of 1 photo per dish, they raised the scans that were offered choices at 0.30 from 13% to 17%, and the share of those whose nearest dish was wrong from 15% to 22%. Up to 0.15 they added no wrong match.
- "The same dish" means the same name. It says nothing about the same recipe, oil or portion. People still have to check the portion.

Change one value at a time, and wait for some scans before the next change:

1. **Raise `FOOD_CACHE_CHOICE_DISTANCE` first. Try 0.30.** The user still picks the dish, so a wrong suggestion costs one tap. With 5 photos of each dish, 37% of the test scans were offered choices at 0.30, and the right dish was among them in 87% of those.
2. **Then try `FOOD_CACHE_MATCH_DISTANCE` at 0.10.** A wrong match here shows wrong nutrition as the answer. 0.10 is the largest tested distance at which every match was the right dish, but it still matched less than 1 scan in 200. At 0.12, 2 to 6 of 100 matches were wrong, and at 0.15 about 7 or 8. Do not go above 0.10 unless your own counts support it.
3. **Leave `FOOD_CACHE_DEDUPE_DISTANCE` at 0.05**, and keep it below `MATCH`. It does not compare names, so a high value stops different dishes from being saved.

Use the counts in Firestore to decide:

- `hitCount` goes up when a dish is shown as a match, when a user picks it from the choices, and when a new AI result is too close to it to be saved again.
- `rejectCount` goes up when a user presses **Not this dish**.
- One open page counts a dish at most once as shown or picked, and once as rejected. Scanning the same photo again changes nothing.
- Many hits and almost no rejections: you can raise the value a little. If `rejectCount` is more than about 1 in 10 of `hitCount` over many dishes, lower `MATCH`. This limit is a suggestion, not a measured value.
- "None of these, analyze with AI" is **not** counted, so a choice distance that is too high does not show up in `rejectCount`.

Changing a distance does not change saved dishes and needs no new index.

## Wrong dishes

When users press **Not this dish**, `rejectCount` goes up. A dish leaves the search when `rejectCount` is at least 3 **and** at least one third of `hitCount`. For example, a dish with 9 hits leaves at the third rejection, and a dish with 21 hits needs 7. One open page can add only one rejection to a dish, so a single user cannot easily push a dish out.

The app then deletes only the `embedding` field, in all views of the dish at once. The documents stay, so you can see what went wrong. It cannot be put back, because the photo was never stored. A later AI scan of the dish can save it as a new document.

You can do the same by hand in the Firestore console, but a dish has several documents. Filter by its `dishId`, then delete the `embedding` field in **each** of them to hide the dish, or delete them all. You can also correct a dish's numbers by hand, again in each document. All of them are **per 100 g**, except `referenceGrams`. The app ignores a document whose values are not valid, for example a negative number or more cooking fat than total fat.

## Changing the model

Every dish is stored with the ID of the model that made its fingerprint. One search never mixes models. If the model in `src/data/foodEmbeddingModel.json` changes, its ID must change too, and then:

- The library starts **empty** and fills up again. Old fingerprints cannot be converted, because photos are never kept.
- Old documents stay but are never found. You can delete them.
- The index still works if the new fingerprint also has 384 numbers. Otherwise create a new index with the new `dimension`.
- Measure the distances again. The values above belong to this model only.
- Phones download the new file, and the content security policy in `tests/privacy.spec.ts` and the test vector in `tests/fixtures/food-sample.json` must be updated.

## Later: native apps (future work, not built)

A native iPhone or Android app could make the fingerprint with the phone's own hardware, through Core ML on the Neural Engine or LiteRT on Android. One rule applies: it must produce the same vectors as the current model, or use a new model ID and its own empty library. A phone vector farther than 0.02 from the server's own vector already blocks saving that dish.
