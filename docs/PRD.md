# Product Requirements Document (`docs/PRD.md`) — Tingi Demo v1

## 1. Executive Summary & Product Thesis
**Tingi** is a Philippine MSME **Prepaid "Sachet" AI Agent Platform**. Instead of forcing micro and small businesses into ₱1,500–₱5,000/month recurring subscriptions or open-ended AI chatboxes, Tingi sells telco-style prepaid AI promos (**₱50 for 24 hours with 60 Credits** via GCash, Maya, or QR Ph). `AiAccountant50` exposes a unified **1-Click Multi-Document Bookkeeping Agent** (`run-bookkeeping`), while `AiSocMed50` and `AiPayroll50` expose **3 structured Action Cards** each, all following one consistent workflow:

`Upload (or Select Chained Workspace) -> Upfront Credit Preview -> AI Extraction + Deterministic Math -> Review/Edit Table (0 Credits) -> Export (0 Credits Forever)`

---

## 2. Target Personas (Philippine MSMEs)

| Persona | Typical Business | Episodic Trigger ("Sachet Moment") | Primary Agent |
| :--- | :--- | :--- | :--- |
| **Ate Bea** | Online Shopee/TikTok Seller (1–3 helpers) | 13th/28th pre-payday content blitz + weekly BIR/supplier receipt sorting | `AiSocMed50` + `AiAccountant50` |
| **Kuya Marco** | Carinderia / Food Stall / Sari-sari Owner | Sunday night crumpled thermal receipt + GCash cashflow tally | `AiAccountant50` |
| **Doc / Ma'am Liza** | Small Dental Clinic / Salon / Contractor (5–20 staff) | *Akinse* (15th) & *Katapusan* (30th) biometric DTR & payslip run | `AiPayroll50` |

---

## 3. 1-Minute Free Business Profile Onboarding (0 Credits)
Immediately after first login (Supabase Email OTP or Google OAuth), users without a `business_profiles` row are routed to a 3-step, 0-credit onboarding wizard:

1. **Step 1 — Business Identity:** `business_name` (required), `tin` (optional 12-digit + branch code, e.g., `123-456-789-000`), `industry` (`retail_sarisari` | `food_beverage` | `online_seller` | `clinic_salon` | `services_contractor` | `other`).
2. **Step 2 — Tax & Payroll Defaults:**
   - `tax_regime`: `VAT_12` (12% VAT-Registered) | `NON_VAT_8` (Non-VAT 8% Flat Income Tax) | `NON_VAT_PERCENTAGE` (Non-VAT Graduated + 3% Percentage Tax).
   - `pay_frequency`: `SEMI_MONTHLY` (15th/30th default) | `WEEKLY` | `MONTHLY`.
   - `statutory_split_mode`: `HALF_ON_15TH_30TH` (default for semi-monthly) | `FULL_ON_30TH`.
   - `timezone`: locked to `Asia/Manila` (`UTC+8`).
3. **Step 3 — Social Brand Voice:** `brand_voice` (`TAGLISH_FRIENDLY` | `ENGLISH_PROFESSIONAL` | `TAGALOG_WARM`), `target_audience` (short phrase, max 160 chars), `primary_platform` (`FACEBOOK` | `TIKTOK` | `INSTAGRAM`).

Profile edits remain **0 Credits** anytime via Settings. Additionally, `business_profiles` stores cumulative bookkeeping rollforward totals (`ytd_gross_sales_centavos`, `ytd_expenses_centavos`, `ytd_net_income_centavos`), ending balances (Cash, Bank, E-Wallet, AR, AP), `last_closed_period`, `vat_threshold_alert`, and `carried_forward_balances`, which are updated automatically after each Bookkeeping Agent run (and editable at 0 credits).

---

## 4. Prepaid Sachet Wallet Economics & Rules

| Promo Code | `agent_code` | Price | Included Credits | Validity Window | Stacking & Deduction Order |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `AiAccountant50` | `accountant` | ₱50 (`5000` centavos) | `60` | `24 hours` from PayMongo `paid` timestamp | **FIFO (`expires_at ASC`)** across active buckets for `accountant` |
| `AiSocMed50` | `socmed` | ₱50 (`5000` centavos) | `60` | `24 hours` from PayMongo `paid` timestamp | **FIFO (`expires_at ASC`)** across active buckets for `socmed` |
| `AiPayroll50` | `payroll` | ₱50 (`5000` centavos) | `60` | `24 hours` from PayMongo `paid` timestamp | **FIFO (`expires_at ASC`)** across active buckets for `payroll` |

### Wallet Invariants
- **Agent-Scoped:** Credits purchased under `AiAccountant50` cannot run `AiPayroll50` cards.
- **Stackable Mid-Day:** Buying a second ₱50 sachet before the first expires creates a second `user_promos` bucket; active balance equals `SUM(credits_remaining)` where `expires_at > NOW()`. Expiring credits are always consumed first (FIFO).
- **No Cash Refunds:** Once a sachet payment settles, ₱50 is non-refundable cash; however, failed/unreadable AI items are **automatically refunded in credits** to the originating bucket (with `+15 min` grace if the bucket expired mid-run).

---

## 5. Functional Specifications: The 3-Agent Power Trio

### 5.1 `AiAccountant50` (`agent_code: 'accountant'`) — Unified Bookkeeping Agent
- **Primary Workflow — `run-bookkeeping` (`1 cr / image`, `1 cr / PDF page`, `1 cr / 100 CSV rows` rounded up):**
  - *Inputs:* Categorized 11-item Philippine MSME document checklist (`SALES_SERVICE_INVOICE`, `OFFICIAL_COLLECTION_RECEIPT`, `POS_Z_READING`, `MARKETPLACE_PAYOUT`, `SUPPLIER_BILL_INVOICE`, `EXPENSE_RECEIPT`, `UTILITY_RENT_TELECOM`, `PAYROLL_STATUTORY_PROOF`, `BANK_EWALLET_STATEMENT`, `INVENTORY_FIXED_ASSET`, `PRIOR_TAX_OPENING_BALANCE`), with optional `period_start`, `period_end`, and `opening_balances` (defaulting from `business_profiles.carried_forward_balances`). Supports up to `30` files per batch (`<= 10 MB` per file, `<= 15` total PDF pages, `<= 1,000` CSV rows per file; `.heic`/`.svg`/encrypted PDFs rejected). Includes a 1-click 7-file PH MSME sample bundle (`sample-fixtures.ts`).
  - *Processing:* Deterministic CSV parsing + Vision/PDF extraction via `gemini-2.5-flash` (`<untrusted_document>` isolation, `BookkeepingDocumentSchema`). Deterministic TypeScript engine (`bookkeeping.ts` & `vat-pnl.ts`) validates VAT/gross math (`±1` centavo), tags duplicate fingerprints, maps entries across **30 Philippine MSME Chart of Accounts codes (`1010`–`7010`)** into 5 balanced Special & General Journals (`CASH_RECEIPTS`, `CASH_DISBURSEMENTS`, `SALES`, `PURCHASES`, `GENERAL`), applies RA 11976 Input VAT disallowance on supplementary receipts, generates period-end `ADJ-TAX` provisions (`VAT_12` graduated, `NON_VAT_8` 8% over `₱250,000`, `NON_VAT_PERCENTAGE` 3% + graduated), verifies Unadjusted & Adjusted Trial Balance equilibrium (`Debits === Credits`), computes Income Statement / Balance Sheet / Cash Flow, reconciles Bank/E-Wallet lines (`±3` days or reference match), and evaluates the `₱3,000,000` YTD VAT threshold.
  - *Deliverables & Acceptance Criteria:* Renders 6+1 deliverables across 7 mobile-first tabs (`deliverable-tab-executive`, `deliverable-tab-journals`, `deliverable-tab-ledger`, `deliverable-tab-statements`, `deliverable-tab-recon`, `deliverable-tab-tax`, `deliverable-tab-entries`), rolls cumulative metrics onto `business_profiles` atomically via `apply_bookkeeping_profile_rollforward`, supports 0-credit inline edits (`PATCH /api/workspaces/[id]/rows`) with live deliverables recomputation, and exports formula-sanitized `.csv`, 8-sheet `.xlsx`, and 3-page A4 `.pdf` at **0 Credits forever**. *(See `docs/BOOKKEEPING_AGENT_SPEC.md` for full 1:1 rules.)*
  - *Backward Compatibility:* Legacy routes `scan-receipts`, `reconcile-ledger`, and `generate-pnl` remain preserved server-side for existing `receipt_rows` workspaces and security tests.

### 5.2 `AiSocMed50` (`agent_code: 'socmed'`)
- **Card 1 — `product-7day-posts` (`5 cr / run`):**
  - *Inputs:* `1–5` product photos (`.jpg`, `.png`, `.webp`) + product name, price (₱), and promo note (max `500` chars) + Business Profile brand voice.
  - *Processing:* Vision step extracts product attributes; text step generates 7 days (`Day 1`..`Day 7`) across FB/IG/TikTok with Taglish caption, English caption, 3-second video hook, hashtags, and CTA.
  - *Acceptance Criteria:* All 7 rows render in 0-credit editable table and persist to `workspace_sessions` for Cards 2 & 3.
- **Card 2 — `promo-ad-hooks` (`2 cr / run`):**
  - *Inputs:* Chained Card 1 product context (or fresh short brief) + promo mechanic (*Buy 1 Take 1*, *Payday Sale*, *Free SF*).
  - *Processing:* Generates 5 distinct ad angles (`awareness`, `urgency`, `social_proof`, `bundle`, `objection_handler`) with headline, primary body, and hook.
- **Card 3 — `campaign-30day-calendar` (`2 cr / run`):**
  - *Inputs:* Start date (`Asia/Manila`), optional chained Cards 1–2 themes, and promo focus.
  - *Processing:* Generates a 30-day calendar explicitly anchored to Philippine **15th (*Akinse*), 30th (*Katapusan*), Sweldo Eve (14th/29th)**, and local retail moments.
  - *Acceptance Criteria:* Generating the 30-day plan costs `2 cr`; exporting the calendar (or Cards 1/2) to `.csv`/`.xlsx` costs **0 Credits**.

### 5.3 `AiPayroll50` (`agent_code: 'payroll'`)
- **Card 1 — `scan-dtr` (`2 cr / page` or `1 cr / 100 CSV rows`):**
  - *Inputs:* DTR logbook photos / biometrics PDF (`max 15 pages`) or biometrics CSV (`max 1,000 rows`).
  - *Processing:* Extracts `employee_name_raw`, `work_date`, `time_in`, `time_out`, `break_minutes`. Overnight shifts (`time_out < time_in`, e.g., `22:00 -> 06:00`) compute `480 mins` + Night Differential overlap; missing `time_out` punches flag `needs_review`.
- **Card 2 — `compute-payroll` (`5 cr / run`, hard cap `25 employees`):**
  - *Inputs:* Verified workspace `dtr_rows` (or manual/CSV hours) + employee roster (`daily_rate_centavos`, `is_minimum_wage_earner`, `apply_statutory_deductions`, `payout_account`).
  - *Guardrail:* Returns `422 UNRESOLVED_DTR_FLAGS` (0 credits charged) if any chained `dtr_rows` still have `needs_review = true`.
  - *Processing:* Deterministic `ph-payroll.ts` computes regular pay, tardiness/undertime deductions, OT (`1.25x`), ND (`+10%`), Special/Rest (`1.30x`), Regular Holiday (`2.00x`), SSS, PhilHealth, Pag-IBIG, and BIR TRAIN/MWE withholding tax.
- **Card 3 — `generate-payslips` (`1 cr / employee`, max `25 employees`):**
  - *Inputs:* Finalized `payroll_runs` ID.
  - *Processing:* Renders 2-up A4 printable PDF payslips (`@react-pdf/renderer`), Taglish SMS/Messenger breakdown text, and Bank/GCash bulk disbursement CSV. Re-downloading previously generated payslips costs **0 Credits**.

---

## 6. Edge-Case Rules Matrix

| Scenario | Required System & UX Behavior |
| :--- | :--- |
| **Insufficient credits upfront or mid-batch** | Block before AI runs with `402 INSUFFICIENT_CREDITS` (`{ required, available, agent_code }`); preserve uploaded files in workspace; open `"Top Up ₱50"` modal; resume seamlessly after payment. |
| **Partial batch OCR failure** | Commit valid items and immediately refund unreadable/corrupted items via `complete_partial_job()`; show toast: `"4/5 receipts saved. 1 unreadable — 1 credit refunded."` |
| **Promo expires (`expires_at <= NOW()`)** | Block new AI runs with `403 PROMO_EXPIRED`. Keep all existing workspace tables editable and all `.csv`/`.xlsx`/`.pdf` exports **0 Credits forever**. |
| **Promo expires while job is in-flight** | Reservation timestamp governs validity (`commit_job` succeeds). Any partial/full refund restores credits and extends that bucket's `expires_at` by `+15 minutes` grace. |
| **Duplicate document uploaded** | Flag `duplicate_suspect = true` with human-readable `"Possible duplicate"` badge and exclude from books/P&L totals unless user explicitly toggles `"Include anyway"` (0 credits). |
| **Encrypted PDF or batch caps exceeded** | Reject client-side and server-side (`422 ENCRYPTED_PDF_UNSUPPORTED` / `413 BATCH_LIMIT_EXCEEDED`: `> 30` files, `> 15` total PDF pages, `> 1,000` CSV rows, `> 10 MB`/file; `415 INVALID_FILE_TYPE` on `.heic`/`.svg`) before reserving any credits. |
| **RA 11976 Supplementary Receipt for VAT Expense** | Under `VAT_12`, disallow Input VAT (`1300`) claim on supplementary `OR`/`CR`/`AR` receipts, capitalize into expense, and display RA 11976 compliance advisory in Deliverables & PDF/XLSX. |
| **Non-VAT ₱3,000,000 YTD Sales Threshold Crossed** | Set `vat_threshold_alert = true` on `business_profiles` when cumulative YTD gross sales reach `300,000,000` centavos (`₱3,000,000`) under `NON_VAT_8` or `NON_VAT_PERCENTAGE`, surfacing mandatory VAT registration alert on Deliverables & `/onboarding` Profile Summary. |

---

## 7. Explicit Demo v1 Non-Goals
- No open-ended conversational AI chatbox.
- No direct BIR eFPS/eBIRForms API filing or certified CPA sign-off.
- No live OpenBanking / GCash / BPI OAuth transaction auto-sync.
- No multi-seat team RBAC, approvals, or branch permissions (1 owner account = 1 business profile).
- No cross-agent credit sharing or cash withdrawals of unused sachet credits.
- No native iOS/Android binaries (mobile-first responsive web app only).
