# NutriAI — Core & Future Plugin Architecture Flow Diagrams

Updated for **NutriAI v1.11.0** (checked against the code at commit b85e4f2 on 2026-12-25; the scan flows in Sections 3B and 3C were updated for v1.12.0) • Shared architecture reference for contributors and AI coding agents. Every subsystem is separated into **Core** (offline-first local app and encrypted vault) and **Plugins** (native mobile integrations, AI/vision/NLP backends, external knowledge bases, and cloud/extension hooks).

Related documents: [USER_FLOWS.md](USER_FLOWS.md), [PRODUCT_IDEAS.md](PRODUCT_IDEAS.md), [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md), [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md), [OPEN_FOOD_FACTS.md](OPEN_FOOD_FACTS.md), [PAYMENT_AND_CREDIT_PLAN.md](PAYMENT_AND_CREDIT_PLAN.md) (planned), and [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md).

## Overview & Diagram Legend

- **Solid arrows (`-->`) — Core**: Offline-first application logic running inside the device, including the `AES-256-GCM` encrypted IndexedDB vault, deterministic local calculators, built-in food/exercise catalogs, and unified user review/confirmation gates.
- **Dashed arrows (`-.->`) — Plugin / Extension**: Optional or future capabilities plugged in through adapters, native Capacitor bridges, or server RPCs (mobile hardware sensors, AI/OCR/NLP services, external catalogs, reviewed knowledge bases, and cloud backup sync).
- **Rounded boxes (`(["..."])`)**: Entry or exit points.
- **Rectangles (`["..."]`)**: Screens, services, or processing steps.
- **Diamonds (`{"..."}`)**: Decisions or validation checks.
- **`(planned)` in a label, or Section 0.2**: No code exists yet. Other dashed boxes are plugins that already work; Section 6 has the status of each one.
- **`gap G1`, `G2`, `G3` or `G5` in a label**: The diagram shows what the app does today, but that behaviour is a known gap and not the intended design. See Section 8.

> [!IMPORTANT]
> **Non-Negotiable Core–Plugin Boundary Rules (for all contributors and AI agents)**
> 1. **Vault isolation**: Plugins never receive the 6-digit PIN, legacy passphrase, or in-memory `AES-256-GCM` key, and never read or write IndexedDB directly.
> 2. **No client secrets**: Provider API keys and service-account credentials stay server-side only. Client code registers trusted transports only (for example, via `registerFoodAnalysisBackend` in `src/services/foodAnalysisBackend.ts`).
> 3. **Mandatory user confirmation**: Plugin outputs never auto-commit meals to the Diary or silently overwrite saved nutrition targets. Every logging plugin must pass schema/bounds validation and Core's explicit **Review & Confirm** gate. Decision-only flows such as `F02` Menu Scan stop at dish selection without logging.
> 4. **Graceful offline fallback**: When a plugin is unconfigured, offline, denied permission, or fails, Core stays fully usable via local search, Quick Log, Custom Food, local workout routines, and local calculators.
> 5. **Lock & lifecycle cleanup**: Locking the vault (manual lock, 5-minute idle timeout, or background timeout) cancels in-flight plugin requests, releases ephemeral photo/form buffers, and clears registered callbacks via `resetSpecialProgramToolCallbacks()`.

> **Note on pluggable contracts ("standard sockets")**: In the codebase, interfaces and adapters define the standard data shape between Core and each plugin (what goes in, what comes back, and what must stay inside Core). That keeps Core decoupled so a backend provider, native plugin, or AI model can be swapped without rewriting Core screens or storage logic.

---

## 0. Master Architecture: Core Kernel vs. 4 Plugin Groups

### 0.1 Core & Plugins Working Today (v1.11.0)

```mermaid
flowchart TB
  subgraph core_kernel["Core System (Offline-First & Encrypted Vault)"]
    shell["App Shell & Router (src/main.ts)"]
    review["Unified Review & Confirmation Gate"]
    store["Application Store (src/store/appState.ts)"]
    calc["Local Engines (TDEE, Macros, 40 Nutrients, Progressive Overload, Phasic Recomp, Meal Check-in, Fill My Day)"]
    vault["Encrypted Vault AES-256-GCM + IndexedDB (src/services/privateStorage.ts)"]
    photos["Encrypted Meal Photos in their own IndexedDB (src/services/mealPhotoStore.ts)"]

    shell --> store
    review --> store
    store --> calc
    store --> vault
    store --> photos
    vault -->|"Holds the photo key"| photos
  end

  subgraph plugin_ai["Group B: AI & Vision Backend Plugins"]
    veclib["Shared Vector Food Library (DINOv2 ONNX + Firestore Vector Search)"]
    vision["AI Food Vision & 40-Nutrient Pipeline (FoodAnalysisBackend)"]
  end

  subgraph plugin_data["Group C: External Catalog Plugins"]
    offcopy["Thai Product Search in our own copy, renewed every night (backend/off_search.py, Section 3C)"]
    off["Open Food Facts Online Name Search"]
    offlib["Product Library (backend/off_library.py, Firestore off_products_v1)"]
  end

  subgraph plugin_ext["Group D: Feature Extension Plugins"]
    special_hooks["Special Program Custom Tool Hooks (SpecialProgramToolCallbacks)"]
  end

  special_hooks -.->|"Tool Callback Overrides"| shell
  shell -.->|"Vector / Photo RPC"| veclib
  veclib -.->|"Library Miss"| vision
  vision -.->|"Save trusted AI result"| veclib
  veclib -.->|"Match"| review
  vision -.->|"Validated Meal & 40 Nutrients"| review
  shell -.->|"Search text while typing"| offcopy
  shell -.->|"Search online button"| off
  offcopy -.->|"Products found"| review
  off -.->|"Product Nutrition"| review
  off -.->|"Found barcodes only (max 15)"| offlib
```

### 0.2 Planned Plugins (no code yet)

```mermaid
flowchart LR
  subgraph core_kernel["Core System"]
    shell["App Shell & Router (src/main.ts)"]
    vault["Encrypted Vault (src/services/privateStorage.ts)"]
  end

  subgraph plugin_native["Group A: Capacitor Native Plugins (Android APK)"]
    hc["Google Health Connect Plugin"]
    cam_bc["Native Camera & Hardware Barcode Decoder Plugin"]
    stt["Native Microphone & Speech-to-Text Plugin (F03)"]
    bio_notif["Biometric Keystore Unlock & Local Notifications Plugin"]
  end

  subgraph plugin_ai["Group B: AI & NLP Backend Plugins"]
    menu_ocr["Restaurant Menu OCR & Goal Recommender (F02)"]
    thai_nlp["Thai NLP Food Parser (F03)"]
    live_coach["Context-Aware Live AI Coach Backend"]
  end

  subgraph plugin_data["Group C: Knowledge Plugins"]
    sup_kb["Reviewed Supplement & Interaction Knowledge Base (F06)"]
  end

  subgraph plugin_ext["Group D: Cloud & Feature Extension Plugins"]
    billing["Billing API on Cloud Run: Pro Subscription & Credit Wallet"]
    e2ee_sync["Zero-Knowledge Encrypted Cloud Backup Sync"]
  end

  subgraph working["Already Working (Section 0.1)"]
    off["Open Food Facts"]
    vision["AI Food Vision Pipeline"]
    review["Unified Review & Confirmation Gate"]
  end

  shell -.->|"Native Sync Bridge"| hc
  shell -.->|"Barcode Scan"| cam_bc
  shell -.->|"Push-to-Talk Audio"| stt
  shell -.->|"Menu Image / Text"| menu_ocr
  shell -.->|"Scoped Context Summary"| live_coach
  shell -.->|"Read Article / Check Rules"| sup_kb
  shell -.->|"Buy Pro or Credits"| billing
  vault -.->|"Ciphertext Only"| e2ee_sync
  vault -.->|"Hardware Keystore / Local Reminders"| bio_notif

  stt -.->|"Transcript"| thai_nlp
  thai_nlp -.->|"Structured Items"| review
  cam_bc -.->|"Lookup Barcode"| off
  off -.->|"Product Nutrition"| review
  live_coach -.->|"Reference Topic Link"| sup_kb
  billing -.->|"Hold credits before an AI call, settle after"| vision
```

Billing is specified in [PAYMENT_AND_CREDIT_PLAN.md](PAYMENT_AND_CREDIT_PLAN.md). The owner has decided the main points: a separate Billing API on Google Cloud Run with its own Firestore database, Stripe for web payments, and a 3-second countdown with a free Cancel before a photo goes to the AI. Phase 1 is built: the service, the scan server's part, the account screen, the countdown and cancel. It is switched off until the owner sets `BILLING_MODE`. Nothing about payments has code yet. What is built when: Section 6 of the plan.

### 0.3 Where Everything Runs

"Core" and "Plugin" say what depends on what. "Frontend" and "Backend" say where the code runs. One plugin often has both: the food scan makes the fingerprint on the phone and looks it up on the server.

| Place | What runs there | Code | Keeps |
| --- | --- | --- | --- |
| **Phone or browser** (frontend) | All of Core, and the phone side of the plugins | `src/` | Encrypted vault and meal photos (IndexedDB), dish recogniser model (Cache Storage) |
| **Streamlit server** (backend) | Serves the app page; food scan, food library and product search | `streamlit_app.py`, `backend/`, `streamlit_component/` | Secrets in Streamlit's settings; daily limits, open jobs and the product index in memory only, so a restart clears them |
| **Google Cloud Firestore** (database) | Nothing runs; the backend and the import read and write it | Rules and index setup in `docs/FOOD_CACHE_SETUP.md` | `food_cache_v1`, `off_products_v1`, `off_search_index_v1`, `off_sync_v1`. Never profile, diary, photos or who asked |
| **GitHub Actions** (backend) | The nightly product import | `.github/workflows/off-sync.yml`, `scripts/off_import.py` | Two repository secrets; no data |
| **Outside services** | Maxplus (AI), Open Food Facts (products and pictures), Hugging Face (one download of the recogniser model) | Not ours | Their own policies apply |
| **Android app** | A Capacitor shell exists; it has no native plugins and no way to reach the backend yet | `android/`, `capacitor.config.ts` | Planned |

---

## 1. Security, Encrypted Vault, Biometric Unlock & Zero-Knowledge Backup Flow

Code references: `src/security/vaultUI.ts`, `src/services/privateStorage.ts`, `src/services/storagePersistence.ts`, `src/services/encryptedBackupFile.ts`, `src/services/mealPhotoStore.ts`, `src/services/specialProgramToolCallbacks.ts`.

```mermaid
flowchart TD
  start_app(["Open NutriAI"]) --> lang["Select UI Language EN/TH (nutriai_ui_language)"]
  lang --> has_vault{"Existing vault on this device?"}

  has_vault -->|"No"| first_run{"New start or backup?"}
  first_run -->|"Restore"| restore["Restore encrypted .json backup (only here, while no vault exists)"]
  restore --> enter_pin
  first_run -->|"New"| create_pin["Create & confirm 6-digit PIN (src/security/vaultUI.ts)"]
  create_pin --> create_vault["PBKDF2 (800,000), then encrypt & commit; legacy plaintext is removed only after the commit"]
  create_vault --> ram_key

  has_vault -->|"Old passphrase vault"| upgrade["Enter passphrase once & set a 6-digit PIN (vault is re-encrypted)"]
  upgrade --> ram_key
  has_vault -->|"PIN vault"| unlock_mode{"Unlock method"}

  unlock_mode -->|"Core (default)"| enter_pin["Enter 6-digit PIN (src/security/vaultUI.ts)"]
  unlock_mode -.->|"Plugin (Android)"| bio_plugin["Biometric / Android Keystore Plugin (planned)"]
  bio_plugin -.->|"Unlock wrapped key from Hardware Keystore"| ram_key
  bio_plugin -.->|"Failed / unavailable"| enter_pin

  enter_pin --> kdf["PBKDF2-HMAC-SHA-256 (800,000 iterations)"]
  kdf --> decrypt["Decrypt IndexedDB snapshot (src/services/privateStorage.ts)"]
  decrypt --> auth_ok{"Decryption succeeded?"}
  auth_ok -->|"No"| lockout["Track failure metadata (30s after 3 failures / 5m after 5)"]
  lockout --> enter_pin
  auth_ok -->|"Yes"| ram_key["Hold non-extractable AES-256-GCM key in RAM only"]

  ram_key --> migrate["Validate schema & load state (src/services/storagePersistence.ts)"]
  migrate --> active_app["Initialize store & open app"]
```

### 1.1 Saving, Backup & Locking

```mermaid
flowchart TD
  active_app(["App open & unlocked"]) --> save_evt["State mutation"]
  save_evt --> encrypt_snap["Encrypt snapshot with fresh 96-bit IV (AES-256-GCM)"]
  encrypt_snap --> write_idb{"Ciphertext committed to IndexedDB?"}
  write_idb -->|"Yes"| saved["Status bar: saved"]
  write_idb -->|"No"| not_saved["Status bar: NOT SAVED with Retry"]
  not_saved -->|"Retry"| encrypt_snap

  active_app --> photo_evt["Meal photo added"]
  photo_evt --> photo_db["Separate database nutriai_meal_photos: own random AES-GCM key kept in the vault"]
  photo_db --> photo_expiry["Thumbnail stays with the meal; full photo expires after 30 / 60 / 90 days (max 300); pictures of saved packaged products do not expire"]

  active_app --> backup_choice{"Backup option"}
  backup_choice -->|"Core (manual)"| export_json["Export encrypted .json: vault + photo thumbnails, full photos if ticked"]
  backup_choice -.->|"Plugin (auto sync)"| cloud_sync["Zero-Knowledge Cloud Sync Plugin (planned)"]
  cloud_sync -.->|"Upload ciphertext only (server cannot decrypt)"| cloud_store[("Cloud Storage / Google Drive")]

  active_app --> lock_evt{"Lock trigger"}
  lock_evt -->|"App backgrounded"| shield["Show Background Shield immediately"]
  shield -->|"Back within 5m"| active_app
  shield -->|"5m passed (timer, or check on return)"| lock_start
  lock_evt -->|"Manual Lock or 5m idle"| lock_start["1. Cancel pending scans & plugin requests; save the workout draft"]
  lock_start --> lock_flush{"2. Pending writes flushed?"}
  lock_flush -->|"No"| lock_help["Stay covered: Retry / Export backup / Return to app"]
  lock_help -->|"Retry"| lock_start
  lock_flush -->|"Yes"| lock_clean["3. Clear RAM key, photo URLs, private DOM & callbacks; dispose store"]
  lock_clean --> lock_loss["Unsaved in-memory work is dropped, except a workout: its encrypted draft waits in the vault (Section 4)"]
  lock_loss --> locked_end(["Return to 6-digit PIN screen"])
```

---

## 2. Onboarding, Home Dashboard, Day Context & Local Smart Notifications Flow

Code references: `src/screens/onboarding/OnboardingScreen.ts`, `src/utils/onboardingGoals.ts`, `src/services/nutritionPlanService.ts`, `src/screens/DashboardScreen.ts`, `src/components/Dashboard/MealCheckInRow.ts`, `src/components/Dashboard/FillMyDayRow.ts`, `src/components/BottomSheets/FillMyDaySheet.ts`, `src/services/dayContext.ts`, `src/components/BottomSheets/quickAddActions.ts`.

```mermaid
flowchart TD
  unlocked(["Vault unlocked"]) --> check_ob{"Onboarding completed?"}

  check_ob -->|"No"| ob_intro["Intro Step 0 (app overview)"]
  ob_intro --> ob_steps["4-Step Onboarding: Objective / Profile / Activity / Review Targets"]
  ob_steps --> calc_plan["Compute calories, macros & hydration locally (src/utils/onboardingGoals.ts; Mini Cut & Lean Bulk in src/services/nutritionPlanService.ts)"]
  calc_plan --> plan_type{"Selected dietProgram"}
  plan_type -->|"standard"| save_ob["Persist profile & targets to encrypted vault"]
  plan_type -->|"mini_cut / lean_bulk"| unlock_sp["Unlock Special Program menu & persist"]
  unlock_sp --> save_ob
  save_ob --> home

  check_ob -->|"Yes"| home["Home Dashboard (src/screens/DashboardScreen.ts)"]

  home --> widgets["Widgets the user can reorder or hide: Energy / Plan changed today? / Macros / Hydration / Coach / Meals"]
  widgets --> fill_row["Macros card, today only: Fill my day row when a meal is logged & 150+ kcal are left (src/utils/fillMyDay.ts)"]
  fill_row --> fill_sheet["2-3 ideas that fit: meal prep boxes & recent foods first, then the built-in Thai catalog"]
  fill_sheet -->|"Log this"| fill_out(["Portion or box confirmation (Section 3A)"])

  widgets --> meals_card["Meals card: meal list, meal prep reminder & check-in question"]
  meals_card --> checkin["Meal check-in: how full & how energetic (src/utils/mealCheckIn.ts)"]
  checkin --> insights_out(["Patterns appear in Insights (Section 5)"])

  widgets --> day_ctx["Plan changed today? (src/services/dayContext.ts)"]
  day_ctx --> ctx_pick["Pick context: eating out / travelling / no time to cook"]
  ctx_pick --> ctx_save["Saved at once for the selected date only; tips shown; base goals unchanged"]
  ctx_save -->|"Eating out"| ctx_shared["Button to Shared Dishes"]

  home --> profile["Profile: goals, Eating Schedule, settings, privacy"]
  profile --> reminder_sw["Eating window reminder switch is saved, but nothing sends a reminder (gap G3)"]
  reminder_sw -.->|"Only if user opts in"| local_notif["Plugin: Local Smart Notifications on Android (planned)"]
  local_notif -.->|"Eating window start/end & Meal Prep reminders"| notif_out(["On-device notification"])

  home --> fab["Tap center + button (src/components/BottomSheets/quickAddActions.ts)"]
  fab --> qa_core["Core: Search / Quick Log / Create Food / Log Weight / Meal Prep / Shared Dishes"]
  fab --> qa_more["Core: More (Special Program 6 tools, in the same wheel)"]
  fab -.->|"Plugins"| qa_plug["Scan Food / Barcode prototype / Voice Log (F03, planned)"]
```

---

## 3A. Unified Nutrition Logging Flow into Diary

Code references: `src/screens/FoodSearchScreen.ts`, `src/services/thaiFoodService.ts`, `src/screens/QuickLogScreen.ts`, `src/screens/MealPrepScreen.ts`, `src/screens/SharedTableScreen.ts`, `src/screens/ScannerScreen.ts`, `src/screens/FoodResultScreen.ts`, `src/screens/mealPhotoController.ts`, `src/services/packagedProductSearch.ts`, `src/services/productPhoto.ts`, `src/services/streamlitFoodAnalysis.ts`, `backend/off_search.py`, `backend/off_library.py`, `src/screens/DiaryScreen.ts`.

```mermaid
flowchart TD
  entry(["Tap + from Home or Diary"]) --> choose["Choose logging method"]

  subgraph core_paths["Core: Offline-First Logging Paths"]
    c_search["Local & Thai Food Search, typed barcode digits too (src/screens/FoodSearchScreen.ts)"]
    c_quick["Quick Log (src/screens/QuickLogScreen.ts) & Custom Food 4-4-9 (CustomFoodModal.ts)"]
    c_prep["Meal Prep: log a prepared box in 2 taps (src/screens/MealPrepScreen.ts)"]
    c_shared["Shared Dishes: log only your share (src/screens/SharedTableScreen.ts)"]
    c_fat["Special Program: Hidden Fat estimate (logs to today)"]
    c_fill(["From Home: Fill My Day, amount filled in, logs to today (src/screens/fillMyDayController.ts)"])
  end

  subgraph plugin_now["Plugins: Working Today"]
    p_copy["Packaged products in Thailand: our own copy, searched while typing (src/services/packagedProductSearch.ts)"]
    p_off["Open Food Facts online name search (Search online button)"]
    p_offlib["Product Library: server fetches & saves the found products (backend/off_library.py)"]
    p_ai["AI Photo Scan Pipeline (see Section 3B)"]
  end

  subgraph plugin_next["Plugins: Planned"]
    p_bc["Native Barcode Decoder (replaces prototype in src/screens/ScannerScreen.ts)"]
    p_voice["Voice STT + Thai NLP Food Parser (F03)"]
    bc_local{"Found in local catalog?"}
    mic_ok{"Mic available & permitted?"}
    type_fallback["Type meal description instead"]
    speak["Push-to-talk -> transcript -> parse food items"]
    nlp_check{"Ambiguous portion (e.g. a little)?"}
    ask_qty["Prompt explicit portion unit (spoon, cup, piece)"]
  end

  choose --> c_search
  choose --> c_quick
  choose --> c_prep
  c_fill -->|"A food"| core_review
  c_fill -->|"A meal prep box"| c_prep
  choose --> c_shared
  choose --> c_fat
  choose -.-> p_ai
  choose -.-> p_bc
  choose -.-> p_voice

  c_search -.->|"2+ characters, after a short pause"| p_copy
  p_copy -.->|"Product picked"| core_review
  c_search -.->|"User taps Search online (any time, 2+ characters)"| p_off
  p_copy -.->|"Barcode not found (planned)"| p_off
  p_off -.->|"Product found"| core_review
  p_off -.->|"Offline / not found"| c_quick
  p_off -.->|"Barcodes only (max 15), library on"| p_offlib

  p_bc -.->|"Decoded barcode"| bc_local
  bc_local -.->|"Yes"| core_review
  bc_local -.->|"No"| p_copy

  p_voice -.-> mic_ok
  mic_ok -.->|"No / denied"| type_fallback
  mic_ok -.->|"Yes"| speak
  type_fallback -.-> nlp_check
  speak -.-> nlp_check
  nlp_check -.->|"Yes"| ask_qty
  ask_qty -.-> core_review
  nlp_check -.->|"No"| core_review

  p_ai -.->|"Reviewed via src/screens/FoodResultScreen.ts; date is always today (gap G2)"| core_review

  c_search --> core_review["Core Review & Portion Confirmation (item, portion, meal, date; optional meal photo)"]
  c_quick --> core_review
  c_prep -->|"Uses the date selected on Home / Diary"| core_review
  c_shared -->|"Today or yesterday"| core_review
  c_fat --> core_review

  core_review --> confirm{"User confirms save?"}
  confirm -->|"Yes"| save_diary["Persist snapshot to encrypted vault"]
  confirm -->|"No"| not_logged(["Nothing is logged. Portion and box sheets close on the current screen, a scan goes back to the photo queue, Quick Log goes to Home (gap G5)"])
  diary_done -.->|"Packaged product, first time"| prod_pic["Load its picture once from Open Food Facts & keep it encrypted (src/services/productPhoto.ts)"]
  save_diary --> after{"Logged from"}
  after -->|"Search / Quick Log / Fill My Day / Scan"| diary_done(["Diary displays entry & updated totals (src/screens/DiaryScreen.ts)"])
  after -->|"Shared Dishes"| shared_done(["Home with a View Diary message"])
  after -->|"Meal Prep / Hidden Fat"| prep_done(["Stays on the current screen"])
  diary_done -->|"Add again"| core_review
```

- **When our copy is off, or does not answer**, the search screen works as before: offline foods first, and the Search online button.
- **Amounts of a packaged product** start with 1 piece, 1 serving or 100 g / ml, whichever fits its package (`offPortions` in `src/services/thaiFoodService.ts`).

---

## 3B. AI Meal Photo Scan & Shared Vector Library vs. Restaurant Menu OCR (`F02`)

Code references: `src/services/foodPhotoService.ts`, `src/screens/foodScanController.ts`, `src/workers/foodEmbedding.worker.ts`, `src/services/streamlitFoodAnalysis.ts`, `backend/streamlit_transport.py`, `backend/food_cache.py`, `src/services/foodAnalysisBackend.ts`, `backend/food_scan_pipeline.py`, `src/services/aiFoodAnalysisAdapter.ts`, `src/services/foodScanService.ts`.

### Path 1: Meal Photo Scan (logs reviewed nutrition to Diary)

```mermaid
flowchart TD
  s1_pick(["Select up to 5 photos (+ optional side photo in Detailed mode)"]) --> s1_prep["Core: Resize <=1600px, strip EXIF, keep in RAM (src/services/foodPhotoService.ts)"]
  s1_prep --> s1_consent{"Explicit photo consent given?"}
  s1_consent -->|"No / backend unconfigured"| s1_manual["Core: Manual nutrition entry (always available)"]
  s1_consent -->|"Yes"| s1_queue["Core: Run sequential queue + activity pill on other screens (src/screens/foodScanController.ts)"]

  form_photo(["Photo in New batch / Add a dish (src/components/FoodScan/FormScanPanel.ts)"]) -.->|"Own consent + Scan this photo"| s1_queue

  s1_queue -.-> lib_on{"Library on and no dish hint?"}
  lib_on -.->|"No: photo sent"| p_vision["Plugin 2: FoodAnalysisBackend (Maxplus / future HTTPS Vision API)"]
  lib_on -.->|"Yes"| on_phone{"Phone can make the fingerprint?"}

  on_phone -.->|"Yes"| p_dino["Plugin 1: DINOv2 ONNX Worker builds 384-dim vector (src/workers/foodEmbedding.worker.ts)"]
  p_dino -.->|"Send vector only"| p_fcache["Firestore Food Library Lookup (backend/food_cache.py)"]
  on_phone -.->|"No / switched off: photo sent"| p_server["Server builds the vector from the photo; the photo is not saved"]
  p_server -.-> p_fcache

  p_fcache -.-> cache_hit{"Library lookup result"}
  cache_hit -.->|"Match / pick 1 of 3"| lib_res["Library result (portion: 0.5x-2x buttons or any grams)"]
  cache_hit -.->|"Miss: photo sent"| p_vision
  lib_res -.->|"Not this dish / Re-check with side photo"| p_vision

  p_vision -.-> vis_step1["1. Vision request: primary meal + cooking fat (no PIN/profile)"]
  vis_step1 -.-> vis_conf{"Confidence >= 0.65?"}
  vis_conf -.->|"Low / multiple dishes"| vis_choice["Return 1-3 choices for user selection (no re-upload)"]
  vis_choice -.-> vis_step2
  vis_step2 -.->|"The pick failed or was stopped: pick again within 20 minutes"| vis_choice
  vis_conf -.->|"Clear"| vis_step2["2. Six text-only batches for 40 nutrients (backend/food_scan_pipeline.py)"]
  vis_step2 -.-> vis_adapt["Validate schema & bounds (src/services/aiFoodAnalysisAdapter.ts)"]
  vis_step2 -.-> trusted{"Trusted result? (no hint, complete, confident or user picked)"}
  trusted -.->|"Yes"| write_back[("Saved to the shared library: AI values + vectors, before the user edits; no photo, no user")]
  trusted -.->|"No"| no_write["Not saved to the library"]

  lib_res --> s1_review
  vis_adapt --> s1_review
  s1_manual --> s1_review["Core Review: edit name, portion, nutrition & meal (src/services/foodScanService.ts)"]
  s1_review -.->|"Some nutrients missing: one free run for those, text only"| vis_missing["complete_nutrients: adds nutrients and nothing else"]
  vis_missing -.-> s1_review
  s1_review -->|"Special Program only"| s1_fat["Adjust cooking fat: fat and calories change by the difference"]
  s1_fat --> s1_review
  s1_review --> s1_done["Confirm & save to today's Diary, even when opened from a past day (gap G2)"]
  s1_done --> s1_photo(["Main photo kept encrypted on the device; side photo & scan buffers released"])
```

While the owner has switched credits on, whoever pays with them gets these steps before "photo sent" to the AI. Library matches stay free. The rules are in [PAYMENT_AND_CREDIT_PLAN.md](PAYMENT_AND_CREDIT_PLAN.md), Section 3, and the code in [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md#what-the-app-does).

```mermaid
flowchart TD
  c_press["Press: price shown next to the button"] --> c_enough{"Enough credits?"}
  c_enough -.->|"No, no account, or no answer: library only"| c_manual["No match: the reason and Enter manually (free)"]
  c_enough -->|"Yes"| c_count["3-2-1 with a free Cancel; the library lookup already runs"]
  c_count -->|"Cancel, app hidden, offline, locked"| c_ready(["Nothing sent, 0 credits, photo stays ready"])
  c_count -->|"All photos found in the library"| c_free(["Library result, 0 credits"])
  c_count -.->|"3 seconds over & no match"| c_ai["Hold the credits, then the photo goes to the AI"]
  c_ai -.->|"Result or choices"| c_paid(["Full price, once"])
  c_ai -.->|"System failure"| c_back(["Credits returned automatically"])
  c_ai -->|"User cancels: the app asks first"| c_lost(["Full price, no result"])
  c_ai -.->|"Lock, reload or lost connection"| c_wait["The scan goes on; its result waits 20 minutes"]
  c_wait -.-> c_paid
```

### Path 2: Restaurant Menu Scan Recommender (`F02`, planned)

```mermaid
flowchart TD
  m_start(["Open from Home or AI Coach"]) -.-> m_input["Capture/select menu photo or type menu items"]
  m_input -.->|"Plugin: Menu OCR"| m_ocr["Menu OCR & Goal Recommender Plugin (F02)"]
  m_ocr -.-> m_edit["User reviews & edits extracted dish names/details"]
  m_edit -.-> m_goal["Core: Use saved goal or choose one-off goal for this meal"]
  m_goal -.-> m_eval{"Enough data to compare?"}
  m_eval -.->|"Yes"| m_cards["Show 2-3 options with rationale & limitations"]
  m_eval -.->|"No"| m_limit["Explain limitation & allow adding details"]
  m_limit -.-> m_edit
  m_cards -.-> m_done(["End: User picks dish to order (no invented calories, no Diary log)"])
```

---

## 3C. Backend: Requests From the App & Nightly Product Import

Code references: `streamlit_app.py`, `streamlit_component/index.html`, `backend/streamlit_transport.py`, `backend/settings.py`, `backend/food_cache.py`, `backend/food_embedding.py`, `backend/food_scan_pipeline.py`, `backend/maxplus.py`, `backend/off_search.py`, `backend/off_library.py`, `scripts/off_import.py`.

### 3C.1 One Bridge, Seven Actions

The app has one connection to the server: an invisible Streamlit component that passes messages both ways. The server opens no other address, and it never receives the PIN, the vault key or the diary.

```mermaid
flowchart TD
  app(["App in the browser (src/services/streamlitFoodAnalysis.ts)"]) -.->|"Message"| bridge["Invisible bridge (streamlit_component/index.html)"]
  bridge -.-> session["BrowserSession: checks ID, fields, consent, access code & limits (backend/streamlit_transport.py)"]
  session -.->|"Cancel list in any message"| s_cancel["Stop those running jobs"]
  session -.-> kind{"Which action?"}

  kind -.->|"search_products"| s_search["Answer from the index in memory (backend/off_search.py)"]
  kind -.->|"remember_off_products"| s_remember["Fetch the products by barcode in the background (backend/off_library.py)"]
  kind -.->|"lookup_food / reject_cache_match"| s_lookup["Look up a fingerprint, or count Not this dish (backend/food_cache.py)"]
  kind -.->|"analyze / confirm_food / complete_nutrients"| s_scan["Food scan: library first (backend/food_cache.py), then AI (backend/food_scan_pipeline.py)"]

  s_search -.-> db_index[("Firestore: off_search_index_v1")]
  s_remember -.-> off_api["Open Food Facts API (12 fetches a minute)"]
  s_remember -.-> db_products[("Firestore: off_products_v1")]
  s_lookup -.-> db_food[("Firestore: food_cache_v1")]
  s_scan -.->|"Lookup & save trusted results"| db_food
  s_scan -.->|"Daily limit & 4 at a time"| ai["Maxplus: 1 photo call + 6 text calls (backend/maxplus.py)"]
```

| Action | Sends | Needs photo consent (and the access code, if the owner set one) | Uses AI |
| --- | --- | --- | --- |
| `search_products` | Search text, 2 to 120 characters | No | No |
| `remember_off_products` | Up to 15 barcodes | No | No |
| `lookup_food` | 384-number fingerprint, language | Yes | No |
| `reject_cache_match` | Which library dish was wrong | Yes | No |
| `analyze` | Resized photo, optional side photo and dish hint, language | Yes | Yes, unless the library answers |
| `confirm_food` | Which of 1-3 candidates or library dishes was picked | Yes | Only for an AI candidate |
| `complete_nutrients` | Which result came with nutrients missing | Yes | Yes, text only |

Any message can also carry a list of job IDs to cancel. The server then stops them.

### 3C.2 Nightly Import of Thai Products

```mermaid
flowchart TD
  cron(["GitHub Actions at 03:30 Bangkok (.github/workflows/off-sync.yml)"]) -.-> secrets{"Both repository secrets set?"}
  secrets -.->|"No"| nothing(["Does nothing"])
  secrets -.->|"Yes"| mode{"Which run?"}
  mode -.->|"Monday to Saturday"| delta["delta: daily change files since the last run"]
  mode -.->|"Sunday, or picked by hand"| full["full: the whole export, about 14 GB"]
  delta -.->|"First run, last file no longer listed (about 14 days), or new SCHEMA_VERSION"| full

  delta -.-> parse["Keep Thai products with a name; same rules as the server (backend/off_library.py)"]
  full -.-> parse
  parse -.-> safe{"File complete & plausible?"}
  safe -.->|"No"| stop(["Stop before writing; the app keeps the old index"])
  safe -.->|"Yes"| write["Write only changed products"]
  write -.-> db_products[("Firestore: off_products_v1")]
  write -.-> pack["Pack products with calories into a few documents; new parts first, then meta"]
  pack -.-> db_index[("Firestore: off_search_index_v1")]
  pack -.->|"Last, so a run that broke off is done again"| state[("Firestore: off_sync_v1, the daily file to go on from")]
  db_index -.->|"Checked every 6 hours"| server(["Streamlit server loads the new index into memory"])
```

The repository is public, so the import stores no data file there and its log has counts only.

---

## 4. Fitness Planning, Live Workout Session & Google Health Connect Sync Flow

Code references: `src/services/trainingPlaces.ts`, `src/services/workoutDraft.ts`, `src/components/Fitness/UnfinishedWorkoutDialog.ts`, `src/screens/FitnessScreen.ts`, `src/services/progressiveOverloadService.ts`, `src/store/appState.ts`, `src/screens/WorkoutDetailScreen.ts`, `src/screens/profile/HealthConnectionsScreen.ts`.

```mermaid
flowchart TD
  f_start(["Open Fitness from Home"]) --> places["Core: Training places & available equipment (src/services/trainingPlaces.ts)"]
  places --> plan["Core: Weekly program/routine setup (src/screens/FitnessScreen.ts), 254 exercises & 19-muscle map"]
  plan --> session["Core: Live workout session, set logging & rest timer (in memory, with an encrypted draft in the vault)"]

  session --> overload["Core: Next-weight progression suggestions (src/services/progressiveOverloadService.ts)"]
  overload --> session

  session -->|"Start, a changed set or exercise, and just before the vault locks"| wo_draft[("Encrypted vault: nutriai_workout_draft (src/services/workoutDraft.ts)")]
  wo_draft -->|"Unlocked with the PIN"| wo_ask{"Core: Continue or discard? (UnfinishedWorkoutDialog.ts)"}
  wo_ask -->|"Continue: same exercises & sets, rest and hold timers paused, time away not counted"| session
  wo_ask -->|"Continue an unsaved summary"| summary
  wo_ask -->|"Discard: the draft is deleted"| wo_dropped(["Stay on Home"])
  session -.->|"App backgrounded"| rest_notif["Plugin: Native Haptics & Background Rest Timer Notification; vibrates & alerts when rest ends on Android (planned)"]
  rest_notif -.-> session

  session --> summary{"Core: Workout summary. Save or discard?"}
  summary -->|"Not answered yet"| wo_draft
  summary -->|"Discard"| f_home(["Back to Fitness"])
  summary -->|"Save"| save_wo["Core: Persist workout history; Personal Records are recalculated from it (src/store/appState.ts)"]
  save_wo --> burn_est["Core: Add estimated burned kcal to that day's energy budget"]
  burn_est --> wo_done(["History & trends in Fitness / Insights; one workout in src/screens/WorkoutDetailScreen.ts"])
  wo_done -->|"Delete a workout"| del_wo["Removed from history, but its burned kcal stays in the day (gap G1)"]

  subgraph hc_plugin["Plugin: Google Health Connect Capacitor Plugin, planned (replaces placeholder in HealthConnectionsScreen.ts)"]
    hc_perm{"Per-metric permission granted?"}
    hc_read["Read: Daily Steps / Active Energy / Smart Scale Weight"]
    hc_write["Two-way sync: Export NutriAI workouts & import watch/app workouts"]
    hc_perm -.->|"Allowed"| hc_read
    hc_perm -.->|"Allowed"| hc_write
  end

  save_wo -.->|"Request workout sync"| hc_perm
  hc_read -.->|"User reviews & confirms import"| core_sync_in["Core: Update burned kcal & Weight History without counting NutriAI's own estimate twice"]
  hc_write -.->|"After user confirmation"| core_sync_in
  core_sync_in -.-> wo_done
```

---

## 5. Insights, Weekly Story, Special Programs, AI Coach & Supplement Library (`F06`) Flow

Code references: `src/screens/InsightsScreen.ts`, `src/utils/weeklyStory.ts`, `src/services/weeklyFocus.ts`, `src/utils/mealCheckIn.ts`, `src/services/phasicRecompService.ts`, `src/services/specialProgramToolCallbacks.ts`, `src/screens/AICoachScreen.ts`.

```mermaid
flowchart TD
  data_src(["Diary + Weight + Workout + Check-in data in encrypted vault"]) --> insights["Core: Insights (src/screens/InsightsScreen.ts) 7/30/90d charts & 40 nutrients"]
  insights --> story["Core: Rule-based Weekly Story, 3 cards or 1 when nothing is logged (src/utils/weeklyStory.ts)"]
  story --> focus["Core: Optional 1 weekly focus to try next (src/services/weeklyFocus.ts)"]
  insights --> feelings["Core: How meals feel, from 8 check-ins on 4 days (src/utils/mealCheckIn.ts)"]

  data_src --> sp_gate{"dietProgram is mini_cut or lean_bulk?"}
  sp_gate -->|"Yes"| sp_core["Core: Unlock 6 Special Program tools (src/services/phasicRecompService.ts)"]
  sp_gate -->|"No (standard)"| sp_locked["Core: Show locked preview & Activate in Goal Settings"]
  insights -->|"Open a tool"| sp_core

  sp_core -.->|"Optional UI/tool overrides"| sp_plugin["Plugin: Special Program Tool Callbacks (src/services/specialProgramToolCallbacks.ts)"]

  coach_start(["Open AI Coach (src/screens/AICoachScreen.ts)"]) --> demo_coach["Core: Local demo replies (offline, no server call)"]
  coach_start --> coach_scan(["Camera button: Meal photo scan (Section 3B)"])
  coach_start -.->|"When a backend is configured"| live_coach["Plugin: Context-Aware Live AI Coach Backend (planned)"]
  data_src -.->|"Scoped summary only (goals, remaining macros, day context)"| live_coach

  subgraph lib_plugin["Plugin: Supplement & Drug Interaction Library (F06, planned)"]
    lib_p1["Phase 1: Search expert-reviewed articles with citations & review date"]
    lib_p2["Phase 2: Check user supplement/medication list with auditable evidence rules"]
    lib_warn["Warn clearly when evidence is missing (never let free-form AI declare safe)"]
    lib_p1 -.-> lib_p2
    lib_p2 -.-> lib_warn
  end

  live_coach -.->|"Link matching reviewed article"| lib_p1
  coach_start -.->|"Open Library"| lib_p1
  lib_warn -.-> pharm_out(["Prepare list & questions for pharmacist/clinician"])
```

---

## 6. Plugin Contract & Readiness Matrix

| # | Plugin | Group | Core Integration Point | Data & Privacy Boundary | Current Status |
| --- | --- | --- | --- | --- | --- |
| 1 | **Google Health Connect Plugin** | A (Native) | `src/screens/profile/HealthConnectionsScreen.ts` | Per-metric permissions (Steps, Active Energy, Weight, Workouts); no PIN or vault key leaves device | UI placeholder (disabled) |
| 2 | **Native Camera & Hardware Barcode Decoder** | A (Native) | `src/screens/ScannerScreen.ts` (`scannerMode: 'barcode'`) | Decode barcode locally; send digits online only on explicit lookup | Prototype UI |
| 3 | **Native Microphone & Speech-to-Text (`F03`)** | A (Native) | Quick Add Sheet (`src/components/BottomSheets/quickAddActions.ts`) | Request mic only on push-to-talk; no raw audio stored; stop listening on screen exit | Planned (`F03`) |
| 4 | **Biometric Keystore Unlock** | A (Native) | `src/security/vaultUI.ts` | Android Hardware Keystore wraps decryption key; 6-digit PIN remains fallback | Planned |
| 5 | **Local Smart Notifications & Rest Timer** | A (Native) | Eating Schedule / Meal Prep / Active Workout | Scheduled locally on-device; no health data sent to push servers | Planned |
| 6 | **AI Food Vision & 40-Nutrient Pipeline** | B (AI/Backend) | `registerFoodAnalysisBackend` (`src/services/foodAnalysisBackend.ts`) + `src/services/aiFoodAnalysisAdapter.ts` | Exif-stripped resized JPEG (+ optional side photo in Detailed mode) + `dishHint` + `language` after explicit consent; no client API key | Implemented (Streamlit/Maxplus bridge); needs Capacitor HTTPS transport |
| 7 | **Shared Vector Food Library (DINOv2)** | B (AI/Backend) | `src/workers/foodEmbedding.worker.ts` + `backend/food_cache.py` | Sends only a 384-dim vector first when the phone can make one. The photo goes to the server when nothing in the library matches, when the phone cannot make the vector or the user switched that off, or when the user adds a dish name or asks for a new analysis; the server does not save the photo. Trusted AI results are saved back for all users. Firestore holds no photos, hints, or user identity | Implemented (off until Firestore is configured and `FOOD_CACHE_ENABLED = true`) |
| 8 | **Restaurant Menu OCR & Goal Recommender (`F02`)** | B (AI/Backend) | Home / AI Coach -> standalone recommendation flow | Menu image/text + one-off goal; no invented calories, no Diary write | Planned (`F02`) |
| 9 | **Thai NLP Food Parser (`F03`)** | B (AI/Backend) | Follows STT / text input -> Core Review gate | Sends user-reviewed meal text only; never writes to Diary directly | Planned (`F03`) |
| 10 | **Context-Aware Live AI Coach** | B (AI/Backend) | `src/screens/AICoachScreen.ts` | Sends minimal scoped summary (targets, remaining macros, day context), not full vault history | Local demo mode |
| 11 | **Open Food Facts & Thai Branded API** | C (Data) | `src/screens/FoodSearchScreen.ts` + CSP allowlist (`vite.config.ts`) | Sends search query or barcode digits only on user action; no cookies or referrer | Partial: name search works, first in our own copy (row 15), then online; barcode camera pending (row 2) |
| 12 | **Supplement & Interaction Library (`F06`)** | C (Data) | Home entry + contextual link from AI Coach | No raw health search logs in analytics; curated evidence rules only (never free-form AI safety verdicts) | Planned (`F06`) |
| 13 | **Special Program Custom Tool Hooks** | D (Extension) | `registerSpecialProgramToolCallbacks` (`src/services/specialProgramToolCallbacks.ts`) | Callbacks take zero personal-data arguments and clear synchronously on vault lock | Hook ready + 6 built-in tools |
| 14 | **Zero-Knowledge Encrypted Cloud Sync** | D (Extension) | `src/services/privateStorage.ts` (backup envelope) | Uploads `AES-256-GCM` ciphertext encrypted on-device; server cannot decrypt | Manual encrypted `.json` export/restore only (includes meal photo thumbnails, full photos on request) |
| 15 | **Thai Product Copy (Open Food Facts)** | C (Data) | `src/services/packagedProductSearch.ts` + `backend/off_search.py`, `backend/off_library.py`, `scripts/off_import.py` | While typing, only the search text goes to the NutriAI server, which does not store or log it. After an online search only the found barcodes go (max 15). Pictures load from Open Food Facts. Firestore holds public product data, never who searched | Implemented: saving found products since v1.10.0, search while typing since v1.11.0. Both are off until Streamlit has the service account and `OFF_USER_AGENT`, and either the food library (row 7) is on or `OFF_LIBRARY_ENABLED = true`. The search also needs the two GitHub secrets and a first import |
| 16 | **Billing API: Pro Subscription & Credit Wallet** | D (Extension) | Own service on Google Cloud Run; see [PAYMENT_AND_CREDIT_PLAN.md](PAYMENT_AND_CREDIT_PLAN.md) | Plan: optional account for billing only; the billing server never receives the PIN, vault key, meal photos or health records | Phase 1 built and switched off (accounts, wallets and trial credits in `billing_api/` on Google Cloud, scans with credits, the account screen, countdown and cancel); payments and Pro are planned |

---

## 7. Recommended 3-Phase Implementation Order

1. **Phase 1 — Production AI Transport & Fast Daily Capture**
   - Add a standard HTTPS transport implementing `FoodAnalysisBackend` for both web and Capacitor Android (removing Streamlit-only coupling).
   - Ship **Menu OCR (`F02`)** and **Voice Logging (`F03`)** reusing existing consent and Core Review gates.
   - Add **Context-Aware Live AI Coach** with minimal scoped daily context payloads.
2. **Phase 2 — Capacitor Android Native Plugins**
   - Replace barcode prototype with **Hardware Barcode Decoder** connected to the local catalog, the Thai product copy and Open Food Facts.
   - Implement **Google Health Connect Plugin** behind `src/screens/profile/HealthConnectionsScreen.ts`.
   - Add **Biometric Keystore Unlock** and **Local Smart Notifications / Background Rest Timer**.
3. **Phase 3 — Curated Knowledge & Cross-Device Backup**
   - Build **Supplement & Interaction Library (`F06`)** Phase 1 (expert-reviewed articles), then Phase 2 (evidence-backed interaction checks).
   - Add **Zero-Knowledge Encrypted Cloud Sync** for seamless multi-device backup without weakening vault encryption.

Billing has its own four phases in [PAYMENT_AND_CREDIT_PLAN.md](PAYMENT_AND_CREDIT_PLAN.md), Section 6.

---

## 8. Known App Gaps (not the intended design)

The diagrams above show what v1.12.0 really does. These four places are gaps in the app, so do not copy them into new work. The fixes in the last column are options; none has been decided yet. When one is fixed, update its diagram and remove its row. G4 (an unfinished workout was lost at the lock) was fixed on 2026-12-26 and its number is not used again.

| Gap | What happens today | Where | Possible fix (not decided) |
| --- | --- | --- | --- |
| **G1** | Deleting a workout leaves its burned kcal in that day, so Home shows too many remaining calories | `saveWorkoutSummary` and `confirmDeleteWorkout` in `src/store/appState.ts` | Subtract the workout's estimate from that day when it is deleted |
| **G2** | A scanned meal is always logged to today, even when the scan was opened from a past day in Diary; the review has no date field | `logReviewedScannedFood` in `src/store/appState.ts`, `scanSaveReviewedMeal` in `src/screens/foodScanController.ts` | Start from the selected date and let the user change it |
| **G3** | The eating window reminder switch is saved, but no code sends a reminder | `src/screens/profile/EatingScheduleScreen.ts`, `toggleEatingReminders` in `src/main.ts` | Hide the switch or mark it as coming soon until reminders exist |
| **G5** | Leaving a food screen always goes to Home, not back to the screen it was opened from | `goBackFromScreen` in `src/main.ts`, `FoodEntryHeader.ts`, `FoodScanHeader.ts` | Remember the origin screen and return to it |
