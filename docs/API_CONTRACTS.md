# API Contracts & Error Registry (`docs/API_CONTRACTS.md`)

All Route Handlers under `src/app/api/**` validate inputs via **Zod**, authenticate via `@supabase/ssr` (`getUser()`) unless explicitly noted (PayMongo Webhook & Vercel Cron), and emit a single standardized JSON error envelope:

```json
{
  "error": {
    "code": "INSUFFICIENT_CREDITS",
    "message": "You need 5 credits for Scan Receipts, but only have 2 left.",
    "details": { "required": 5, "available": 2, "agent_code": "accountant" },
    "retryable": false
  }
}
```

---

## 1. Standard Error Code Registry

| Error Code | HTTP | Frontend UI Action Triggered |
| :--- | :---: | :--- |
| `UNAUTHORIZED` | `401` | Redirect to `/login` (or reject forged PayMongo/Cron signature) |
| `INSUFFICIENT_CREDITS` | `402` | Open PayMongo `"Top Up ₱50"` Modal preserving queued files (`{ required, available, agent_code }`) |
| `PROMO_EXPIRED` | `403` | Open `"Promo Expired — Renew ₱50"` Modal; keep existing tables editable/exportable |
| `FORBIDDEN` | `403` | Show access denied toast (workspace/artifact ownership mismatch) |
| `IDEMPOTENCY_CONFLICT` | `409` | Reuse existing `agent_job` result or notify user a run with this key is active |
| `BATCH_LIMIT_EXCEEDED` | `413` | Highlight exceeded file/page/row cap (`30` files / `15` PDF pages / `1000` CSV rows / `25` staff / `10 MB` per file) |
| `INVALID_FILE_TYPE` | `415` | Reject `.heic` / `.svg` / spoofed magic bytes with actionable file message |
| `ENCRYPTED_PDF_UNSUPPORTED` | `422` | Show instructions to print/save unlocked PDF before uploading |
| `UNRESOLVED_DTR_FLAGS` | `422` | Block Payroll Card 2 with banner listing `{ unresolved_row_ids }` to fix at 0 credits |
| `PROFILE_INCOMPLETE` | `428` | Redirect/modal to complete 1-minute Business Profile onboarding (0 credits) |
| `RATE_LIMITED` | `429` | Backoff timer on `/api/payments/reconcile` or burst endpoints |
| `AI_PROVIDER_UNAVAILABLE` | `503` | Confirm 100% credit refund (`refund_job`) and offer `"Retry"` button |

---

## 2. Profile, Wallet & Upload Endpoints

### `GET /api/profile` & `POST /api/profile` (0 Credits)
- **Auth:** Required (`supabase.auth.getUser()`).
- **`POST` Request:** `{ business_name: string, tin?: string | null, industry: string, tax_regime: 'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE', pay_frequency: 'SEMI_MONTHLY' | 'WEEKLY' | 'MONTHLY', statutory_split_mode: 'HALF_ON_15TH_30TH' | 'FULL_ON_30TH', brand_voice: 'TAGLISH_FRIENDLY' | 'ENGLISH_PROFESSIONAL' | 'TAGALOG_WARM', target_audience: string, primary_platform: 'FACEBOOK' | 'TIKTOK' | 'INSTAGRAM' }` plus optional cumulative/opening balance fields (`ytd_gross_sales_centavos`, `ytd_expenses_centavos`, `ytd_net_income_centavos`, `cash_on_hand_centavos`, `bank_balance_centavos`, `ewallet_balance_centavos`, `ar_balance_centavos`, `ap_balance_centavos`, `last_closed_period`, `carried_forward_balances`). *(Omitted rollforward fields preserve existing DB totals on conflict.)*
- **Response (`200`):** `{ profile: BusinessProfile, user }` (where `BusinessProfile` includes all 12 rollforward columns: `ytd_gross_sales_centavos`, `ytd_expenses_centavos`, `ytd_net_income_centavos`, `cash_on_hand_centavos`, `bank_balance_centavos`, `ewallet_balance_centavos`, `ar_balance_centavos`, `ap_balance_centavos`, `last_closed_period`, `carried_forward_balances`, `vat_threshold_alert`, `last_bookkeeping_run_id`).

### `GET /api/wallet` (0 Credits)
- **Auth:** Required.
- **Response (`200`):**
```json
{
  "balances": { "accountant": 60, "socmed": 0, "payroll": 42 },
  "active_buckets": [
    {
      "id": "uuid",
      "agent_code": "accountant",
      "promo_code": "AiAccountant50",
      "credits_remaining": 60,
      "credits_total": 60,
      "expires_at": "2026-11-30T16:00:00.000Z",
      "seconds_remaining": 86340
    }
  ],
  "recent_ledger": [
    { "id": 101, "agent_code": "accountant", "entry_type": "CREDIT_GRANT", "delta_credits": 60, "created_at": "..." }
  ]
}
```

### `POST /api/uploads/sign` (0 Credits)
- **Auth:** Required.
- **Request:**
```json
{
  "workspace_id": "uuid (optional — creates new workspace_sessions if omitted)",
  "agent_code": "accountant | socmed | payroll",
  "files": [
    { "filename": "sm_receipt.jpg", "mime_type": "image/jpeg", "byte_size": 384200, "page_count": 1, "sha256": "64-hex-chars" }
  ]
}
```
- **Server Checks:** Enforces `1..30` files per batch (`413 BATCH_LIMIT_EXCEEDED`), `<= 15` total PDF pages across the batch (`413 BATCH_LIMIT_EXCEEDED`), `<= 10 MB` per file (`413 BATCH_LIMIT_EXCEEDED`), explicit `.heic`/`.heif`/`.svg`/`.svgz` rejection (`415 INVALID_FILE_TYPE`), and allowed MIME list (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/csv`).
- **Response (`200`):** `{ workspace_id: string, uploads: Array<{ artifact_id: string, storage_path: string, signed_upload_url: string, token: string }> }`.

---

## 3. Payment & Cron Endpoints

### `POST /api/payments/checkout`
- **Auth:** Required.
- **Request:** `{ promo_code: 'AiAccountant50' | 'AiSocMed50' | 'AiPayroll50', return_workspace_id?: string }`. *(Never accepts price or credits from client.)*
- **Response (`200`):** `{ payment_intent_id: string, checkout_url: string, amount_centavos: 5000, credits_granted: 60 }`.

### `POST /api/payments/reconcile`
- **Auth:** Required. Rate limit: `1 req / 5s` per `payment_intent_id` (`429 RATE_LIMITED`).
- **Request:** `{ payment_intent_id: string }`.
- **Response (`200`):** `{ status: 'PENDING' | 'PAID' | 'FAILED', credits_granted: number, wallet: WalletSnapshot }`.

### `POST /api/payments/webhook/paymongo`
- **Auth:** **No Supabase user cookie**; verified strictly via raw-body HMAC-SHA256 `Paymongo-Signature` header (`<= 300s` timestamp skew).
- **Response:** `200 { received: true }` (even on duplicate `event.id` replays) or `401 UNAUTHORIZED` on signature failure.

### `POST /api/cron/sweep-orphans`
- **Auth:** `Authorization: Bearer <CRON_SECRET>` (`401` otherwise).
- **Response (`200`):** `{ swept_jobs_count: number, refunded_credits_total: number }`.

---

## 4. Agent Action Card Endpoints (`/api/agents/{agent}/{card}`)

**Common Contract for All Routes:**
- **Headers:** `Idempotency-Key: <UUID v4 | string >= 8 chars>` (required).
- **Common Response Envelope (`200`):**
```json
{
  "job_id": "uuid",
  "workspace_id": "uuid",
  "status": "COMPLETED | PARTIAL",
  "credits_reserved": 7,
  "credits_committed": 6,
  "credits_refunded": 1,
  "idempotent_replay": false,
  "data": {},
  "rows": []
}
```
*(Note: `POST /api/agents/accountant/run-bookkeeping` also returns top-level `{ run_id, entries, rows, bank_transactions, deliverables, profile_rollforward }`.)*

| Endpoint | Request Payload | Server Credit Pricing Formula |
| :--- | :--- | :--- |
| `POST /api/agents/accountant/run-bookkeeping` *(Primary)* | `{ workspace_id?, period_start?, period_end?, checked_categories: DocumentCategoryCode[] (min 1), opening_balances?: OpeningBalancesInput, items: Array<{ artifact_id, category }> (1..30) }` | `1 cr / image`, `1 cr / PDF page` (max `15` PDF pages), `Math.max(1, Math.ceil(csv_rows / 100))` (`1 cr / 100 CSV rows`, max `1,000` rows/file). Refunds failed/unreadable items via `complete_partial_job` / `refund_job`. |
| `POST /api/agents/accountant/scan-receipts` *(Legacy Preserved)* | `{ workspace_id?, artifact_ids: string[] (1..20) }` | `SUM(page_count)` across uploaded receipt images/PDFs (`1 cr/img` or `1 cr/page`, max `20` imgs / `15` pages) |
| `POST /api/agents/accountant/reconcile-ledger` *(Legacy Preserved)* | `{ workspace_id?, artifact_ids: string[], match_workspace_receipts?: boolean }` | PDF/image: `2 * SUM(page_count)` (`2 cr/pg`); CSV: `Math.max(1, Math.ceil(row_count / 100))` (`1 cr/100 rows`) |
| `POST /api/agents/accountant/generate-pnl` *(Legacy Preserved)* | `{ workspace_id?, period_start, period_end, gross_revenue_centavos: number, revenue_artifact_id?: string }` | Fixed `5` credits per run |
| `POST /api/agents/socmed/product-7day-posts` | `{ workspace_id, artifact_ids: string[] (1..5), product_name, price_php?, promo_note? }` | Fixed `5` credits per run |
| `POST /api/agents/socmed/promo-ad-hooks` | `{ workspace_id, promo_mechanic, product_brief?: string }` | Fixed `2` credits per run |
| `POST /api/agents/socmed/campaign-30day-calendar` | `{ workspace_id, start_date: 'YYYY-MM-DD', campaign_goal? }` | Fixed `2` credits per run |
| `POST /api/agents/payroll/scan-dtr` | `{ workspace_id, artifact_ids: string[] }` | PDF/image: `2 * SUM(page_count)` (`2 cr/pg`); CSV: `Math.ceil(row_count / 100)` (`1 cr/100 rows`) |
| `POST /api/agents/payroll/compute-payroll` | `{ workspace_id, period_start, period_end, cutoff_label, employees: Array<{ employee_name, daily_rate_centavos, is_minimum_wage_earner, apply_statutory_deductions, payout_account? }> }` | Fixed `5` credits per run (hard cap `employees.length <= 25`; rejects `422 UNRESOLVED_DTR_FLAGS` before reserving credits if chained DTR has `needs_review`) |
| `POST /api/agents/payroll/generate-payslips` | `{ workspace_id, payroll_run_id }` | `1 * employee_count` (`1 cr/emp`, max `25`; `0` credits if `payslips_generated_at` is already set and user simply calls `/export?format=pdf`) |

---

## 5. Workspace Read, Zero-Credit Editing & Forever-Free Export Endpoints

### `GET /api/workspaces/[id]` (0 Credits)
- **Auth:** Required (RLS verifies `workspace_sessions.user_id = auth.uid()`).
- **Response (`200`):** `WorkspaceDetail` containing `{ workspace, bookkeeping_entries, bookkeeping_runs, bank_transactions, receipt_rows, socmed_outputs, dtr_rows, payroll_runs, payroll_run_items }` (with `bookkeeping_runs` ordered latest-first).

### `PATCH /api/workspaces/[id]/rows` (0 Credits — Works After Expiry)
- **Auth:** Required (RLS verifies `workspace_sessions.user_id = auth.uid()`).
- **Request:** `{ table: 'bookkeeping_entries' | 'bank_transactions' | 'receipt_rows' | 'socmed_outputs' | 'dtr_rows', row_id: string, patch: Record<string, unknown> }`.
- **Behavior:** Validates fields with Zod (`BookkeepingEntryPatchSchema`, etc.), sets `is_user_edited = true`, and runs deterministic server recalculation:
  - For `bookkeeping_entries` / bookkeeping workspaces: auto-recomputes VAT split (`splitInclusiveVat` or exempt/zero-rated) when `gross_centavos` changes without explicit split fields, runs `validateBookkeepingEntryMath`, auto-sets `include_in_books = true` when clearing `duplicate_suspect`, recomputes full `computeBookkeepingDeliverables()`, persists via `update_bookkeeping_run_deliverables` (preserving interleaved workspace balances), updates `workspace_sessions.metadata`, and returns `{ row, recalculated_summary, deliverables }`.
  - For legacy `receipt_rows` / `dtr_rows`: updates `math_mismatch` / `worked_minutes` / `night_diff_minutes` / `needs_review` and returns `{ row, recalculated_summary }`.

### `GET /api/workspaces/[id]/export?format=csv|xlsx|pdf&card=...` (0 Credits — Works After Expiry)
- **Auth:** Required.
- **Behavior:** Reads verified rows from PostgreSQL under RLS, sanitizes all string cells against spreadsheet formula injection (`export-sanitizer.ts`), and streams binary response with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. Supports:
  - `accountant` (Bookkeeping Agent):
    - `.csv`: section-selectable via `?card=executive|journals|ledger|trial_balance|statements|recon|reconcile-ledger|tax` or default `entries` (`Document Entries`). *(Falls back to legacy `receipt_rows` / `bank_transactions` if workspace has no bookkeeping run/entries.)*
    - `.xlsx`: exact **8-sheet workbook** (`Executive Report`, `Journals`, `General Ledger`, `Trial Balance`, `Financial Statements`, `Bank Reconciliation`, `BIR RA 11976 Tax`, `Document Entries`).
    - `.pdf`: **3-page A4 Bookkeeping Report** (`renderBookkeepingPdf`, `tingi-bookkeeping-{id8}.pdf`).
  - `socmed`: `.csv` or `.xlsx` (7-Day Posts / Ad Hooks / 30-Day Payday Calendar)
  - `payroll`: `.csv` (GCash/Bank Bulk Disbursement), `.xlsx` (Payroll Register), or `.pdf` (2-up A4 Printable Payslips)
