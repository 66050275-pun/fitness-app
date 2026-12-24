# Open Food Facts product library

Our own copy of the packaged products sold in Thailand from [Open Food Facts](https://world.openfoodfacts.org) (OFF), in our own Firestore. It has three parts:

| Part | Where it runs | What it does |
| --- | --- | --- |
| **Import** | GitHub Actions, every night | Reads OFF's own data files and keeps `off_products_v1` and the search index up to date |
| **Search** | The Streamlit server | Answers from the index while someone types: "Packaged products in Thailand" on the food search screen |
| **Saved searches** | The Streamlit server | Saves the products an online search found, one by one, as before |

The last two are **off** until `OFF_USER_AGENT` is set in Streamlit, and the import does nothing until its two secrets are set in GitHub. Until the import has run once there is nothing to search, and the food search screen looks as it did before.

On 24 December 2026 the import found 10,650 Thai products. 8,669 of them have calories, and only those can be searched and logged.

## Set it up

1. Set up the food library as in [FOOD_CACHE_SETUP.md](FOOD_CACHE_SETUP.md), and [turn this library on](#turn-it-on) in Streamlit.
2. On GitHub, open the repository's **Settings → Secrets and variables → Actions** and add two **repository secrets**:
   - `GCP_SERVICE_ACCOUNT_JSON`: the whole content of the JSON key file of the service account that the app uses
   - `OFF_USER_AGENT`: the same line as in Streamlit, such as `NutriAI/1.11 (your-contact-email)`

   GitHub hides both in the logs. Anyone who may push to the repository could still write a workflow that uses them.
3. Open **Actions → Open Food Facts sync → Run workflow**, choose **full** and start it. Reading the export took 12 minutes in a test at 21 MB a second. It must finish within 50.
4. The log ends with a line such as `Done: read 4928422, kept 10650, written 10650, unchanged 0, removed 0, failed 0`. In Firestore, `off_search_index_v1/meta` then shows `rows` and `builtAt`.
5. Restart the app, or wait: a server without an index looks for one every 15 minutes. Type `มาม่า` in the food search.

After that it runs by itself. GitHub turns scheduled workflows off after 60 days without a commit in a public repository and sends an email about it. One click on the workflow's page turns it on again.

## The import

`scripts/off_import.py`, run by `.github/workflows/off-sync.yml`:

| Run | When | What it reads |
| --- | --- | --- |
| **delta** | 03:30 in Bangkok, Monday to Saturday | The [daily files](https://static.openfoodfacts.org/data/delta/index.txt) since the last run, about 20 MB a day |
| **full** | 03:30 in Bangkok on Sunday, or by hand | The [full export](https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz), 14.3 GB on 24 December 2026 |

- Both are read as they arrive and never stored. Every record goes through `parse_product` and `build_document` in `backend/off_library.py`, the same rules as for a single product.
- The files hold OFF's own database records, which differ from what its API answers. Newer records have `nutrition` in place of `nutriments`, and no record has picture addresses. `as_from_api` in the script turns them into the API's form first.
- A product is written only when its `offLastModified` is newer than the saved one. What a search wrote (`fetchedAt`, `lastSeenAt`, `seenCount`) stays.
- A product that is no longer in the full export, or no longer has a name or the tag `en:thailand`, gets `removedFromOff: true`. Nothing is deleted. It comes back when OFF has it again. Daily files do not report deleted products, so only a full run finds them.
- `off_sync_v1/state` remembers the last daily file. When that file is no longer among OFF's 14 days, a delta run becomes a full one.
- Making the export takes OFF some hours. Products that changed in the last 12 hours before it was ready may be missing from it, so they are not marked as gone. `settledUntil` in the same document is the start of those 12 hours. A daily run skips older changes, because a deleted product would come back with them.

**Safety.** The run stops with an error, before it writes anything, when a file is damaged or not complete, when most products have no nutrition (OFF changed its format), or when an export has less than 70% of the products we have. It also stops before the index when a write fails, after 50 minutes, or when a download is over 15 GB. The app then goes on with the old index.

**When a run fails**, GitHub sends an email. A daily run repairs itself the next night. A failed Sunday run is not repeated before the next Sunday, so start it by hand with mode **full**. Until then only deleted products are missing their mark.

**The full export is close to that 15 GB limit.** When it has grown past it, full runs stop and say so. Daily runs go on. To raise the limit, add the **repository variable** `OFF_MAX_DOWNLOAD_GB`, for example `20`. The log warns from 90% on.

| Repository variable | Default | Meaning |
| --- | --- | --- |
| `OFF_MAX_DOWNLOAD_GB` | `15` | Most that one run may download |
| `FOOD_CACHE_DATABASE` | `(default)` | The same as in Streamlit |
| `OFF_LIBRARY_COLLECTION` | `off_products_v1` | The same as in Streamlit |

**Why not the Parquet copy on Hugging Face?** It is half the size, but it does not say whether newer products are measured per 100 g or per 100 ml. In a test with one day of changes, guessing it from the other fields was wrong for 37 of 201 products per 100 ml. **Why not Firestore's BulkWriter?** When a whole request is refused, for example over the daily quota, it loses the error and waits for ever. Plain batches report it.

### What it costs in Firestore

| Run | Reads | Writes |
| --- | --- | --- |
| First full run | few | **One per Thai product**: about 10,700, plus 4 for the index |
| Later runs, full or delta | One per saved product: about 10,700 | Only what changed: in a test with two daily files 1 product, plus 4 for the index |
| A server that starts | 1 for `meta` and 1 per part, 3 in all | 0 |

This fits the free quota of 50,000 reads and 20,000 writes a day. If the food library uses much of it on the day of the first run, the run stops with an error. The next one, that night or by hand, writes only what is missing.

## One piece, one serving or 100 g

People eat most packaged food from a shop in one go. So a product is shown and logged as **1 piece** when its package has at most 650 g or ml, 700 kcal and 3,000 mg of sodium, and at most 5 servings. Oil, sugar and big bags are over the calories, fish sauce and seasoning over the sodium, and a jar of coffee over the servings. Those start with 1 serving, or with 100 g or ml when no serving is known. The other amounts stay one tap away in the portion sheet.

The rule is `offPortions` in `src/services/thaiFoodService.ts`. Of the 8,669 Thai products with calories on 24 December 2026, 4,899 became one piece, 3,470 one serving and 300 stayed at 100 g. 182 of those have no size that can be used: none at all, only one in the other unit, or one gram. When the serving is more than one and a half times the package, one of the two is wrong, and the serving comes first.

## Product pictures

When a product is logged, the phone loads its picture once from Open Food Facts (400 px, about 40 KB) and keeps it in the encrypted meal photos on that phone. It then shows in the diary, on Home, in the meal's details, in Recent and in My Foods, also without a connection. If it does not arrive, the app tries again at the next start and the next time the product is logged. For a product that was logged without its picture before, the app asks our server's copy for the address, by barcode. Our server never loads, stores or passes on a picture.

## The search index

Reading 10,000 documents for a search would be slow and expensive. So the import packs the products into a few documents in `off_search_index_v1`:

- `part-000-<version>`, `part-001-<version>` and so on, each under 900 KB. The field `rows` is a JSON list. One product is one list: `[barcode, name, nameTh, nameEn, brand, unit, kcal, protein, carbs, fat, fiber, sugar, sodium, imagePath, packageSize, servingSize]`. A name that only repeats `name` is `null`.
- `meta` with `version`, `builtAt`, `rows`, `parts`, `licence`, `source` and `attribution`.

New parts are written first, then `meta`, and then the old parts are deleted. The version is in the names, so a reader never sees half an index. It comes from the content, so an index without changes is not written again.

`backend/off_search.py` reads it once per server process, keeps it in memory, and compares `meta.version` every 6 hours. A search takes a few milliseconds and no Firestore read. Order: the exact barcode, names that start with the text, whole words, beginnings of words, any other place, and last names that match only without their spaces, such as `โค้กซีโร่` for "โค้ก ซีโร่". At most 15 products.

The browser asks over the same bridge as the food scan: action `search_products`, payload `{ "query": "มาม่า" }`, 2 to 120 characters and no other field, once a second per session. It needs no photo consent or access code. The text is not stored or logged.

## Saved searches

1. The browser searches Open Food Facts itself, as before.
2. It then sends **only the barcodes** of the results to our server (at most 15), over the same bridge as the food scan: action `remember_off_products`, payload `{ "barcodes": ["8850987101014"] }`. Any other field is refused. The app does not wait for this and shows no errors from it.
3. The server answers `accepted` and works on a background thread. It never slows down or blocks a scan, uses no AI budget, and needs no photo consent or access code.
4. A product saved less than 30 days ago is only counted: `seenCount` goes up and `lastSeenAt` changes.
5. Any other product is fetched **by the server** from the Open Food Facts API, checked with the same rules as in the app, and saved. Product data from a browser is never trusted or stored.

This stays useful next to the import: it saves a product that OFF got only today, and the next import puts it into the index.

The rules are in `backend/off_library.py` and `src/services/thaiFoodService.ts`. Both are tested with `tests/fixtures/off-products.json`, so a change to one side fails the tests until the other follows.

## What is stored

One document per product. Its ID is the barcode.

| Field | Content |
| --- | --- |
| `barcode`, `name`, `brand` | `brand` is missing when unknown |
| `names` | `default`, `th` and `en`, each may be `null` |
| `nutritionBasis` | `amount` 100 and `unit` `g` or `ml` |
| `packageSize`, `servingSize` | What one package and one serving hold, in the unit of `nutritionBasis`, or `null`. For "4 x 90 g" it is 90. |
| `nutrition` | `calories` (kcal), `protein`, `carbs`, `fat`, `fiber`, `sugar` (g) and `sodium` (mg) per 100 g or ml. Unknown is `null`, never 0. |
| `imageUrl` | Address of the picture at Open Food Facts, or missing |
| `source`, `licence`, `imageLicence` | `open_food_facts`, `ODbL-1.0`, `CC-BY-SA-3.0` |
| `productUrl`, `offLastModified` | The product's page, and `last_modified_t` from Open Food Facts (Unix seconds) |
| `fetchedAt`, `lastSeenAt`, `seenCount` | Our own dates (UTC) and how often a search found it. The last two are missing until a search did. |
| `removedFromOff` | `true` when Open Food Facts no longer has the product. The rest of the document stays. Missing otherwise. |
| `importedAt`, `importSource` | When the import last wrote it, and from which file: `full …` or `delta …`. Missing when only a search did. |
| `schemaVersion` | 2. When this number goes up, the next nightly run reads the full export and writes every product again. |

Only products with a name and the tag `en:thailand` are saved. Nothing about the person, the session or the search text is stored or logged. The server never downloads, copies or re-hosts a picture.

## Why it is a separate collection

The Open Food Facts database is under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), its contents under the Database Contents License, and its product pictures under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). ODbL is share-alike: a database made from it must be offered under the same licence.

`food_cache_v1` holds our own AI results. If the two were mixed, the share-alike rule could cover our own library as well. So:

- Open Food Facts data goes only into `off_products_v1`, and AI results never do. The server refuses to start this library with the food library's collection name.
- Every document keeps its source, licence, product link and date.

This is our reading of the licence, not legal advice.

## What we have to do

**Show the attribution** wherever the data is used, with links to <https://world.openfoodfacts.org> and <https://opendatacommons.org/licenses/odbl/1-0/>:

> Contains data from Open Food Facts, available under the Open Database License (ODbL)

So that it does not fill the screen, it has two levels:

- **In sight:** one short line under "Packaged products in Thailand": "Data and photos: Open Food Facts · ODbL · CC BY-SA", each a link. The online search box has the full sentences. Do not remove this line. OFF asks for a clear credit on search screens, and a credit that has to be looked for is not one.
- **Behind the i:** every product card, the portion sheet, a shared dish and the details of a logged meal have a small **i**. It opens the full sentences, the credit for the picture, and a link to the product's page.

Profile has all three licences and the date of our copy under **Data sources**.

**Offer the data.** Who uses a database made from ODbL data in public must offer that database under the ODbL as well. We give it **to people who ask**:

- Profile says so. Set `OFF_DATA_CONTACT` in the Streamlit secrets to an email address or an `https://` page, and it becomes the link there. Without it the app says "Ask the app owner" with no way to do that, so **set it before the app is offered to the public**.
- When somebody asks, make the two files on your own computer and send both:

  1. Install Python 3 from [python.org](https://www.python.org/downloads/).
  2. On the repository's page on GitHub, choose **Code → Download ZIP** and unpack it.
  3. Put the service account's JSON key file **next to** the unpacked folder, not into it, and name it `service-account.json`. If you do not have it any more, make a new key as in step 4 of [FOOD_CACHE_SETUP.md](FOOD_CACHE_SETUP.md).
  4. Open a terminal in the unpacked folder and run, on Windows:

     ```
     python -m venv .venv
     .venv\Scripts\pip install -r scripts/requirements-off-import.txt
     .venv\Scripts\python scripts/off_export.py --key ../service-account.json --out ../off-data
     ```

     On a Mac or Linux:

     ```bash
     python3 -m venv .venv
     .venv/bin/pip install -r scripts/requirements-off-import.txt
     .venv/bin/python scripts/off_export.py --key ../service-account.json --out ../off-data
     ```

  5. The folder `off-data` next to the unpacked one now has `off-thailand.jsonl.gz` and `README.txt`.

  ODbL allows giving the data for free or for a reasonable cost. The files leave out our own notes, such as how often and when our users found a product, because those are not OFF's data.

**Nothing is published from this repository.** It is public, so every release, workflow artifact, cache or committed file would be open to everyone. The workflow therefore may only read the repository and has no such step, its log has counts only, and `off_export.py` refuses a folder or key file inside the repository. `tests/test_off_import.py` fails when that changes.

This covers `off_products_v1` and `off_search_index_v1` only.

**Register the use.** Open Food Facts asks API users to fill in a short form. It is linked at the top of their [API introduction](https://openfoodfacts.github.io/openfoodfacts-server/api/).

## Turn it on

First set up the food library as in [FOOD_CACHE_SETUP.md](FOOD_CACHE_SETUP.md). Then add these lines to the Streamlit secrets, **above** `[gcp_service_account]`:

```toml
OFF_USER_AGENT = "NutriAI/1.11 (replace-with-your-contact-email)"
OFF_DATA_CONTACT = "replace-with-your-public-email"
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `OFF_USER_AGENT` | none | How our server introduces itself, as `AppName/Version (contact)`. English letters and symbols only. Open Food Facts sees it with every fetch, so use an address you are willing to share. |
| `OFF_DATA_CONTACT` | none | Where people can ask for the data, **shown to everybody** in Profile: one email address or one `https://` address. Anything else is ignored. |
| `OFF_LIBRARY_ENABLED` | on when the food library's settings are valid and on, and `OFF_USER_AGENT` is set | `false` turns only this library off, but [not the nightly import](#turn-it-off). `true` keeps it on while the food library is off. |
| `OFF_LIBRARY_COLLECTION` | `off_products_v1` | Firestore collection. It cannot be the food library's, `off_search_index_v1` or `off_sync_v1`. |

It uses the same service account and `FOOD_CACHE_DATABASE` as the food library. No index and no change to the Firestore rules is needed: only the server reads and writes, by document ID.

A missing or invalid setting turns the library off. The log then says `Open Food Facts library is off: check …` once, with the name of the setting and never its value. Other trouble is logged once per kind, for example `Open Food Facts library: fetching a product failed (HTTP 429)`.

To check it, search for a product with **Search online**. Within a minute, `off_products_v1` should have documents named by barcode. Search again: `fetchedAt` stays the same and `seenCount` goes up by 1.

### Turn it off

- `OFF_LIBRARY_ENABLED = false` in the Streamlit secrets turns off the search in our copy and the saving of searched products. The food search looks as it did before.
- **The nightly import is on GitHub and goes on.** Stop it under **Actions → Open Food Facts sync → ··· → Disable workflow**. Do this, or delete the two secrets there, before you delete the service account's key. Otherwise every night ends with an error.
- The three collections stay in Firestore. Delete `off_products_v1`, `off_search_index_v1` and `off_sync_v1` in the console if you do not want them any more.

## Limits

| Limit | Value |
| --- | --- |
| Open Food Facts' own limit for product reads | **15 a minute per IP address** |
| Our fetches, all users together | 12 a minute and 3,000 per Bangkok day |
| Requests from one open page | 1 every 5 seconds, at most 15 barcodes |
| Requests worked on at once | 2 |

- What is over a limit is skipped without an error and saved by a later search. The first search with 15 new products saves 12 of them.
- After HTTP 429 or 503 the server stops fetching for a minute.
- A barcode that is unknown, not Thai or not usable is left alone for a day. After a network error it is left alone for 5 minutes.
- The counts are kept in memory. A restart resets them.
- Open Food Facts asks anyone who needs more than a few hundred products to use its [data export](https://world.openfoodfacts.org/data) instead of the API. If the log shows HTTP 429 or 403, lower `FETCHES_PER_MINUTE` and `FETCHES_PER_DAY` in `backend/off_library.py`, or use the export.

Each search costs 1 Firestore read and at most 1 write per product, so up to 15 of each. They count toward the same free quota as the food library (50,000 reads and 20,000 writes a day). There is no daily limit for counting products that are already saved.

## What was checked

Read or tried on 24 December 2026:

| Fact | Source |
| --- | --- |
| 15 product reads and 10 searches a minute per IP address. Going over can get the address banned. HTTP 503 means that a limit for all users together was reached. | [API introduction, Rate limits](https://openfoodfacts.github.io/openfoodfacts-server/api/#rate-limits) |
| User-Agent as `AppName/Version (ContactEmail)` | [API introduction, Authentication](https://openfoodfacts.github.io/openfoodfacts-server/api/#authentication) |
| An unknown product is HTTP 404 since API version 1. It was 200 before. | [API change log](https://github.com/openfoodfacts/openfoodfacts-server/blob/main/docs/api/ref-api-and-product-schema-change-log.md) |
| API v2 answers an unknown barcode with 404 and `"status": 0, "status_verbose": "product not found"`, and an invalid one with 200 and `"status": 0` | A few requests to the live API |
| Addresses and formats of the data files, and that daily files do not report deleted products | [Data exports](https://world.openfoodfacts.org/data) |
| Newer records have `nutrition`, older ones `nutriments`, and the API answers with the older form for both. The g or ml of its answer, its picture address, and that a prepared food's values are left out | About 40 products of the files compared with the live API. Of the last 19, picked at random, 18 gave the same product and one a different order of brand names. |
| Licences of the database, its contents and its pictures | [API introduction, Before You Start](https://openfoodfacts.github.io/openfoodfacts-server/api/#before-you-start) |

The server code and the import were tested with a fake web and a fake Firestore, and with a local Firestore emulator. The import ran there with all Thai products of the real full export and two real daily files. **Not tested:** real Google Cloud, Streamlit Community Cloud, and the workflow on GitHub itself, because it needs the owner's secrets.
