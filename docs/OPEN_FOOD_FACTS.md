# Open Food Facts product library

When someone searches online, the app shows products from [Open Food Facts](https://world.openfoodfacts.org) (OFF). With this library on, the server also saves those products in our own Firestore, in the collection `off_products_v1`. It is **off** until `OFF_USER_AGENT` is set. The search itself works the same either way.

The app does not read the saved products yet. For now they are only collected.

## How it works

1. The browser searches Open Food Facts itself, as before.
2. It then sends **only the barcodes** of the results to our server (at most 15), over the same bridge as the food scan: action `remember_off_products`, payload `{ "barcodes": ["8850987101014"] }`. Any other field is refused. The app does not wait for this and shows no errors from it.
3. The server answers `accepted` and works on a background thread. It never slows down or blocks a scan, uses no AI budget, and needs no photo consent or access code.
4. A product saved less than 30 days ago is only counted: `seenCount` goes up and `lastSeenAt` changes.
5. Any other product is fetched **by the server** from the Open Food Facts API, checked with the same rules as in the app, and saved. Product data from a browser is never trusted or stored.

The rules are in `backend/off_library.py` and `src/services/thaiFoodService.ts`. Both are tested with `tests/fixtures/off-products.json`, so a change to one side fails the tests until the other follows.

## What is stored

One document per product. Its ID is the barcode.

| Field | Content |
| --- | --- |
| `barcode`, `name`, `brand` | `brand` is missing when unknown |
| `names` | `default`, `th` and `en`, each may be `null` |
| `nutritionBasis` | `amount` 100 and `unit` `g` or `ml` |
| `nutrition` | `calories` (kcal), `protein`, `carbs`, `fat`, `fiber`, `sugar` (g) and `sodium` (mg) per 100 g or ml. Unknown is `null`, never 0. |
| `imageUrl` | Address of the picture at Open Food Facts, or missing |
| `source`, `licence`, `imageLicence` | `open_food_facts`, `ODbL-1.0`, `CC-BY-SA-3.0` |
| `productUrl`, `offLastModified` | The product's page, and `last_modified_t` from Open Food Facts (Unix seconds) |
| `fetchedAt`, `lastSeenAt`, `seenCount` | Our own dates (UTC) and how often a search found it |
| `removedFromOff` | `true` when Open Food Facts no longer has the product. The rest of the document stays. Missing otherwise. |
| `schemaVersion` | 1 |

Only products with a name and the tag `en:thailand` are saved. Nothing about the person, the session or the search text is stored or logged. Pictures are never downloaded, copied or re-hosted.

## Why it is a separate collection

The Open Food Facts database is under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), its contents under the Database Contents License, and its product pictures under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). ODbL is share-alike: a database made from it must be offered under the same licence.

`food_cache_v1` holds our own AI results. If the two were mixed, the share-alike rule could cover our own library as well. So:

- Open Food Facts data goes only into `off_products_v1`, and AI results never do. The server refuses to start this library with the food library's collection name.
- Every document keeps its source, licence, product link and date.

This is our reading of the licence, not legal advice.

## What we have to do

**Show the attribution** on the About screen and under the online search box, with links to <https://world.openfoodfacts.org> and <https://opendatacommons.org/licenses/odbl/1-0/>:

> Contains data from Open Food Facts, available under the Open Database License (ODbL)

**Share the data on request.** If the app is offered publicly, the data in `off_products_v1` must be made available under ODbL to anyone who asks. An export of the collection as JSON is enough, with a note of the licence and the source. This applies to `off_products_v1` only.

**Register the use.** Open Food Facts asks API users to fill in a short form. It is linked at the top of their [API introduction](https://openfoodfacts.github.io/openfoodfacts-server/api/).

## Turn it on

First set up the food library as in [FOOD_CACHE_SETUP.md](FOOD_CACHE_SETUP.md). Then add one line to the Streamlit secrets, **above** `[gcp_service_account]`:

```toml
OFF_USER_AGENT = "NutriAI/1.10 (replace-with-your-contact-email)"
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `OFF_USER_AGENT` | none | How our server introduces itself, as `AppName/Version (contact)`. English letters and symbols only. Open Food Facts sees it with every fetch, so use an address you are willing to share. |
| `OFF_LIBRARY_ENABLED` | on when the food library's settings are valid and on, and `OFF_USER_AGENT` is set | `false` turns only this library off. `true` keeps it on while the food library is off. |
| `OFF_LIBRARY_COLLECTION` | `off_products_v1` | Firestore collection. It cannot be the food library's. |

It uses the same service account and `FOOD_CACHE_DATABASE` as the food library. No index and no change to the Firestore rules is needed: only the server reads and writes, by document ID.

A missing or invalid setting turns the library off. The log then says `Open Food Facts library is off: check …` once, with the name of the setting and never its value. Other trouble is logged once per kind, for example `Open Food Facts library: fetching a product failed (HTTP 429)`.

To check it, search for a product online. Within a minute, `off_products_v1` should have documents named by barcode. Search again: `fetchedAt` stays the same and `seenCount` goes up by 1.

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
| Licences of the database, its contents and its pictures | [API introduction, Before You Start](https://openfoodfacts.github.io/openfoodfacts-server/api/#before-you-start) |

The server code was tested with a fake web and a fake Firestore, once with a local Firestore emulator, and once by reading a real product from the live API. It was not tested on real Google Cloud or on Streamlit Community Cloud.
