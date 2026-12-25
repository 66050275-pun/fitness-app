# NutriAI — Future Payment, Subscription & Credit Wallet Architecture Plan

Status: **Planned future architecture specification** (not yet implemented in `src/` or `backend/`). Revised 2026-12-25 against the code at v1.10.0 and the payment providers' public pages (Section 8).

This document defines the privacy-preserving monetization architecture for **NutriAI**, combining **Free Core**, **NutriAI Pro Subscriptions**, and **Credit Top-up Packs** across **Web Checkout** (PromptPay QR / cards) and **Android Google Play Billing**. It follows the Core–Plugin boundary rules in [CORE_AND_PLUGIN_FLOWS.md](CORE_AND_PLUGIN_FLOWS.md).

Related documents: [CORE_AND_PLUGIN_FLOWS.md](CORE_AND_PLUGIN_FLOWS.md), [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md), [FOOD_SCAN_BACKEND.md](FOOD_SCAN_BACKEND.md), and [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md).

> [!IMPORTANT]
> **How to read this plan**
> - **(Decided Dn)** marks a choice the owner has made. See Section 7.1.
> - **(Proposed Pn)** marks a policy that the owner has **not decided yet**. The text shows the suggested option so that the flows are complete. Section 7.2 lists them all.
> - **(Open Qn)** marks a question with no answer yet. See Section 7.3.
> - Do not write payment code for a flow while a Proposed or Open item it depends on is undecided. When the owner decides, move it to Section 7.1 and update the text in the same change.

## Non-Negotiable Privacy, Security & Fairness Invariants

1. **Strict vault–wallet separation**:
   - **Free Core** continues to work offline with **zero account registration** via the local 6-digit PIN encrypted vault (`src/services/privateStorage.ts`, `src/screens/profile/DataPrivacyScreen.ts`).
   - Lightweight account linking (**Google / Apple / Email**) is introduced strictly as an optional **Billing Plugin** step when a user subscribes to **NutriAI Pro**, purchases a **Credit Top-up**, or claims trial AI credits.
   - Billing servers store **only** what Section 1.2 lists: a billing identity (email and sign-in account ID), entitlement state, credit balances, orders and receipts, and ledger entries. They **never** receive the 6-digit PIN, vault decryption key, meal photos, body weight, meal names, or workout records.
2. **Two-Bucket Credit Wallet**:
   - **Bucket 1 — Pro Monthly Quota**: Granted **every month** while Pro is active, also on an annual plan; resets each month (does not roll over). **Always deducted first.**
   - **Bucket 2 — Purchased Top-up Credits**: One-time packs available to both Free and Pro users. **Never expire** and remain intact even if Pro is canceled (Open Q3). Deducted only after Bucket 1 reaches `0`. Each pack is kept as its own lot, oldest spent first, so the unused part of a pack is always known.
3. **Fair AI charging & Hold → Settle / Auto-Refund**:
   - Shared Food Library vector hits (`backend/food_cache.py`) require no AI call and cost **`0 credits`**.
   - Resuming an ambiguous scan by picking 1 of 3 candidates (`confirm_food`) shares the original admitted scan and costs **`0 extra credits`**, although it does make further AI calls. The scan price must cover them.
   - Paid AI requests use a server-side **Reserve (Hold) → Settle on validated result / Auto-Refund on failure** pattern. Failures on our side or the provider's (timeouts, network errors, outages, invalid responses) always release held credits back to the exact original bucket(s), while offline manual entry remains free.
   - **Canceling is not a failure (Decided D5)**: the app waits **3 seconds** before it sends a photo to the AI. Canceling within those 3 seconds costs nothing. Canceling after the photo has gone to the AI costs the full price and returns no credits, because the AI call is already paid for. The app must say so before and while it happens (Section 3.1).
   - Client code never supplies authoritative balances, prices or grant flags; only payments verified on the server update the central ledger.
4. **Zero data lock-in on expiry**:
   - Canceling stops future auto-renewal while preserving Pro access until the end of the paid period.
   - Failed card renewals enter a **3–7 day grace period** with payment-update reminders before downgrading. Plans paid with PromptPay do not renew by themselves and follow Section 4.2.
   - After expiry, **100% of historical encrypted vault records remain readable**, Core offline features stay free, including 90-day Insights and the 6 Special Program tools (Decided D1), and any remaining Top-up credits remain spendable.
5. **No money without a trace**:
   - Every grant, hold, charge, refund and adjustment is one ledger entry that is added and never edited.
   - One order can grant credits or Pro **once**, however many times its payment event arrives.
   - A verified payment is never ignored because it arrived late.

---

## 1. Privacy Boundary: On-Device Health Vault vs. Billing Wallet Server

### 1.1 Where Each Part Runs

The billing system is a **separate service, the Billing API**, and not part of the Streamlit app. It runs on **Google Cloud Run** with its own Firestore database **(Decided D3)**.

Why it cannot live in the current backend:

- The Python backend runs inside Streamlit and has no route that could receive a payment webhook. Newer Streamlit versions can add routes through `st.App`, but its documentation does not say whether that works on Streamlit Community Cloud, where the README deploys the app.
- The current scan limits (`ScanBudget` and `BrowserSession` in `backend/streamlit_transport.py`) are kept in memory and start again from zero after a restart. That is fine for a daily limit and not for money.
- The Android APK has no Streamlit bridge, but it needs the same wallet.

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

  subgraph billing_srv["Billing Plugin: Billing API (own service on Cloud Run)"]
    auth["Optional Account Link (Google / Apple / Email)"]
    orders["Orders, Webhook Receiver & Payment Reconciliation"]
    ai_gate["Entitlement & Credit Gate (Hold / Settle / Release)"]
    ledger[("Own Firestore Database: Orders, Two-Bucket Wallet & Ledger")]

    auth --> ledger
    orders --> ledger
    ai_gate --> ledger
  end

  subgraph ai_backend["AI Backend (today: Python inside Streamlit)"]
    ai_srv["Vision Pipeline; later Menu OCR, Thai NLP, Live Coach"]
  end

  subgraph pay_ext["External Payment Services"]
    web_pay["Web Checkout: PromptPay QR & Cards (Stripe TH)"]
    play_pay["Android Play Store: Google Play Billing (+ RevenueCat)"]
  end

  app_ui -.->|"Only when buying Pro/Credits or claiming AI trial"| auth
  app_ui -.->|"Read plan status & balances, open an order"| orders
  app_ui -.->|"Photo + short-lived billing token (No PIN / No Vault Key)"| ai_srv
  ai_srv -.->|"Hold before the AI call, settle or release after (no photo, no meal name)"| ai_gate
  web_pay -.->|"Signed payment webhook"| orders
  play_pay -.->|"Verified Play purchase events"| orders
```

Rules for the boundary:

- The Billing API has **its own Firestore database and its own service account**. The food library's service account must not be able to read or write the wallet, and the other way round.
- Balances change only inside a Firestore transaction together with their ledger entry.
- The app gets a short-lived billing token after sign-in and sends it with a paid AI request. The AI backend uses it once to ask the Billing API for a hold. It does not store it, and never passes the token or the account ID to the AI provider or the shared food library.
- The lasting sign-in session is stored inside the encrypted vault by Core, left out of backup files, and cleared from memory when the vault locks.
- Payment and Google sign-in pages open in their own browser tab, or in the system browser on Android, because Google blocks its sign-in page inside embedded web views. The app's CSP (`vite.config.ts`) needs only the Billing API address added to `connect-src`.
- If the Billing API is down, paid AI requests stop before the AI call. The food library and everything offline keep working.

### 1.2 What the Billing Server Stores

| Stored | Why | Never stored with it |
| --- | --- | --- |
| Random billing account ID, email, sign-in provider and that provider's account ID | Restore Pro and credits on another device, send receipts and renewal reminders | Name, profile photo, phone number, PIN |
| Payment customer ID, order ID, product, amount, status, last event time | Match a payment to one order, refunds, accounting | Card numbers or bank account numbers (the payment provider keeps them) |
| Plan, channel, start and end dates, credit lots and balances | Entitlements and the two buckets | Goals, weight, targets |
| Ledger entries: random job ID, feature type, credits, time | Show the credit history and settle disputes | Photos, meal names, nutrition, AI answers |

Feature type and time show **when** an account used AI, so the privacy text must say that this is kept.

The app and docs state today that there is no account or user database. Phase 1 must change that text in the same release that first links an account:

- `src/data/appConfig.ts` line 113 (Privacy Policy, "On-Device Data Storage")
- `src/security/vaultUI.ts` line 172 (note under the PIN screen) and `src/screens/ProfileScreen.ts` lines 321 and 339
- `src/i18n/messages.json`: the Thai and English of the lines above, and "Passphrase protected • No user cloud database"
- [PRIVACY_AUDIT.md](PRIVACY_AUDIT.md), the paragraph that starts "There is no application user database"

New wording must stay true for both groups: without a billing account nothing changes, and with one the server holds the list above and no health data.

---

## 2. Dual-Channel Checkout & Central Receipt Verification Flow

Web Checkout and Google Play Billing both converge on the same **Central Receipt Verifier & Idempotent Ledger** so users see one consistent plan status and credit balance across web and Android (`capacitor.config.ts`).

### 2.1 Choosing a Product and Channel

```mermaid
flowchart TD
  buy(["User selects NutriAI Pro or Credit Top-up Pack"]) --> linked{"Billing account linked?"}
  linked -->|"No"| link_acc["Link account via Google / Apple / Email (No PIN sent)"]
  link_acc --> has_pro
  linked -->|"Yes"| has_pro{"Buying Pro while Pro is already active?"}
  has_pro -->|"Yes, same channel"| manage["Show plan & end date: change or cancel it there; a PromptPay pass can be extended (Section 4.2)"]
  has_pro -->|"Yes, other channel"| other["No checkout: say where the plan was bought and that it is managed there"]
  has_pro -->|"No, or a Top-up"| open_order{"Unpaid order for the same product still open?"}
  open_order -->|"Yes"| reuse["Return to that order instead of opening a second one"]
  open_order -->|"No"| new_order["Billing API creates the order; the server sets product, price & account"]
  new_order --> where_pay{"Purchase channel?"}
  reuse --> where_pay

  subgraph web_flow["Channel 1: Web Checkout (fees in Section 5)"]
    w_pick{"What is being bought?"}
    w_qr["PromptPay QR: any Top-up, or a 12-month Pro pass (no auto-renewal)"]
    w_card["Card: larger Top-ups, or Pro monthly / annual (auto-renews)"]
    w_pick -->|"One-time"| w_qr
    w_pick -->|"One-time or recurring"| w_card
  end

  subgraph play_flow["Channel 2: Android Play Store (fees in Section 5)"]
    p_pay["Google Play Billing in-app purchase sheet"]
  end

  where_pay -->|"Web"| w_pick
  where_pay -->|"Android App"| p_pay

  w_qr --> pay_state(["Payment states: Section 2.2"])
  w_card --> pay_state
  p_pay --> pay_state
```

- **Same person, two channels**: the server repeats the "already Pro" check when it creates the order, because the app's copy can be old. If two Pro purchases still succeed at the same moment, Pro runs until the later end date with **one** monthly quota, and the newer purchase is flagged for a refund. **(Proposed P8)**
- **Moving from one channel to the other**: cancel on the old channel, then buy on the new one after the paid period ends.
- **Inside the Play-distributed APK** the app must not lead users to web payment, with a link, a button or wording. Credits and Pro bought on the web may be used there. Google's list of regions with other billing options does not include Thailand (checked 2026-12-24).

### 2.2 Payment States: Paid, Late, Expired, Failed

```mermaid
flowchart TD
  pending(["Order PENDING: checkout tab open"]) --> result{"What does the provider report?"}

  result -->|"Signed webhook, or our own check when the user returns"| verify["Verify signature, then read the payment from the provider's API"]
  verify --> match{"Amount, currency, product & account match the order?"}
  match -->|"No"| review["Grant nothing; alert the owner"]
  match -->|"Yes"| once{"Has this order already granted?"}
  once -->|"Yes: repeated event"| skip["Record the event; no double credit grant"]
  once -->|"No"| grant[("PAID: commit Pro entitlement / Credits + ledger entry in one transaction")]
  grant --> synced(["App refreshes plan status & balance on all devices"])

  result -->|"User came back, nothing confirmed yet"| checking["Checking-payment page: safe to close, please do not pay again"]
  checking -->|"Confirmed"| verify
  checking -->|"Still unknown after 2 minutes"| later["Message: we keep checking; the credits arrive by themselves"]
  later --> sweep["Reconciliation job asks the provider about every open order"]
  sweep --> result

  result -->|"QR or checkout page expired"| expired["EXPIRED: nothing charged; offer a new QR"]
  result -->|"Card declined or payment failed"| failed["FAILED: nothing granted; try again or use PromptPay"]
  result -->|"User closed the page"| resume["Stays PENDING until it expires; Resume payment button in the app"]

  expired -.->|"Payment confirmed late anyway"| verify
  failed -.->|"New attempt on the same order"| pending
  resume -.-> pending

  extra["Same QR paid a second time"] -.-> dup["Provider reports the extra money to the owner, not as a new order"]
  dup -.-> dup_end(["Owner returns it outside the provider, or as credits if the user prefers"])
```

| Status | Meaning | Credits / Pro |
| --- | --- | --- |
| `pending` | Order exists and the provider has not confirmed payment | None |
| `paid` | Verified with the provider | Granted once |
| `expired` | Checkout ended unpaid | None, unless the provider later confirms a payment |
| `failed` | Declined, or failed at the provider | None |
| `refunded` / `partly_refunded` | Money returned (Section 4.3) | Adjusted by a new ledger entry |

Rules:

- **Expiry (Proposed P3)**: checkout pages expire after 30 minutes, the shortest time Stripe allows (the default is 24 hours).
- **Paying on the same phone**: the user saves the QR and moves to a banking app, so NutriAI goes to the background and the vault may lock. The order lives on the server, so after unlocking the app asks for open orders and shows the result.
- **Do not depend on the return page**: the webhook is what grants. The return page only asks the Billing API to check at once. Both paths run the same code and can run at the same moment.
- **Same QR paid twice**: Stripe warns that a PromptPay QR scanned again after a successful payment can take money again. Stripe adds the extra amount to the owner's Stripe balance and notifies the owner, and it has to be returned **outside** Stripe. The checkout page says to scan only once, and the owner needs a written routine for this case. **(Proposed P3)**: the user chooses between a bank transfer and credits of the same value.
- **Order of events**: events can arrive twice or out of order. Always read the current state from the provider before changing an entitlement.
- **Google Play**: a purchase is checked with the Google Play Developer API and then acknowledged. Google refunds a purchase that is not acknowledged within three days.

---

## 3. Two-Bucket Credit Deduction, Hold/Settle & Auto-Refund Flow

Code context for existing scan flows: `backend/food_cache.py`, `backend/food_scan_pipeline.py`, `backend/streamlit_transport.py`, `src/screens/foodScanController.ts`, `src/services/aiFoodAnalysisAdapter.ts`.

### 3.1 The 3-Second Countdown Before the AI

Like a ride app that waits a moment before it books: after the user presses Scan, the app counts down 3 seconds with a Cancel button, and only then sends the photo to the AI **(Decided D5)**.

```mermaid
flowchart TD
  press(["User presses Scan (photo consent given, price shown next to the button)"]) --> count["Countdown 3-2-1 with a Cancel button & the warning; no credits held, no photo sent to the AI"]
  press -.->|"At the same time"| look{"Food Library match by fingerprint?"}
  look -.->|"Hit"| hit(["Stop the countdown & show the library result: 0 credits"])
  look -.->|"Miss"| ready

  count --> during{"What happens in the 3 seconds?"}
  during -->|"User presses Cancel"| free(["Nothing sent to the AI: 0 credits; photo stays ready"])
  during -->|"App hidden, locked, closed or offline"| stopped(["Countdown stops, nothing sent: 0 credits; user presses Scan again"])
  during -->|"3 seconds pass"| ready["Countdown over & no library match"]
  ready --> point["Point of no return: check the balance, place the hold, then send the photo to the AI"]
  point --> scan(["Section 3.2; Cancel now costs the full price"])
```

**What the app says.** `{n}` is the price from the server. The words are a draft for the owner to adjust.

| Where | Thai | English |
| --- | --- | --- |
| Next to the Scan button, before pressing | ใช้ {n} เครดิต ยกเลิกฟรีได้ภายใน 3 วินาทีหลังกดสแกน | Uses {n} credits. You can cancel for free within 3 seconds after you press Scan. |
| During the countdown | จะส่งรูปให้ AI ใน 3 วินาที ยกเลิกตอนนี้ไม่เสียเครดิต ถ้ายกเลิกหลังส่งแล้วจะไม่ได้เครดิตคืน | Sending your photo to the AI in 3 seconds. Cancel now and no credits are used. After it is sent, canceling does not return them. |
| Countdown button | ยกเลิก (ไม่เสียเครดิต) | Cancel (no credits used) |
| While the AI is working | ส่งรูปให้ AI แล้ว ถ้ายกเลิกตอนนี้จะเสีย {n} เครดิต ถ้าระบบผิดพลาด เราคืนเครดิตให้เอง | Your photo is with the AI. If you cancel now, you lose {n} credits. If something goes wrong on our side, we return them automatically. |
| Question after pressing Cancel while the AI is working | ยกเลิกการสแกนนี้ไหม AI เริ่มทำงานแล้ว คุณจะเสีย {n} เครดิตและไม่ได้ผลสแกน | Cancel this scan? The AI has already started. You will lose {n} credits and get no result. |
| Its two buttons | สแกนต่อ / ยกเลิกและเสีย {n} เครดิต | Keep scanning / Cancel and lose {n} credits |
| After canceling during the countdown | ยกเลิกแล้ว ไม่เสียเครดิต | Canceled. No credits used. |
| After canceling while the AI is working | ยกเลิกแล้ว ใช้ไป {n} เครดิต | Canceled. {n} credits used. |

Rules:

- The countdown comes only before something that will cost credits. Picking 1 of 3 dishes and the free run for missing nutrients have none.
- "Not this dish" on a library result starts a paid AI scan, so it gets its own countdown.
- **The server decides, not the app**: the AI backend marks the hold as "AI started" right before the AI request leaves. A cancel that arrives before the mark is free, even if the app already showed the warning for the time after it.

How the rule works in detail **(Decided D8)**:

- **Library during the countdown**: look up the photo's fingerprint in the food library while the 3 seconds run, so that waiting costs no extra time. A hit stops the countdown and is free. If the answer takes longer than 3 seconds, wait for it, and Cancel is still free. A phone that cannot make the fingerprint sends the photo to our server after the countdown. The server looks in the library first, and Cancel stays free until the AI request starts.
- **App hidden, locked, closed or offline during the countdown**: the countdown stops and nothing is sent. The scan does not start by itself when the user returns.
- **Several photos**: one countdown for the whole queue of up to 5 photos. Photos still waiting for their turn have not been sent, so removing them is free. Only the photo the AI is working on costs credits if it is canceled.
- **Restaurant menu photo (`F02`)**: the same countdown.

Not part of that decision:

- **Not enough credits** (technical detail): skip the countdown, look only in the library, and offer a Top-up if there is no match.
- **Voice (`F03`) and the coach**: decide when they are designed, because 3 seconds before every chat message may feel slow.

### 3.2 One Scan from the AI to Settlement

```mermaid
flowchart TD
  start_ai(["Countdown over, no library match (Section 3.1)"]) --> capacity{"AI service has room (daily limit, busy)?"}
  capacity -->|"No"| busy["Say so; hold nothing"]
  busy --> manual_out(["Offline manual entry (0 credits)"])
  capacity -->|"Yes"| check_bal{"Combined balance sufficient?"}
  check_bal -->|"No"| ask_topup["Offer Top-up / Pro upgrade (or manual entry free)"]
  ask_topup --> manual_out

  check_bal -->|"Yes"| hold_credit["Reserve (Hold): deduct Bucket 1 (Monthly) first, then Bucket 2 (Top-up)"]
  hold_credit --> call_ai["Mark the hold AI started, then send the vision request: 1 photo call"]
  call_ai --> ai_ok{"What came back?"}

  ai_ok -->|"Timeout / error / invalid answer"| refund["Auto-refund exact held amounts back to source bucket(s)"]
  refund --> manual_out
  ai_ok -->|"User cancels while the AI works, nothing has failed"| cancel_pay["Stop further AI calls & settle the full price: no credits returned"]
  cancel_pay --> manual_out

  ai_ok -->|"Clear dish"| batches["6 text-only nutrient batches"]
  batches --> settle_clear["Settle the full price in the Central Ledger"]
  ai_ok -->|"Unsure: up to 3 candidates"| settle_choice["Settle the full price when the candidates are sent"]
  settle_choice --> pick{"User picks a dish within 20 minutes?"}
  pick -->|"Yes"| confirm["confirm_food: the same 6 batches, 0 extra credits"]
  pick -->|"No"| manual_out
  confirm --> confirm_ok{"Finished?"}
  confirm_ok -->|"No"| retry["Keep the choice; try again for free"]
  retry --> confirm

  settle_clear --> complete{"All nutrient batches succeeded?"}
  confirm_ok -->|"Yes"| complete
  complete -->|"Yes"| review_out(["Core Review & Confirm Gate"])
  complete -->|"Some missing"| partial["Show the meal; offer one free run for the missing nutrients"]
  partial --> review_out
```

- **When a pick-1-of-3 scan is charged (Decided D4)**: when the candidates are sent, because the photo call has already been made. A result with three candidates is a valid answer, so it is charged even if the user picks none.
- **`confirm_food` is not free for us**: it runs `complete_food_in_batches`, six text-only AI requests. In total a scan with a choice makes the same calls as a clear one (1 photo call + 6 batches), so one price fits both. Free retries come on top, so measure how often they happen in Phase 1.
- **Free retry needs a code change**: today the server removes the stored choice before `confirm_food` calls the AI (`self.choices.pop` in `backend/streamlit_transport.py`), so a failure sends the user back to a new, paid scan. The choice must stay until its result is delivered.
- **Partly successful results (Decided D6)**: `complete_food_in_batches` returns the meal even when some nutrient batches fail, with a warning and unknown values. Calories and macros are there, so the scan costs the full price, and the user gets **one free run for the missing batches** while the result is still on the review screen. This run needs new code. If the main meal itself fails, everything is refunded.
- **Existing owner limits stay**: `MAXPLUS_DAILY_SCAN_LIMIT` (20 scans a day by default, for all users together) and the limit of 4 requests at a time are checked **before** the hold. Raise the daily limit before selling credits, or paying users are turned away.
- **A queue of up to 5 photos** makes one hold per photo when its turn comes, not one hold for all five.
- **Library results** cost 0 credits: a match, or picking 1 of 3 library dishes. They never reach this diagram.

### 3.3 User Cancel, System Failure and Lost Connection

A user cancel and a system failure are two different ledger entries with different results. The credit history shows them as "Canceled by you: {n} credits used" and "Something went wrong: {n} credits returned".

| What happens | Credits |
| --- | --- |
| **User cancels** in the 3 seconds | None used. No hold was placed |
| **User cancels** after the photo went to the AI (also by skipping or removing that photo) | The full price is used and not returned **(Decided D5)** |
| User moves to another screen of the app | Not a cancel. The scan goes on, as it does today |
| **System failure**: our error, the AI provider's error, a timeout or an invalid answer | Always a full, automatic release. The user does nothing |
| The AI request has already failed when the cancel arrives | System failure: full release |
| User cancels while a pick-1-of-3 choice or its `confirm_food` is open | Nothing more. The scan was already charged when the candidates were sent |
| App closed, locked or reloaded, or connection lost, **during** the countdown | None used. Nothing was sent **(Decided D8)** |
| App closed, locked or reloaded, or connection lost, **after** the photo went to the AI | **(Decided D8)** Not a cancel. The server finishes the scan, charges it as usual and keeps the result for 20 minutes. The user gets it on return without paying again. If the server lost the result, full release |

Holds and settlement:

| What happens | Credits |
| --- | --- |
| The AI backend stops in the middle and nobody settles | A cleanup job releases any hold older than **10 minutes** (technical setting). A scan ends after 210 seconds at most, so nothing still running is released |
| A settle request arrives twice, or after its hold was released | It changes nothing. The user is not charged |
| The result is ready but the Billing API does not answer | Show the result and repeat the settle request until the hold is released |
| A hold from last month's quota is released after the monthly reset | That part is not added to the new month's quota |

- **Keeping a result after a lost connection needs new code**: today a reload cancels the running job, and results live only in that browser session (`BrowserSession` in `backend/streamlit_transport.py`). The result may wait only in the AI backend's memory, never in the Billing API, and is deleted once it is delivered or after 20 minutes.
- **When the vault locks**, the app still clears everything on the device. It only leaves out the cancel message to the server, and asks for the result again after unlocking.

---

## 4. Subscription Lifecycle: Renewal, Cancel, Grace Period, Refunds & Account Deletion

### 4.1 Card and Google Play Subscriptions (auto-renewing)

```mermaid
flowchart TD
  active(["Active NutriAI Pro (card or Google Play)"])

  subgraph s_renew_grp["Normal Renewal"]
    renew["Cycle payment confirmed (Web / Play Store)"]
    reset_q["Extend the end date; Bucket 1 resets every month (Bucket 2 Top-up untouched)"]
    renew --> reset_q
  end

  subgraph s_cancel_grp["User Cancellation"]
    cancel["User cancels auto-renew anytime"]
    keep_until["Retain Pro & monthly quota until paid period ends"]
    cancel --> keep_until
  end

  subgraph s_fail_grp["Failed Renewal"]
    declined{"Renewal payment failed?"}
    grace["3-7 day grace period: Pro stays open, no new monthly quota (prompt payment update)"]
    declined -->|"Declined"| grace
  end

  active -.-> renew
  active -.-> cancel
  active -.-> declined

  grace -.->|"Paid during grace"| renew
  keep_until --> downgrade["On expiry: stop cloud backup sync (Open Q8) & set Bucket 1 to 0"]
  grace -.->|"Unpaid after grace"| downgrade
  downgrade --> safe_end(["100% vault data stays readable + Bucket 2 Top-ups preserved"])

  move_dev["New device / cleared browser"] --> restore_end(["Sign into billing account to restore Pro & credits; restore health data from encrypted backup"])
```

- **Google Play decides its own dates**: Play has a grace period (access stays) and then an account hold (access must stop). The Billing API copies the state that the Play Developer API reports and does not count days itself.
- **What ends with Pro**: the monthly AI quota and cloud backup sync, and nothing on the device. No screen or tool in the app is locked (Decided D1).
- **Quota during grace (Proposed P2)**: Pro stays active, cloud backup included, but the new month's credits arrive only when the payment does.

### 4.2 Pro Paid with PromptPay (no auto-renewal)

PromptPay cannot charge a customer again by itself: every payment is a new QR that the user scans. Stripe Checkout also does not offer PromptPay in subscription mode. **(Proposed P2)**: sell it as a **12-month Pro pass**, a one-time payment that simply ends, and never call it "auto-renewing". PromptPay is not offered for monthly Pro.

```mermaid
flowchart TD
  pass(["12-month Pro pass paid with PromptPay"]) --> monthly["Bucket 1 resets every month for 12 months"]
  monthly --> remind["Reminders 14 days & 3 days before the end, and on the last day (email + in-app)"]
  remind --> renew_q{"User opens Renew?"}
  renew_q -->|"Yes"| new_qr["New order & new QR (Section 2.2)"]
  new_qr --> paid{"Paid?"}
  paid -->|"Yes, before the end date"| extend["Add 12 months to the current end date; no days lost"]
  paid -->|"Yes, after the end date"| restart["12 months from the payment date"]
  extend --> monthly
  restart --> monthly
  paid -->|"No"| ends
  renew_q -->|"No"| ends["Pass ends on its date: stop cloud backup sync (Open Q8) & set Bucket 1 to 0"]
  ends --> safe_end(["Nothing is charged; vault data readable; Bucket 2 Top-ups preserved"])
```

There is no grace period for a pass, because no payment failed. Renewing later works at any time.

### 4.3 Refunds and Reversed Payments

```mermaid
flowchart TD
  ask(["Refund request, or a reversal from the bank, card network or Google Play"]) --> kind{"Who started it?"}

  kind -->|"User asks us"| what{"What was bought?"}
  what -->|"Top-up"| unused["Refund only the unused credits of that pack, at the price paid"]
  what -->|"Pro"| pro_ref["Owner decides within the refund period; Pro ends when it is refunded"]
  unused --> lock_lot["Take the unused credits out first, then send the refund"]
  pro_ref --> send_ref
  lock_lot --> send_ref{"Refund confirmed by the provider?"}
  send_ref -->|"Yes"| adjust[("Adjustment entry in the Central Ledger")]
  send_ref -->|"Failed"| undo["Put the credits or Pro back; tell the user & the owner"]

  kind -->|"Already reversed by others"| spent{"Were the credits already spent?"}
  spent -->|"No"| remove["Remove the credits of that pack"]
  spent -->|"Yes, some or all"| negative["Bucket 2 goes below 0; the next Top-up fills it first"]
  remove --> adjust
  negative --> adjust
  adjust --> done(["History shows what changed and why; Core & vault are never affected"])
```

- **(Proposed P7)** Refund on request covers **unused** credits only. For example, a 100-credit pack bought for 99 THB with 40 credits left returns 39.60 THB. Free trial credits are a pack with price 0 and are never refunded.
- **(Proposed P7)** When a payment is reversed after the credits were spent, Bucket 2 shows a minus balance. The Pro monthly quota keeps working, and Core is never locked. Quota already used in a refunded Pro month is not taken back.
- **PromptPay refunds need the user**: Stripe emails the payer to ask for the bank account number they paid from, and the refund can fail if it does not match. NutriAI never asks for or stores that number. Stripe lists a 10 THB fee per refund.
- The time limit for refund requests is open (Q5).

### 4.4 Deleting the Billing Account

Google Play requires an app with accounts to offer deletion **both in the app and on a web page**. Deleting the billing account never touches the vault, and "Delete all local data" does not delete the billing account, so each screen must point to the other one.

```mermaid
flowchart TD
  del_start(["Profile, or the public web page: Delete billing account"]) --> reauth["Sign in again to confirm it is the owner"]
  reauth --> show["Show what will be lost: Pro end date, unused credits, open orders"]
  show --> open_items{"Open order, hold or refund?"}
  open_items -->|"Yes"| wait_items["Finish or cancel these first"]
  wait_items --> show
  open_items -->|"No"| autorenew{"Auto-renewing Pro?"}
  autorenew -->|"Yes"| stop_renew["Cancel it at the provider & check that it is canceled"]
  stop_renew --> credits
  autorenew -->|"No"| credits{"Unused paid credits?"}
  credits -->|"Yes"| choose["Refund them (Section 4.3) or confirm giving them up"]
  credits -->|"No"| cooling
  choose --> cooling["7 days to change your mind; sign in to stop it"]
  cooling --> erase["Delete email, sign-in ID, balances & entitlements; sign out all devices"]
  erase --> keep[("Keep receipts & ledger entries under a random number, without email, for as long as accounting needs")]
  keep --> del_end(["Vault, diary & offline Core stay on the device"])
```

- The 7-day wait, and the choice between a refund and giving up unused paid credits, are **decided (D7)**. How a refund is calculated is still Proposed P7.
- If the provider cannot confirm that auto-renewal has stopped, do not delete yet. Otherwise the user could be charged with no account left to manage it.
- The payment provider keeps its own records. The deletion page says so.
- The cloud backup of a Pro user needs its own step here once it exists (Open Q8).
- How long receipts must be kept is open (Q4).

---

## 5. Hybrid Package Tiers, Example Credit Rates & Payment Channels

### Package Tiers

| Tier | Target User | Included Capabilities | Expiry & Cost Behavior |
| --- | --- | --- | --- |
| **1. Free Core** | Daily self-trackers | Local 6-digit PIN vault, Thai/local food search, Quick Log, Meal Prep, Shared Dishes, 254 exercises & muscle map, Weekly Story, Plan Changed Today, full 90-day Insights & 40 nutrients, 6 Special Program tools (`Mini Cut` / `Lean Bulk`, see [SPECIAL_PROGRAM_MENU.md](SPECIAL_PROGRAM_MENU.md)) (**Decided D1**), optional trial AI credits on first account link | Near-zero server cost; free offline forever |
| **2. NutriAI Pro (Monthly / Annual)** | Committed daily users | Everything in Free Core, plus a **monthly AI credit quota** and **automatic encrypted cloud backup** (not built yet). Both run through a server, so access can really be controlled | Bucket 1 resets every month to bound AI provider cost |
| **3. Credit Top-up Packs** | Free users avoiding subscriptions or Pro power users | Small / medium / large credit bundles usable across AI meal scan, Menu OCR (`F02`), Voice logging (`F03`), and Live AI Coach | Bucket 2 **never expires** (Open Q3); survives Pro cancellation |

### Example Credit Rates (Configurable Server-Side)

| AI Feature | Example Cost | Fairness Rule |
| --- | --- | --- |
| Meal Photo Scan — Food Library Hit | **`0 credits`** | No AI call issued (`backend/food_cache.py`) |
| Meal Photo Scan — AI + 40 Nutrients | **`2–3 credits / photo`** | Covers the photo call and all 6 nutrient batches; picking 1 of 3 candidate dishes adds `0` extra cost; side-photo surcharge configurable |
| Restaurant Menu OCR (`F02`) | **`1 credit / scan`** | Manual text-only menu input can be lower cost or free |
| Voice Meal Logging (`F03`) | **`1 credit / parse`** | Typing fallback when mic is denied costs `0 credits` |
| Live Context-Aware AI Coach | **`1 credit / turn`** (or bundle) | Local offline Demo Coach remains free |
| Local Search / Quick Log / 254 Exercises | **Always Free** | Zero server cost per use |

### Payment Channels

Fees were read on the providers' public pages on 2026-12-25. Check them again before each phase, including whether VAT is added to the fee.

| Channel | Gateway / Store | Supported Methods | Fee | Key Constraint |
| --- | --- | --- | --- | --- |
| **Web Checkout** | **Stripe Thailand** (Decided D2) | **PromptPay QR** (one-time Top-ups & 12-month Pro pass) | **1.65%** | Minimum 10 THB; no auto-renewal; refund 10 THB each |
| | | **Thai cards** (one-time & auto-renewing Pro) | **3.65% + 10 THB** per payment, plus **0.7%** Stripe Billing on subscriptions | The fixed 10 THB makes small card payments expensive |
| | | **Foreign cards** | **4.75% + 10 THB**, plus 2% if currency is converted | A dispute costs 500 THB |
| **Android Play Store** | Google Play Billing (+ RevenueCat) | Play Store payment methods | **15%** today on auto-renewing subscriptions, and on the first 1M USD a year for developers enrolled in the 15% tier | Required by Play policy for digital goods sold inside the Play-distributed APK (`capacitor.config.ts`) |

Omise was not chosen because PromptPay payments cannot be refunded through it, so every refund would be a manual bank transfer. Stripe Thailand accepts accounts of individuals as well as companies.

Google has announced a new fee model: 10% for subscriptions and a different rate for other purchases, plus a separate billing fee. It reaches the countries not named earlier, which includes Thailand, by 30 September 2027. The billing fee for Thailand has not been announced, so check again in Phase 4.

What the fees do to a price:

| Price | PromptPay | Thai card, one-time | Thai card, Pro renewal (+0.7%) | Google Play (15%) |
| --- | --- | --- | --- | --- |
| 39 THB | 0.64 (1.7%) | 11.42 (**29.3%**) | 11.70 (30.0%) | 5.85 |
| 99 THB | 1.63 | 13.61 (13.8%) | 14.31 (14.5%) | 14.85 |
| 299 THB | 4.93 | 20.91 (7.0%) | 23.01 (7.7%) | 44.85 |
| 990 THB | 16.34 | 46.14 (4.7%) | 53.07 (5.4%) | 148.50 |

The prices are examples, not proposals. **(Proposed P9)**: Top-up packs **under 100 THB take PromptPay only**. Below about 90 THB a card costs more than Google Play.

---

## 6. Recommended 4-Phase Rollout Sequence

1. **Phase 1 — Billing API, Wallet & Trial Credits (No Payments Yet)**
   - Build the **Billing API** as its own service first (Section 1.1): sign-in, wallet transactions, `Reserve (Hold) → Settle / Auto-Refund`, the cleanup job for old holds and server-side rate configuration. Nothing else in this plan can start without it.
   - Add optional lightweight account linking (Google / Apple / Email) exclusively for AI features, together with **account deletion** (Section 4.4) and the corrected privacy text (Section 1.2) in the same release.
   - Add the 3-second countdown, its warnings in Thai and English, and the separate handling of user cancel and system failure (Sections 3.1 and 3.3).
   - Keep the pick-1-of-3 choice until its result is delivered, and add the free run for missing nutrients (Section 3.2).
   - Grant small free trial credits to validate UX and measure real provider AI cost per scan, including free retries, before finalizing pricing.
2. **Phase 2 — Web Credit Top-ups (PromptPay QR, then Cards)**
   - Connect Stripe Thailand (Decided D2) for one-time Top-up bundles, PromptPay first.
   - Ship all payment states from Section 2.2, the reconciliation job, refunds from Section 4.3 and a clear in-app credit history before the first real sale.
   - Test in Stripe's sandbox: paid, declined, expired, closed page, late webhook, the same webhook twice, wrong amount and refund.
3. **Phase 3 — NutriAI Pro Subscriptions (Monthly / Annual)**
   - Activate the **Two-Bucket Wallet** (monthly Bucket 1 spent before never-expiring Bucket 2).
   - Connect the Pro entitlement to the monthly AI quota and automatic encrypted cloud backup. Insights and Special Program get no Pro check (Decided D1).
   - Cloud backup does not exist yet (only manual export of an encrypted `.json` file), so build it before or together with this phase. Without it, Pro sells only the AI quota.
   - Add the 3–7 day grace period for cards, the 12-month PromptPay pass with its reminders, and easy self-cancellation.
4. **Phase 4 — Android Google Play Billing**
   - First give the AI backend a normal HTTPS transport, because the APK cannot use the Streamlit bridge.
   - Integrate Google Play Billing (recommended with RevenueCat receipt validation) for Play Store compliance, with the "already Pro on the other channel" check from Section 2.1.
   - Sync Android purchases and renewals into the exact same central ledger used by Web Checkout, and read the current fees and payment policy again.

---

## 7. Decisions

### 7.1 Decided by the Owner

| # | Decision | What it means here | Date |
| --- | --- | --- | --- |
| **D1** (was Q1) | 90-day Insights and the 6 Special Program tools stay free for everyone, existing and new users | Pro sells the monthly AI quota and automatic encrypted cloud backup. Neither feature gets a Pro check or a lock | 2026-12-25 |
| **D2** (was part of P9) | Stripe is the payment gateway for web checkout | One gateway to build and test. This records the choice only: opening and connecting a Stripe account is a separate step for the owner | 2026-12-25 |
| **D3** (was P1) | The billing system is its own service on Google Cloud Run with its own Firestore database | Nothing about money runs inside Streamlit. Setting up the service is a separate step | 2026-12-25 |
| **D4** (was P4) | A pick-1-of-3 scan is charged when the candidates are sent | `confirm_food` can be retried for free if it fails | 2026-12-25 |
| **D5** (was P5, changed by the owner) | The app waits 3 seconds before the photo goes to the AI. Cancel in time: no credits used. Cancel after that: no credits returned | The app shows a warning. System failures still return credits automatically. There are no free cancellations per day | 2026-12-25 |
| **D6** (was P6) | A result with missing nutrient batches costs the full price and includes one free run for the missing part | Applies only when the main meal succeeded | 2026-12-25 |
| **D7** (was P10) | Deleting the billing account waits 7 days. Unused paid credits are refunded or given up, as the user chooses | Section 4.4 | 2026-12-25 |
| **D8** (was the rest of P5) | Details of the 3-second step: the library is searched during the countdown and a match is free; nothing is sent if the app is hidden or closed; after a lost connection the scan is charged and its result waits 20 minutes; one countdown per photo queue; menu photos use the same countdown | Sections 3.1 and 3.3 | 2026-12-25 |

### 7.2 Proposed, Waiting for the Owner

Every choice needed before Phase 1 is made. None of the following is decided, and the flows above show the suggestion.

| # | Question | Suggestion | Main alternative | Needed before |
| --- | --- | --- | --- | --- |
| **P2** | Annual Pro with PromptPay | 12-month pass, reminders at 14 and 3 days and on the last day, no auto-renewal. For cards: no new quota during grace | Stripe subscription that sends an invoice the user pays by QR each year | Phase 3 |
| **P3** | Unpaid and double payments | Checkout expires after 30 minutes; the user chooses transfer or credits for money paid twice | Longer expiry, up to 24 hours | Phase 2 |
| **P7** | Refund after credits were spent | On request: unused credits only. Reversed by others: Bucket 2 goes below 0 | No minus balance; accept the loss | Phase 2 |
| **P8** | Pro on two channels | Block the second purchase. If both succeed: later end date, one quota, refund the newer one | Add the two periods together | Phase 3 (and 4) |
| **P9** | Payment methods for small packs | PromptPay only for packs under 100 THB | A minimum pack price, so that cards work for every pack | Phase 2 |

### 7.3 Open Questions

| # | Question | What we know | Recommendation |
| --- | --- | --- | --- |
| **Q2** | If a new Pro tool is added later that runs on the device, how is it locked? | Nothing in Pro runs only on the device now (D1). The repository is public, so anyone who edits the code can open an on-device lock. Only what goes through a server can be really controlled | Keep Pro on the server side. If an on-device Pro tool is ever added, use a simple lock, accept that some people will open it, and never require internet to read one's own data |
| **Q3** | May credits really never expire, and does a licence or special treatment apply? | Stripe lists seller-kept credits as something that "may be subject to limits". The Bank of Thailand pages we read do not settle whether credits usable only in one app fall under the e-money rules | Before Phase 2, ask Stripe support and the Bank of Thailand (or a lawyer) in writing. Until then, do not promise "never expire" in the app |
| **Q4** | Tax and records | The Revenue Department says a business with income over 1.8 million THB a year must apply for VAT registration within 30 days of passing it. We found no official answer on whether VAT counts when credits are sold or when they are used, or how long these receipts must be kept | Ask an accountant before Phase 2 |
| **Q5** | Refund period and wording of the terms | No official source checked | Have the refund terms reviewed before Phase 2. The flows work with any period |
| **Q6** | Prices, pack sizes and number of trial credits | The real AI cost per scan has not been measured | Prices and packs: decide after Phase 1 has measured it, free retries included. Trial credits: pick a small number before Phase 1 gives out the first ones, and keep it changeable on the server |
| **Q7** | Google Play in Thailand in Phase 4 | 15% today; new model by 30 September 2027; Thailand is not on the list of regions with other billing options | Read the fee and payment policy pages again when Phase 4 starts |
| **Q8** | What happens to the last cloud backup when Pro ends, or when the billing account is deleted? | Cloud backup is now half of what Pro sells, and it is not designed yet. The copy on the device is never affected | When Pro ends, stop new uploads and keep the last backup downloadable for at least 90 days, with a reminder before it is deleted. When the account is deleted, offer the download first and then delete the backup too. Decide before Phase 3 |

---

## 8. Sources

Read on 2026-12-25 (a few were saved copies, up to two weeks old). Fees and policies change, so read them again before each phase.

- Stripe PromptPay (single use, limits, refunds, repeated payments): https://docs.stripe.com/payments/promptpay
- Stripe PromptPay in Checkout (no subscription mode): https://docs.stripe.com/payments/promptpay/accept-a-payment
- Stripe Checkout fulfillment and session expiry: https://docs.stripe.com/checkout/fulfillment and https://docs.stripe.com/payments/checkout/managing-limited-inventory
- Stripe fees in Thailand: https://stripe.com/th/payments/pricing and https://stripe.com/th/billing/subscriptions/pricing
- Stripe account types in Thailand: https://support.stripe.com/questions/what-information-is-required-to-open-a-stripe-account-in-thailand
- Stripe restricted businesses (stored value and credits): https://stripe.com/legal/restricted-businesses
- Omise PromptPay (no refunds, why it was not chosen): https://docs.omise.co/promptpay/thailand
- Google Play service fees and the new model: https://support.google.com/googleplay/android-developer/answer/112622 and https://android-developers.googleblog.com/2026/03/a-new-era-for-choice-and-openness.html
- Google Play payments policy and regions with other billing options: https://support.google.com/googleplay/android-developer/answer/9858738 and https://support.google.com/googleplay/android-developer/answer/13821247
- Google Play subscriptions (grace period, account hold, acknowledgement): https://developer.android.com/google/play/billing/lifecycle/subscriptions
- Google Play account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Google sign-in in embedded web views: https://developers.googleblog.com/en/upcoming-security-changes-to-googles-oauth-20-authorization-endpoint-in-embedded-webviews/
- Streamlit `st.App`: https://docs.streamlit.io/develop/api-reference/server/st.app
- Bank of Thailand, Payment Systems Act questions: https://www.bot.or.th/th/our-roles/payment-systems/payment-act-oversight/payment-faq0.html
- Revenue Department, VAT registration: https://rd.go.th/7061.html
