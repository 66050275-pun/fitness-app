# NutriAI — Future Payment, Subscription & Credit Wallet Architecture Plan

Status: **Planned future architecture specification** (not yet implemented in `src/` or `backend/`).

This document defines the privacy-preserving monetization architecture for **NutriAI**, combining **Free Core**, **NutriAI Pro Subscriptions**, and **Credit Top-up Packs** across **Web Checkout** (PromptPay QR / cards) and **Android Google Play Billing**. It follows the Core–Plugin boundary rules in [CORE_AND_PLUGIN_FLOWS.md](CORE_AND_PLUGIN_FLOWS.md).

Related documents: [CORE_AND_PLUGIN_FLOWS.md](CORE_AND_PLUGIN_FLOWS.md), [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md), [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md), and [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md).

## Non-Negotiable Privacy, Security & Fairness Invariants

1. **Strict vault–wallet separation**:
   - **Free Core** continues to work offline with **zero account registration** via the local 6-digit PIN encrypted vault (`src/services/privateStorage.ts`, `src/screens/profile/DataPrivacyScreen.ts`).
   - Lightweight account linking (**Google / Apple / Email**) is introduced strictly as an optional **Billing Plugin** step when a user subscribes to **NutriAI Pro**, purchases a **Credit Top-up**, or claims trial AI credits.
   - Billing and ledger servers store **only** entitlement state (plan, expiry/renewal timestamps), credit bucket balances, and receipt/ledger audit entries. They **never** receive the 6-digit PIN, vault decryption key, meal photos, body weight, meal names, or workout records.
2. **Two-Bucket Credit Wallet**:
   - **Bucket 1 — Pro Monthly Quota**: Granted per billing cycle with an active subscription; resets each cycle (does not roll over). **Always deducted first.**
   - **Bucket 2 — Purchased Top-up Credits**: One-time packs available to both Free and Pro users. **Never expire** and remain intact even if Pro is canceled. Deducted only after Bucket 1 reaches `0`.
3. **Fair AI charging & Hold → Settle / Auto-Refund**:
   - Shared Food Library vector hits (`backend/food_cache.py`) require no AI call and cost **`0 credits`**.
   - Resuming an ambiguous scan by picking 1 of 3 candidates (`confirm_food`) shares the original admitted scan and costs **`0 extra credits`**.
   - Paid AI requests use a server-side **Reserve (Hold) → Settle on validated result / Auto-Refund on failure** pattern. Timeouts, network errors, provider outages, invalid responses, or user cancellations release held credits back to the exact original bucket(s) immediately, while offline manual entry remains free.
   - Client code never supplies authoritative balances or grant flags; only verified server receipts update the central ledger.
4. **Zero data lock-in on expiry**:
   - Canceling stops future auto-renewal while preserving Pro access until the end of the paid period.
   - Failed renewals enter a **3–7 day grace period** with payment-update reminders before downgrading.
   - After expiry, **100% of historical encrypted vault records remain readable**, Core offline features stay free, and any remaining Top-up credits remain spendable.

---

## 1. Privacy Boundary: On-Device Health Vault vs. Billing Wallet Server

```mermaid
flowchart TB
  subgraph device_core["Core: On-Device (Encrypted Health Vault)"]
    free_open["Open App in Free Mode (No Account Required)"]
    app_ui["NutriAI UI & Feature Entry Points"]
    offline_feat["Free Offline Core (Diary, Meal Prep, Shared Dishes, 254 Exercises)"]
    pin_vault["6-Digit PIN Vault AES-256-GCM (src/services/privateStorage.ts)"]
    vault_backup["Encrypted Backup (.json / Future E2EE Cloud Sync)"]

    free_open --> app_ui
    app_ui --> offline_feat
    offline_feat --> pin_vault
    pin_vault --> vault_backup
  end

  subgraph billing_srv["Billing Plugin: Server-Side Wallet & Entitlements"]
    auth["Optional Account Link (Google / Apple / Email)"]
    ai_gate["Entitlement & Credit Gate (Pre-AI Authorization)"]
    wallet["Two-Bucket Wallet (Monthly Pro Quota + Top-up Credits)"]
    ledger[("Idempotent Central Credit Ledger (Balances & Receipts Only)")]
    sync_out["Cross-Device Entitlement & Balance Sync"]

    auth --> ai_gate
    ai_gate --> wallet
    wallet --> ledger
    ledger --> sync_out
  end

  subgraph pay_ext["External Payment & AI Services"]
    web_pay["Web Checkout: PromptPay QR & Cards (Stripe TH / Omise)"]
    play_pay["Android Play Store: Google Play Billing (+ RevenueCat)"]
    ai_srv["AI Backend Services (Vision, Menu OCR, Thai NLP, Live Coach)"]
  end

  app_ui -.->|"Only when buying Pro/Credits or claiming AI trial"| auth
  app_ui -.->|"Read plan status & balances"| ai_gate
  ai_gate -.->|"Dispatch authorized request (No PIN / No Vault Key)"| ai_srv
  web_pay -.->|"Signed payment webhook"| ledger
  play_pay -.->|"Verified Play receipt events"| ledger
```

---

## 2. Dual-Channel Checkout & Central Receipt Verification Flow

Web Checkout and Google Play Billing both converge on the same **Central Receipt Verifier & Idempotent Ledger** so users see one consistent plan status and credit balance across web and Android (`capacitor.config.ts`).

```mermaid
flowchart TD
  buy(["User selects NutriAI Pro or Credit Top-up Pack"]) --> linked{"Billing account linked?"}
  linked -->|"No"| link_acc["Link account via Google / Apple / Email (No PIN sent)"]
  link_acc --> where_pay
  linked -->|"Yes"| where_pay{"Purchase channel?"}

  subgraph web_flow["Channel 1: Web Checkout (~1.65% - 3.65% fee)"]
    w_pick["Select PromptPay QR (top-up / annual) or Card (recurring)"]
    w_gw["Stripe Thailand / Omise handles payment & PCI compliance"]
    w_pick --> w_gw
  end

  subgraph play_flow["Channel 2: Android Play Store (~15% fee)"]
    p_pay["Google Play Billing in-app purchase sheet"]
    p_rc["Receipt verifier (e.g. RevenueCat server events)"]
    p_pay --> p_rc
  end

  where_pay -->|"Web"| w_pick
  where_pay -->|"Android App"| p_pay

  w_gw -.->|"Signed webhook (transaction ID)"| verify["Central Receipt Verifier & Idempotency Check"]
  p_rc -.->|"Renewal / cancel / refund webhook"| verify

  verify --> ok_pay{"Valid signature & not already processed?"}
  ok_pay -->|"No / Duplicate"| skip["Ignore or reject (no double credit grant)"]
  ok_pay -->|"Yes"| grant[("Commit Pro entitlement / Credits to Central Ledger")]
  grant --> synced(["App refreshes plan status & balance on all devices"])
```

---

## 3. Two-Bucket Credit Deduction, Hold/Settle & Auto-Refund Flow

Code context for existing scan flows: `backend/food_cache.py`, `backend/food_scan_pipeline.py`, `src/screens/foodScanController.ts`, `src/services/aiFoodAnalysisAdapter.ts`.

```mermaid
flowchart TD
  start_ai(["User invokes AI feature (Photo Scan / Menu OCR / Voice / Coach)"]) --> check_lib{"Match in shared Food Library?"}
  check_lib -->|"Hit (no AI call)"| zero_hit["Return library result: 0 credits charged"]
  zero_hit --> review_out(["Core Review & Confirm Gate"])

  check_lib -->|"Miss (AI required)"| check_bal{"Combined balance sufficient?"}
  check_bal -->|"No"| ask_topup["Offer Top-up / Pro upgrade (or manual entry free)"]
  ask_topup --> manual_out(["Offline manual entry (0 credits)"])

  check_bal -->|"Yes"| hold_credit["Reserve (Hold): deduct Bucket 1 (Monthly) first, then Bucket 2 (Top-up)"]
  hold_credit --> call_ai["Dispatch AI pipeline (choice confirm_food adds 0 extra fee)"]
  call_ai --> ai_ok{"Valid AI output returned?"}

  ai_ok -->|"Timeout / error / canceled"| refund["Auto-refund exact held amounts back to source bucket(s)"]
  refund --> manual_out

  ai_ok -->|"Success"| settle["Settle charge permanently in Central Ledger"]
  settle --> review_out
```

---

## 4. Subscription Lifecycle: Renewal, Cancel, Grace Period & Device Switch

```mermaid
flowchart TD
  active(["Active NutriAI Pro Subscription"])

  subgraph s_renew_grp["Normal Renewal"]
    renew["Cycle payment confirmed (Web / Play Store)"]
    reset_q["Reset Bucket 1 monthly quota (Bucket 2 Top-up untouched)"]
    renew --> reset_q
  end

  subgraph s_cancel_grp["User Cancellation"]
    cancel["User cancels auto-renew anytime"]
    keep_until["Retain Pro & monthly quota until paid period ends"]
    cancel --> keep_until
  end

  subgraph s_fail_grp["Failed Renewal"]
    declined{"Renewal payment failed?"}
    grace["3-7 day grace period (prompt card update)"]
    declined -->|"Declined"| grace
  end

  active -.-> renew
  active -.-> cancel
  active -.-> declined

  keep_until --> downgrade["On expiry: lock Pro-only tools & set Bucket 1 to 0"]
  grace -.->|"Unpaid after grace"| downgrade
  downgrade --> safe_end(["100% vault data stays readable + Bucket 2 Top-ups preserved"])

  move_dev["New device / cleared browser"] --> restore_end(["Sign into billing account to restore Pro & credits; restore health data from encrypted backup"])
  refund_evt["Verified refund event"] -.-> adjust_end(["Reconcile grant via auditable adjustment entry in Central Ledger"])
```

---

## 5. Hybrid Package Tiers, Example Credit Rates & Payment Channels

### Package Tiers

| Tier | Target User | Included Capabilities | Expiry & Cost Behavior |
| --- | --- | --- | --- |
| **1. Free Core** | Daily self-trackers | Local 6-digit PIN vault, Thai/local food search, Quick Log, Meal Prep, Shared Dishes, 254 exercises & muscle map, Weekly Story, Plan Changed Today, optional trial AI credits on first account link | Near-zero server cost; free offline forever |
| **2. NutriAI Pro (Monthly / Annual)** | Committed daily users | 6 Special Program tools (`Mini Cut` / `Lean Bulk`, see [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md)), full 90-day Insights & 40 nutrients, automatic encrypted cloud backup, plus a **monthly AI credit quota** | Bucket 1 resets every billing cycle to bound AI provider cost |
| **3. Credit Top-up Packs** | Free users avoiding subscriptions or Pro power users | Small / medium / large credit bundles usable across AI meal scan, Menu OCR (`F02`), Voice logging (`F03`), and Live AI Coach | Bucket 2 **never expires**; survives Pro cancellation |

### Example Credit Rates (Configurable Server-Side)

| AI Feature | Example Cost | Fairness Rule |
| --- | --- | --- |
| Meal Photo Scan — Food Library Hit | **`0 credits`** | No AI call issued (`backend/food_cache.py`) |
| Meal Photo Scan — AI + 40 Nutrients | **`2–3 credits / photo`** | Picking 1 of 3 candidate dishes adds `0` extra cost; side-photo surcharge configurable |
| Restaurant Menu OCR (`F02`) | **`1 credit / scan`** | Manual text-only menu input can be lower cost or free |
| Voice Meal Logging (`F03`) | **`1 credit / parse`** | Typing fallback when mic is denied costs `0 credits` |
| Live Context-Aware AI Coach | **`1 credit / turn`** (or bundle) | Local offline Demo Coach remains free |
| Local Search / Quick Log / 254 Exercises | **Always Free** | Zero server cost per use |

### Payment Channels

| Channel | Gateway / Store | Supported Methods | Approx. Fee | Key Constraint |
| --- | --- | --- | --- | --- |
| **Web Checkout** | Stripe Thailand or Omise | **PromptPay QR** (one-time top-ups & annual plans), **Credit/Debit Cards** (recurring monthly/annual) | ~1.65% – 3.65% | Lowest fee; best initial launch for Thai users; zero card numbers touch NutriAI servers |
| **Android Play Store** | Google Play Billing (+ RevenueCat) | Play Store cards, TrueMoney Wallet, bound local methods | ~15% | Required by Play Store policy for digital goods sold inside the Play-distributed APK (`capacitor.config.ts`) |

---

## 6. Recommended 4-Phase Rollout Sequence

1. **Phase 1 — Wallet Backend & Trial Credits (No Payments Yet)**
   - Add optional lightweight account linking (Google / Apple / Email) exclusively for AI features.
   - Build the idempotent Central Ledger with `Reserve (Hold) → Settle / Auto-Refund` and server-side rate configuration.
   - Grant small free trial credits to validate UX and measure real provider AI cost per scan before finalizing pricing.
2. **Phase 2 — Web Credit Top-ups (PromptPay QR & Cards)**
   - Connect Stripe Thailand or Omise for one-time top-up bundles.
   - Launch revenue quickly with low gateway fees aligned with Thai PromptPay habits and clear in-app credit history.
3. **Phase 3 — NutriAI Pro Subscriptions (Monthly / Annual)**
   - Activate the **Two-Bucket Wallet** (monthly Bucket 1 spent before never-expiring Bucket 2).
   - Connect Pro entitlements to Special Program tools, deep 90-day Insights, and future encrypted cloud backup, plus 3–7 day grace period and easy self-cancellation.
4. **Phase 4 — Android Google Play Billing**
   - Integrate Google Play Billing (recommended with RevenueCat receipt validation) for Play Store compliance.
   - Sync Android purchases and renewals into the exact same central ledger used by Web Checkout.
