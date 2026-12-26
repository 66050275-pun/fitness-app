# NutriAI mobile preview on Streamlit Community Cloud

This repository is a Vite and TypeScript web app with a Capacitor Android project. The Streamlit entry point wraps the built web app so it can be previewed in a phone browser; it does not turn the project into a native Streamlit app or an Android APK.

## Deploy

1. Push this repository to GitHub.
2. In Streamlit Community Cloud, create an app from `66050275-pun/fitness-app`, branch `main`, with `streamlit_app.py` as the main file.
3. Wait for the first build to finish, then open the generated `*.streamlit.app` URL on a phone.

Streamlit installs Node.js and npm from `packages.txt`. The entry point fingerprints the frontend sources, including the translation files. It runs `npm ci` when the dependency files change and `npm run build` when the frontend changes; reruns with the same source reuse the built files. The initial start can take longer while dependencies install.

The preview uses the same browser-based app and its six-digit PIN protected encrypted browser vault. Capacitor native features are not available in the Streamlit page. Food scanning supports the phone's photo/camera picker, local image preparation and a nutrition review flow connected to Hidden Fat Scanner. Streamlit's session-scoped backend calls Maxplus after explicit photo consent, using an owner key from Secrets. Set `MAXPLUS_API_KEY` and an image-capable `MAXPLUS_MODEL` in **fitness-app's** Streamlit Secrets to enable it; manual entry remains available before configuration or on errors. See [the Maxplus setup and food analysis contract](docs/FOOD_SCAN_BACKEND.md). An optional shared food library can answer known dishes without a Maxplus call; it is off until you complete [its setup](docs/FOOD_CACHE_SETUP.md).

Food scanning accepts up to **five photos** in a queue. Uncertain identification offers up to **three food choices** before estimating detailed nutrients for the selected portion. Analyze returns to Home with a floating progress/activity pill; app navigation preserves work while the app stays open and unlocked. Review/save each photo separately and skip duplicate dishes. Clear, page close and vault lock discard unfinished scans/photos; confirmed nutrition stays in the encrypted diary and existing Insights.

## Run locally

```bash
npm ci
npm run build
python -m pip install -r requirements.txt
streamlit run streamlit_app.py
```

To run the regular Vite development server instead, use `npm run dev`.

## Personal data in the public test build

Before entering profile or health details, create a local six-digit PIN. The frontend encrypts the profile, health logs, settings, feedback draft and profile photo with AES-256-GCM before saving them in IndexedDB. Neither the PIN nor the encryption key is saved or sent to an app server. Existing NutriAI plaintext browser data is migrated before its old copies are removed. Confirmed AI food scans send the food photo through NutriAI's server to Maxplus; saved nutrition results use the same encrypted browser vault.

Use the persistent **Lock** button on shared devices. The app also locks after five minutes without interaction and hides the screen while the page is backgrounded. Unsaved forms and active workout sessions are discarded when locked. Watch the save indicator: storage errors are shown, and the app will not claim it saved or completed a lock while changes are unsaved. Export an encrypted backup if saving fails.

There is **no password recovery or automatic device sync**. Export an encrypted backup from **Profile → Data & Privacy** before clearing browser storage, changing browsers, changing the deployment URL or moving phones. Restore on the first unlock screen of a browser without an existing vault, using the original passphrase. Do not use private browsing for records you want to keep.

A public repository contains code; it does not contain each visitor's browser data. Encryption protects stored data while locked, but cannot protect unlocked data from someone using the device, a malicious extension, a compromised device or a malicious future application update. Streamlit and network providers still process ordinary page requests and network metadata. The iframe's network restrictions do not control Streamlit's surrounding page.

See [the component and data-flow audit](docs/PRIVACY_AUDIT.md) for scope, storage, limitations and checks.

## Privacy checks

```bash
npm test
npm run test:privacy
```

The browser checks require Python with `requirements.txt` installed and Playwright Chromium (`npx playwright install chromium`). An existing Chromium executable can be selected with `FITNESS_CHROMIUM_PATH`. The browser script builds the app and creates an ignored fixture from the actual Streamlit iframe. All checks use synthetic data.

## Exercise illustrations

The exercise catalog includes **254 illustrated entries**: all 253 repetition-based movements in `@bryllim/workout-guide@1.0.0` plus the existing Dumbbell Incline Fly variation. The library's timed, distance-based and stretching entries are excluded from this reps-based picker. Search in English/Thai, filter by muscle or equipment, browse 12 results per page and expand an exercise to see two poses. Existing routine names, aliases and default programs are preserved; adding exercises keeps your catalog/filter position and marks movements already in the routine.

Artwork is unchanged **CC BY-SA 4.0** by Bryl Lim, with Everkinetic credit where applicable. Per-frame credits and exact source URLs are retained in [the attribution manifest](docs/exercise-art/ATTRIBUTION.json), with the original artwork license/notice alongside it. The code license is separate. Dumbbell Incline Fly retains its explicit incline-bench variation note for the dumbbell-fly illustration. Source asset generation is reproducible with `python scripts/generate_exercise_art.py` after `npm ci`.

PNG files load as needed from the app's local assets, using the existing component route on Streamlit. They are not embedded as one large JavaScript image payload and do not contact an external image CDN. The app/vault stays in its original iframe/origin. All catalog movements feed the same anatomical map, workout log and history; bodyweight, assisted and band movements are excluded from automatic weight increases/strength estimates that require known external load.

### Workout muscle overview

The setup screen shows an original, bundled front/back SVG schematic with 19 muscle groups. Red regions combine major movers and common assisting muscles from the current draft exercises, including catalog additions; removing an exercise recalculates the union. Expand the exercise list to see the mapping per movement. Unknown names are explicitly excluded rather than guessed. This educational schematic is not an intensity map, an exhaustive stabilizer list, or an individualized biomechanical assessment. Mapping lives in `src/data/exerciseMuscles.ts`; the original SVG lives in `src/components/Fitness/WorkoutMuscleMap.ts`. It needs no external service, image request, or personal information.

### Navigation and visual theme

NutriAI uses short directional fade/slide transitions for screen changes, profile subpages, onboarding steps and workout setup/session views. Back navigation restores the previous scroll position; ordinary data edits and workout timer ticks do not restart the page transition. Bottom navigation and overlays mount separately, and expanded exercise details remain open during edits. The transition controller clears its private view strings, route history and animations when the vault locks; it does not keep screenshots or previous page DOM.

The lock screen, encryption status bar, recovery shield, exercise illustrations and muscle map share the app's green palette, typography, card shapes and light/dark theme. Locked startup follows the device theme, and locking an active session retains its current theme. The app's Reduce Motion setting and the device's accessibility preference both disable animation. Mobile zoom remains available, focus is visible, and navigation moves keyboard focus to the incoming page heading. The status bar and bottom navigation account for safe areas on mobile displays.

## English and Thai

Select English or Thai at the passphrase screen or **Profile → App Settings → Language**. All app interface text, calendars, exercise and muscle labels, built-in food examples, validation messages and local demo coach replies follow that selection. User-entered names, notes, custom food descriptions and chat messages are preserved. Brand names, source credits and scientific abbreviations keep their original spelling. Translations are bundled locally and make no translation-service requests.

The harmless `nutriai_ui_language` preference contains only `en` or `th` in localStorage so the lock screen can use the same language after a reload. The saved app preference also remains in the encrypted vault. No profile or health data is added to plaintext storage. Display dates use the chosen locale with the Gregorian calendar; internal date keys, exercise identifiers and measurement values are unchanged.

### Detailed nutrients and Insights

Food scans request all **40 supported detailed nutrients**, with nullable amounts, canonical units, confidence and estimation notes. Confirmed profiles and reviewed calories feed the existing Diary and Insights; Mini Cut / Lean Bulk summaries use the same six tools and saved cycle goals. See [the complete nutrient inventory and data flow](docs/MICRONUTRIENTS_INSIGHTS.md).

## Everyday logging and trustworthy summaries

The default Home keeps the glass plate but makes daily meal and water logging easier to reach. Quick Add separates food scan, food search, and quick log from the other tools. Fitness is a main navigation destination; the local demo Coach remains available on Home. The classic look is still available in App Settings.

You can edit an existing diary entry without logging it again. Changes preserve its ID, photo and check-in, and keep original AI scan estimates separate from corrections. Portion changes scale the recorded nutrition rather than fetching a fresh scan or a changed recipe. An unknown nutrient remains unknown. Existing shared-meal or meal-prep sources are not rewritten by editing the diary copy.

Insights averages use only dates where every logged meal has the particular nutrient value. Coverage is shown separately for each nutrient; unlogged meals and dates are not evidence of zero intake. Known fiber and sodium from saved portions are included once in nutrient summaries. Workout holds such as the preset plank use a duration timer and store measured seconds separately from repetitions; old records keep their original units.

When your local history grows, Home displays a non-interrupting backup card. The last export date is recorded in the local encrypted vault when an archive is created and the browser starts its download. This is not cloud sync or proof that a copy has been retained. Keep your encrypted archive somewhere safe.

## Releases and What's New

`src/data/changelog.ts` is the one list of releases, newest first. Its top entry is the version shown in Profile, in What's New and in feedback text.

Every change a user can see adds one or two short lines to that file in the same commit:

- If the newest entry is dated today, add the lines to it.
- Otherwise add a new minor version dated today, such as 1.8.0 with build 180. A day with only bug fixes adds a patch version instead, such as 1.7.1 with build 171.
- The build number is 100 + minor × 10 + patch.
- Set the same version in `package.json` and `package-lock.json` with `npm version <version> --no-git-tag-version`.
- Write what the user can now do, not code names or backlog ids, and add each title and line to `src/i18n/messages.json` in English and Thai.

`npm test` checks the order, the numbers, the dates, the translations and that the package files agree.
