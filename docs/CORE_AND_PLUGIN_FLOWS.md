# NutriAI — Core & Future Plugin Architecture Flow Diagrams

Updated for **NutriAI v1.8.0** • Shared architecture reference for contributors and AI coding agents. Every subsystem is separated into **Core** (offline-first local app and encrypted vault) and **Plugins** (native mobile integrations, AI/vision/NLP backends, external knowledge bases, and cloud/extension hooks).

Related documents: [USER_FLOWS.md](USER_FLOWS.md), [PRODUCT_IDEAS.md](PRODUCT_IDEAS.md), [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md), [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md), and [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md).

## Overview & Diagram Legend

- **Solid arrows (`-->`) — Core**: Offline-first application logic running inside the device, including the `AES-256-GCM` encrypted IndexedDB vault, deterministic local calculators, built-in food/exercise catalogs, and unified user review/confirmation gates.
- **Dashed arrows (`-.->`) — Plugin / Extension**: Optional or future capabilities plugged in through adapters, native Capacitor bridges, or server RPCs (mobile hardware sensors, AI/OCR/NLP services, external catalogs, reviewed knowledge bases, and cloud backup sync).
- **Rounded boxes (`(["..."])`)**: Entry or exit points.
- **Rectangles (`["..."]`)**: Screens, services, or processing steps.
- **Diamonds (`{"..."}`)**: Decisions or validation checks.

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

```mermaid
flowchart TB
  subgraph core_kernel["Core System (Offline-First & Encrypted Vault)"]
    shell["App Shell & Router (src/main.ts)"]
    store["Application Store (src/store/appState.ts)"]
    calc["Local Engines (TDEE, Macros, 40 Nutrients, Progressive Overload, Phasic Recomp)"]
    review["Unified Review & Confirmation Gate"]
    vault["Encrypted Vault AES-256-GCM + IndexedDB (src/services/privateStorage.ts)"]

    shell --> store
    store --> calc
    review --> store
    store --> vault
  end

  subgraph plugin_native["Group A: Capacitor Native Plugins (Android APK)"]
    hc["Google Health Connect Plugin"]
    cam_bc["Native Camera & Hardware Barcode Decoder Plugin"]
    stt["Native Microphone & Speech-to-Text Plugin (F03)"]
    bio_notif["Biometric Keystore Unlock & Local Notifications Plugin"]
  end

  subgraph plugin_ai["Group B: AI, Vision & NLP Backend Plugins"]
    veclib["Shared Vector Food Library (DINOv2 ONNX + Firestore Vector Search)"]
    vision["AI Food Vision & 40-Nutrient Pipeline (FoodAnalysisBackend)"]
    menu_ocr["Restaurant Menu OCR & Goal Recommender (F02)"]
    thai_nlp["Thai NLP Food Parser (F03)"]
    live_coach["Context-Aware Live AI Coach Backend"]
  end

  subgraph plugin_data["Group C: External Catalog & Knowledge Plugins"]
    off["Open Food Facts & Thai Branded Product API"]
    sup_kb["Reviewed Supplement & Interaction Knowledge Base (F06)"]
  end

  subgraph plugin_ext["Group D: Cloud & Feature Extension Plugins"]
    special_hooks["Special Program Custom Tool Hooks (SpecialProgramToolCallbacks)"]
    e2ee_sync["Zero-Knowledge Encrypted Cloud Backup Sync"]
  end

  vault -.->|"Hardware Keystore / Local Reminders"| bio_notif
  vault -.->|"Ciphertext Only"| e2ee_sync
  shell -.->|"Native Sync Bridge"| hc
  shell -.->|"Barcode Scan"| cam_bc
  shell -.->|"Push-to-Talk Audio"| stt
  stt -.->|"Transcript"| thai_nlp
  thai_nlp -.->|"Structured Items"| review
  cam_bc -.->|"Lookup Barcode"| off
  off -.->|"Product Nutrition"| review
  shell -.->|"Vector / Photo RPC"| veclib
  veclib -.->|"Cache Miss"| vision
  vision -.->|"Validated Meal & 40 Nutrients"| review
  shell -.->|"Menu Image / Text"| menu_ocr
  shell -.->|"Scoped Context Summary"| live_coach
  live_coach -.->|"Reference Topic Link"| sup_kb
  shell -.->|"Read Article / Check Rules"| sup_kb
  shell -.->|"Tool Callback Overrides"| special_hooks
```

---

## 1. Security, Encrypted Vault, Biometric Unlock & Zero-Knowledge Backup Flow

Code references: `src/security/vaultUI.ts`, `src/services/privateStorage.ts`, `src/services/storagePersistence.ts`, `src/services/specialProgramToolCallbacks.ts`.

```mermaid
flowchart TD
  start_app(["Open NutriAI"]) --> lang["Select UI Language EN/TH (nutriai_ui_language)"]
  lang --> has_vault{"Existing vault on this device?"}

  has_vault -->|"No"| create_pin["Create & confirm 6-digit PIN (src/security/vaultUI.ts)"]
  has_vault -->|"Yes"| unlock_mode{"Unlock method"}

  unlock_mode -->|"Core (default)"| enter_pin["Enter 6-digit PIN (src/security/vaultUI.ts)"]
  unlock_mode -.->|"Plugin (Android)"| bio_plugin["Biometric / Android Keystore Plugin"]
  bio_plugin -.->|"Unlock wrapped key from Hardware Keystore"| ram_key
  bio_plugin -.->|"Failed / unavailable"| enter_pin

  create_pin --> kdf["PBKDF2-HMAC-SHA-256 (800,000 iterations)"]
  enter_pin --> kdf
  kdf --> ram_key["Hold non-extractable AES-256-GCM key in RAM only"]
  ram_key --> decrypt["Decrypt IndexedDB snapshot (src/services/privateStorage.ts)"]

  decrypt --> auth_ok{"Decryption succeeded?"}
  auth_ok -->|"No"| lockout["Track failure metadata (30s cooldown / 5m lockout)"]
  lockout --> enter_pin
  auth_ok -->|"Yes"| migrate["Validate schema & migrate legacy data (src/services/storagePersistence.ts)"]
  migrate --> active_app["Initialize store & open app"]

  active_app --> save_evt["State mutation"]
  save_evt --> encrypt_snap["Encrypt snapshot with fresh 96-bit IV (AES-256-GCM)"]
  encrypt_snap --> write_idb["Commit ciphertext to IndexedDB"]

  write_idb --> backup_choice{"Backup option"}
  backup_choice -->|"Core (manual)"| export_json["Export / Restore encrypted .json backup"]
  backup_choice -.->|"Plugin (auto sync)"| cloud_sync["Zero-Knowledge Cloud Sync Plugin"]
  cloud_sync -.->|"Upload ciphertext only (server cannot decrypt)"| cloud_store[("Cloud Storage / Google Drive")]

  active_app --> lock_evt{"Lock trigger"}
  lock_evt -->|"Manual Lock or 5m idle"| lock_clean["Flush pending writes + clear RAM key + clear private DOM"]
  lock_evt -->|"App backgrounded"| shield["Show Background Shield immediately"]
  shield -->|"Resumed after 5m"| lock_clean
  lock_clean --> reset_cb["Cancel pending scans + call resetSpecialProgramToolCallbacks()"]
  reset_cb --> locked_end(["Return to 6-digit PIN screen"])
```

---

## 2. Onboarding, Home Dashboard, Day Context & Local Smart Notifications Flow

Code references: `src/screens/onboarding/OnboardingScreen.ts`, `src/services/nutritionPlanService.ts`, `src/screens/DashboardScreen.ts`, `src/services/dayContext.ts`, `src/components/BottomSheets/quickAddActions.ts`.

```mermaid
flowchart TD
  unlocked(["Vault unlocked"]) --> check_ob{"Onboarding completed?"}

  check_ob -->|"No"| ob_intro["Intro Step 0 (app overview)"]
  ob_intro --> ob_steps["4-Step Onboarding: Objective / Profile / Activity / Review Targets"]
  ob_steps --> calc_plan["Compute calories, macros & hydration locally (src/services/nutritionPlanService.ts)"]
  calc_plan --> plan_type{"Selected dietProgram"}
  plan_type -->|"standard"| save_ob["Persist profile & targets to encrypted vault"]
  plan_type -->|"mini_cut / lean_bulk"| unlock_sp["Unlock Special Program menu & persist"]
  unlock_sp --> save_ob
  save_ob --> home

  check_ob -->|"Yes"| home["Home Dashboard (src/screens/DashboardScreen.ts)"]

  home --> widgets["Widgets: Energy Ring / Macros / Hydration / Eating Schedule / Meals"]
  home --> day_ctx["Plan changed today? (src/services/dayContext.ts)"]
  day_ctx --> ctx_pick["Pick context: eating out / travelling / no time to cook"]
  ctx_pick --> ctx_save["Store for selected date only (keeps base goals unchanged; resets next day)"]
  ctx_save --> home

  widgets -.->|"Only if user opts in"| local_notif["Plugin: Local Smart Notifications (Android)"]
  local_notif -.->|"Eating window start/end & Meal Prep reminders"| notif_out(["On-device notification"])

  home --> fab["Tap center + button (src/components/BottomSheets/quickAddActions.ts)"]
  fab --> qa_core["Core: Search / Quick Log / Create Food / Log Weight / Meal Prep / Shared Dishes"]
  fab --> qa_more["Core: More (Special Program 6 tools)"]
  fab -.->|"Plugins"| qa_plug["Scan Food / Barcode / Voice Log (F03)"]
```

---

## 3A. Unified Nutrition Logging Flow into Diary

Code references: `src/screens/FoodSearchScreen.ts`, `src/services/thaiFoodService.ts`, `src/screens/QuickLogScreen.ts`, `src/screens/MealPrepScreen.ts`, `src/screens/SharedTableScreen.ts`, `src/screens/ScannerScreen.ts`, `src/screens/FoodResultScreen.ts`, `src/screens/DiaryScreen.ts`.

```mermaid
flowchart TD
  entry(["Tap + from Home or Diary"]) --> choose["Choose logging method"]

  subgraph core_paths["Core: Offline-First Logging Paths"]
    c_search["Local & Thai Food Search (src/screens/FoodSearchScreen.ts, src/services/thaiFoodService.ts)"]
    c_quick["Quick Log (src/screens/QuickLogScreen.ts) & Custom Food 4-4-9 (CustomFoodModal.ts)"]
    c_prep["Meal Prep: log a prepared box in 2 taps (src/screens/MealPrepScreen.ts)"]
    c_shared["Shared Dishes: log only your share (src/screens/SharedTableScreen.ts)"]
  end

  subgraph plugin_paths["Plugins: Future & AI Input Paths"]
    p_bc["Native Barcode Decoder Plugin (replaces prototype in src/screens/ScannerScreen.ts)"]
    p_off["Open Food Facts Online Catalog Plugin (user-triggered)"]
    p_voice["Voice STT + Thai NLP Food Parser Plugin (F03)"]
    p_ai["AI Photo Scan Pipeline (see Section 3B)"]
  end

  choose --> c_search
  choose --> c_quick
  choose --> c_prep
  choose --> c_shared
  choose -.-> p_bc
  choose -.-> p_voice
  choose -.-> p_ai

  p_bc -.->|"Decoded barcode"| bc_local{"Found in local catalog?"}
  bc_local -->|"Yes"| core_review
  bc_local -.->|"No"| p_off
  p_off -.->|"Product found"| core_review
  p_off -.->|"Offline / not found"| c_quick

  p_voice -.-> mic_ok{"Mic available & permitted?"}
  mic_ok -.->|"No / denied"| type_fallback["Type meal description instead"]
  mic_ok -.->|"Yes"| speak["Push-to-talk -> transcript -> parse food items"]
  type_fallback --> nlp_check{"Ambiguous portion (e.g. a little)?"}
  speak --> nlp_check
  nlp_check -.->|"Yes"| ask_qty["Prompt explicit portion unit (spoon, cup, piece)"]
  ask_qty --> core_review
  nlp_check -.->|"No"| core_review

  p_ai -.->|"Reviewed via src/screens/FoodResultScreen.ts"| core_review

  c_search --> core_review["Core Review & Portion Confirmation (item, portion, date, meal)"]
  c_quick --> core_review
  c_prep --> core_review
  c_shared --> core_review

  core_review --> confirm{"User confirms save?"}
  confirm -->|"Cancel"| back_origin(["Return to previous screen without logging"])
  confirm -->|"Confirm"| save_diary["Persist snapshot to encrypted vault"]
  save_diary --> diary_done(["Diary displays entry & updated totals (src/screens/DiaryScreen.ts)"])
```

---

## 3B. AI Meal Photo Scan & Shared Vector Library vs. Restaurant Menu OCR (`F02`)

Code references: `src/services/foodPhotoService.ts`, `src/screens/foodScanController.ts`, `src/workers/foodEmbedding.worker.ts`, `backend/food_cache.py`, `src/services/foodAnalysisBackend.ts`, `backend/food_scan_pipeline.py`, `src/services/aiFoodAnalysisAdapter.ts`, `src/services/foodScanService.ts`.

```mermaid
flowchart TD
  subgraph path_food["Path 1: Meal Photo Scan (logs reviewed nutrition to Diary)"]
    s1_pick(["Select up to 5 photos (+ optional side photo in Detailed mode)"]) --> s1_prep["Core: Resize <=1600px, strip EXIF, keep in RAM (src/services/foodPhotoService.ts)"]
    s1_prep --> s1_consent{"Explicit photo consent given?"}
    s1_consent -->|"No / backend unconfigured"| s1_manual["Core: Manual nutrition entry"]
    s1_consent -->|"Yes"| s1_queue["Core: Run sequential queue + Home activity pill (src/screens/foodScanController.ts)"]

    s1_queue -.->|"Plugin 1: On-device vector"| p_dino["DINOv2 ONNX Worker builds 384-dim vector (src/workers/foodEmbedding.worker.ts)"]
    p_dino -.->|"Send vector only (when no dish hint)"| p_fcache["Firestore Food Library Lookup (backend/food_cache.py)"]
    p_fcache -.-> cache_hit{"Library lookup result"}
    cache_hit -.->|"Match / pick 1 of 3"| lib_res["Library result (0.5x-2x portion scaling)"]
    lib_res -.->|"Not this dish / Re-check with side photo"| p_vision
    lib_res --> s1_review

    cache_hit -.->|"Miss / dish hint / on-device disabled"| p_vision["Plugin 2: FoodAnalysisBackend (Maxplus / future HTTPS Vision API)"]
    s1_queue -.->|"Library disabled"| p_vision

    p_vision -.-> vis_step1["1. Vision request: primary meal + cooking fat (no PIN/profile)"]
    vis_step1 -.-> vis_conf{"Confidence >= 0.65?"}
    vis_conf -.->|"Low / multiple dishes"| vis_choice["Return 1-3 choices for user selection (no re-upload)"]
    vis_choice -.-> vis_step2
    vis_conf -.->|"Clear"| vis_step2["2. Six text-only batches for 40 nutrients (backend/food_scan_pipeline.py)"]
    vis_step2 -.-> vis_adapt["Validate schema & bounds (src/services/aiFoodAnalysisAdapter.ts)"]
    vis_adapt --> s1_review

    s1_manual --> s1_review["Core Review: Edit portion & Hidden Fat delta accounting (src/services/foodScanService.ts)"]
    s1_review --> s1_done(["Confirm & save to Diary (release photo bytes from RAM)"])
  end

  subgraph path_menu["Path 2: Restaurant Menu Scan Recommender (F02 future plugin)"]
    m_start(["Open from Home or AI Coach"]) --> m_input["Capture/select menu photo or type menu items"]
    m_input -.->|"Plugin: Menu OCR"| m_ocr["Menu OCR & Goal Recommender Plugin (F02)"]
    m_ocr -.-> m_edit["User reviews & edits extracted dish names/details"]
    m_edit --> m_goal["Core: Use saved goal or choose one-off goal for this meal"]
    m_goal -.-> m_eval{"Enough data to compare?"}
    m_eval -.->|"Yes"| m_cards["Show 2-3 options with rationale & limitations"]
    m_eval -.->|"No"| m_limit["Explain limitation & allow adding details"]
    m_limit --> m_edit
    m_cards --> m_done(["End: User picks dish to order (no invented calories, no Diary log)"])
  end
```

---

## 4. Fitness Planning, Live Workout Session & Google Health Connect Sync Flow

Code references: `src/services/trainingPlaces.ts`, `src/screens/FitnessScreen.ts`, `src/services/progressiveOverloadService.ts`, `src/screens/WorkoutDetailScreen.ts`, `src/screens/profile/HealthConnectionsScreen.ts`.

```mermaid
flowchart TD
  f_start(["Open Fitness from Home"]) --> places["Core: Training places & available equipment (src/services/trainingPlaces.ts)"]
  places --> plan["Core: Program/routine setup (src/screens/FitnessScreen.ts), 254 exercises & 19-muscle map"]
  plan --> session["Core: Live workout session, set logging & rest timer"]

  session --> overload["Core: Next-weight progression suggestions (src/services/progressiveOverloadService.ts)"]
  overload --> session

  session -.->|"App backgrounded during rest"| rest_notif["Plugin: Native Haptics & Background Rest Timer Notification"]
  rest_notif -.->|"Vibrate & alert when rest ends on Android"| session

  session --> summary["Core: Workout summary & Personal Records"]
  summary --> save_wo["Core: Persist workout history to encrypted vault (src/screens/WorkoutDetailScreen.ts)"]

  subgraph hc_plugin["Plugin: Google Health Connect Capacitor Plugin (replaces placeholder in HealthConnectionsScreen.ts)"]
    hc_perm{"Per-metric permission granted?"}
    hc_read["Read: Daily Steps / Active Energy / Smart Scale Weight"]
    hc_write["Two-way sync: Export NutriAI workouts & import watch/app workouts"]
    hc_perm -.->|"Allowed"| hc_read
    hc_perm -.->|"Allowed"| hc_write
  end

  save_wo -.->|"Request workout sync"| hc_perm
  hc_read -.->|"User reviews & confirms import"| core_sync_in["Core: Update burned kcal in Diary & Weight History"]
  hc_write -.->|"After user confirmation"| core_sync_in
  core_sync_in --> wo_done(["Show updated history & trends in Fitness / Insights"])
  save_wo --> wo_done
```

---

## 5. Insights, Weekly Story, Special Programs, AI Coach & Supplement Library (`F06`) Flow

Code references: `src/screens/InsightsScreen.ts`, `src/utils/weeklyStory.ts`, `src/services/weeklyFocus.ts`, `src/services/phasicRecompService.ts`, `src/services/specialProgramToolCallbacks.ts`, `src/screens/AICoachScreen.ts`.

```mermaid
flowchart TD
  data_src(["Diary + Weight + Workout data in encrypted vault"]) --> insights["Core: Insights (src/screens/InsightsScreen.ts) 7/30/90d charts & 40 nutrients"]
  insights --> story["Core: Rule-based Weekly Story 3 cards (src/utils/weeklyStory.ts)"]
  story --> focus["Core: Optional 1 weekly focus to try next (src/services/weeklyFocus.ts)"]

  data_src --> sp_gate{"dietProgram is mini_cut or lean_bulk?"}
  sp_gate -->|"Yes"| sp_core["Core: Unlock 6 Special Program tools (src/services/phasicRecompService.ts)"]
  sp_gate -->|"No (standard)"| sp_locked["Core: Show locked preview"]

  sp_core -.->|"Optional UI/tool overrides"| sp_plugin["Plugin: Special Program Tool Callbacks (src/services/specialProgramToolCallbacks.ts)"]

  coach_start(["Open AI Coach (src/screens/AICoachScreen.ts)"]) --> coach_mode{"Backend configured?"}
  coach_mode -->|"Core default"| demo_coach["Core: Local demo replies (offline, no server call)"]
  coach_mode -.->|"Plugin enabled"| live_coach["Plugin: Context-Aware Live AI Coach Backend"]
  data_src -.->|"Scoped summary only (goals, remaining macros, day context)"| live_coach

  subgraph lib_plugin["Plugin: Supplement & Drug Interaction Library (F06)"]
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
| 6 | **AI Food Vision & 40-Nutrient Pipeline** | B (AI/Backend) | `registerFoodAnalysisBackend` (`src/services/foodAnalysisBackend.ts`) + `src/services/aiFoodAnalysisAdapter.ts` | Exif-stripped resized JPEG + `dishHint` + `language` after explicit consent; no client API key | Implemented (Streamlit/Maxplus bridge); needs Capacitor HTTPS transport |
| 7 | **Shared Vector Food Library (DINOv2)** | B (AI/Backend) | `src/workers/foodEmbedding.worker.ts` + `backend/food_cache.py` | Sends 384-dim vector on lookup; stores no photos, hints, or user identity in Firestore | Implemented (off by default until Firestore is configured) |
| 8 | **Restaurant Menu OCR & Goal Recommender (`F02`)** | B (AI/Backend) | Home / AI Coach -> standalone recommendation flow | Menu image/text + one-off goal; no invented calories, no Diary write | Planned (`F02`) |
| 9 | **Thai NLP Food Parser (`F03`)** | B (AI/Backend) | Follows STT / text input -> Core Review gate | Sends user-reviewed meal text only; never writes to Diary directly | Planned (`F03`) |
| 10 | **Context-Aware Live AI Coach** | B (AI/Backend) | `src/screens/AICoachScreen.ts` | Sends minimal scoped summary (targets, remaining macros, day context), not full vault history | Local demo mode |
| 11 | **Open Food Facts & Thai Branded API** | C (Data) | `src/screens/FoodSearchScreen.ts` + CSP allowlist (`vite.config.ts`) | Sends search query or barcode digits only on user action; no cookies or referrer | Partial (name search implemented; barcode lookup pending) |
| 12 | **Supplement & Interaction Library (`F06`)** | C (Data) | Home entry + contextual link from AI Coach | No raw health search logs in analytics; curated evidence rules only (never free-form AI safety verdicts) | Planned (`F06`) |
| 13 | **Special Program Custom Tool Hooks** | D (Extension) | `registerSpecialProgramToolCallbacks` (`src/services/specialProgramToolCallbacks.ts`) | Callbacks take zero personal-data arguments and clear synchronously on vault lock | Hook ready + 6 built-in tools |
| 14 | **Zero-Knowledge Encrypted Cloud Sync** | D (Extension) | `src/services/privateStorage.ts` (backup envelope) | Uploads `AES-256-GCM` ciphertext encrypted on-device; server cannot decrypt | Manual encrypted `.json` export/restore only |

---

## 7. Recommended 3-Phase Implementation Order

1. **Phase 1 — Production AI Transport & Fast Daily Capture**
   - Add a standard HTTPS transport implementing `FoodAnalysisBackend` for both web and Capacitor Android (removing Streamlit-only coupling).
   - Ship **Menu OCR (`F02`)** and **Voice Logging (`F03`)** reusing existing consent and Core Review gates.
   - Add **Context-Aware Live AI Coach** with minimal scoped daily context payloads.
2. **Phase 2 — Capacitor Android Native Plugins**
   - Replace barcode prototype with **Hardware Barcode Decoder** connected to local catalog + Open Food Facts.
   - Implement **Google Health Connect Plugin** behind `src/screens/profile/HealthConnectionsScreen.ts`.
   - Add **Biometric Keystore Unlock** and **Local Smart Notifications / Background Rest Timer**.
3. **Phase 3 — Curated Knowledge & Cross-Device Backup**
   - Build **Supplement & Interaction Library (`F06`)** Phase 1 (expert-reviewed articles), then Phase 2 (evidence-backed interaction checks).
   - Add **Zero-Knowledge Encrypted Cloud Sync** for seamless multi-device backup without weakening vault encryption.
