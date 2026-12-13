# Philippine MSME Bookkeeping Agent — Exhaustive 1:1 Specification (`docs/BOOKKEEPING_AGENT_SPEC.md`)

> **Authority & Parity:** This specification documents the implemented **Palod (Tingi) Philippine MSME Bookkeeping Agent** (`AiAccountant50`, `agent_code: 'accountant'`) 1:1 against the production codebase (`supabase/migrations/0005_bookkeeping_agent.sql`, `src/lib/engines/bookkeeping-types.ts`, `src/lib/engines/bookkeeping.ts`, `src/lib/engines/vat-pnl.ts`, `src/lib/engines/exporters.ts`, `src/lib/engines/bookkeeping-pdf.tsx`, `src/lib/ai/*`, `src/lib/bookkeeping/sample-fixtures.ts`, `src/lib/bouncer/*`, and `src/app/api/**`).

---

## 1. Overview & The 5 Hard Engineering Laws

The Bookkeeping Agent replaces the legacy 3-tab `Resibo` UI (`Scan Receipts` / `Reconcile Bank / GCash` / `Generate P&L`) with a unified **Categorized Document Checklist & 1-Click Multi-Document Processing** pipeline (`POST /api/agents/accountant/run-bookkeeping`). Users check off which incoming, outgoing, treasury, and prior-period documents they have, attach files per category (or load the 7-file built-in PH MSME sample bundle), preview exact credit cost upfront, and process the entire batch in one click to generate 6+1 double-entry bookkeeping deliverables and roll cumulative metrics forward onto `business_profiles`.

*(Backward compatibility: Legacy routes `scan-receipts`, `reconcile-ledger`, and `generate-pnl` remain preserved server-side in `src/app/api/agents/[agent]/[card]/route.ts` for older `receipt_rows` workspaces and security tests.)*

### Non-Negotiable Engineering Invariants
1. **Law 1 — Credit Bouncer Law (Atomic Two-Phase Reservation):**
   - `withCreditBouncer()` (`src/lib/bouncer/credit-bouncer.ts`) runs `sweep_expired_reservations(userId, 180)` lazily, then reserves credits atomically via `reserve_credits()` using `SELECT ... FOR UPDATE` FIFO (`expires_at ASC`) locking on `user_promos` **before** any AI call.
   - Terminal settlement in `try / catch / finally` calls exactly one RPC: `commit_job(jobId)` (100% success), `complete_partial_job(jobId, refundCredits, reason)` (partial unreadable/empty items), or `refund_job(jobId, reason)` (total failure / upstream error).
   - Refunds restore credits to originating `user_promos` rows with `expires_at = GREATEST(expires_at, NOW() + INTERVAL '15 minutes')`.
2. **Law 2 — Deterministic Centavo Math Law ("AI Extracts, Code Calculates"):**
   - All currency values are integer centavos (`BIGINT` in PostgreSQL, `number` integer in TypeScript; `₱50.00 = 5000`, `₱1.00 = 100`).
   - LLMs (`gemini-2.5-flash`) never compute P&L sums, Trial Balances, Balance Sheets, VAT splits, or BIR income taxes; all accounting math runs deterministically in `src/lib/engines/bookkeeping.ts` and `src/lib/engines/vat-pnl.ts`.
3. **Law 3 — 0-Credit Edit & Forever-Free Export Law:**
   - `PATCH /api/workspaces/[id]/rows` (inline edits on `bookkeeping_entries` / `bank_transactions`, resolving review flags, clearing duplicates, toggling `include_in_books`) and `GET /api/workspaces/[id]/export?format=csv|xlsx|pdf` **cost 0 Credits forever** and **never** check `user_promos.expires_at`.
4. **Law 4 — `Asia/Manila` Time Law (`UTC+8`):**
   - Database audit timestamps use `TIMESTAMPTZ` (UTC); all business dates (`transaction_date`, `period_start`, `period_end`, `last_closed_period`, sample fixtures) are computed in `Asia/Manila` via `src/lib/time.ts` (`toManilaDateString`, `formatManilaDateTime`, `formatManilaShortDate`, `addDaysToManilaDate`). Never use `new Date().toISOString().slice(0, 10)` for business dates.
5. **Law 5 — Zero-Trust Security Hygiene Law:**
   - Secrets (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `GEMINI_API_KEY`, `PAYMONGO_SECRET_KEY`, `PAYMONGO_WEBHOOK_SECRET`, `CRON_SECRET`) never use `NEXT_PUBLIC_`.
   - All untrusted document payloads are wrapped in `<untrusted_document type="bookkeeping_document">...</untrusted_document>` (`48,000` char cap, nested tag escaping) with zero LLM tool-calling.
   - Uploads go directly to private storage (`tingi-uploads` or `.tingi-local-storage` in sandbox mode) after magic-byte and encrypted-PDF inspection.
   - Every exported `.csv` and `.xlsx` string cell passes through `sanitizeSpreadsheetCell()` (`^[=+\-@\t\r]` prefixed with `'`).

---

## 2. Categorized Document Checklist (All 11 Categories)

Defined canonically in `DOCUMENT_CATEGORY_CATALOG` (`src/lib/engines/bookkeeping-types.ts:154–276`) and enforced by PostgreSQL `CHECK` constraint (`0005_bookkeeping_agent.sql:55–69`) and Zod (`BOOKKEEPING_DOCUMENT_CATEGORIES` in `src/lib/ai/schemas.ts:120–132`):

| # | `DocumentCategoryCode` | Label | `flow_direction` | Description & Why Needed | Accepted MIME Types | `ra11976_default_class` | `default_coa_code` |
| :---: | :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| 1 | `SALES_SERVICE_INVOICE` | Sales / Service Invoices | `INCOMING` | Issued BIR-registered Sales/Service Invoices. Primary revenue & Output VAT source under RA 11976; establishes gross sales & AR. | `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/csv` | `INVOICE` | `4010` |
| 2 | `OFFICIAL_COLLECTION_RECEIPT` | Official / Collection Receipts | `INCOMING` | Issued Official/Collection/Acknowledgement Receipts for collections. Supplementary proof of cash collection & AR settlement (`1100`) without double-counting invoiced revenue. | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | `SUPPLEMENTARY_RECEIPT` | `1100` |
| 3 | `POS_Z_READING` | POS / Cash Register Z-Readings | `INCOMING` | Daily or shift-end POS Z-Reading tapes. Consolidates counter sales into Cash Receipts & Output VAT summaries while tracking senior/PWD discounts. | `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/csv` | `POS_Z_READING` | `4010` |
| 4 | `MARKETPLACE_PAYOUT` | Marketplace Payout Statements | `INCOMING` | Shopee, Lazada, GrabFood, or Foodpanda settlement reports. Reconciles gross marketplace sales (`4020`), platform commissions (`6070`), and e-wallet/bank deposits. | `application/pdf`, `text/csv`, `image/jpeg`, `image/png` | `SETTLEMENT_STATEMENT` | `4020` |
| 5 | `SUPPLIER_BILL_INVOICE` | Supplier Bills / Purchase Invoices | `OUTGOING` | Vendor Sales/Service Invoices for merchandise inventory, raw materials, and trade payables. Primary RA 11976 proof for COGS (`5010`), AP (`2010`), and Input VAT (`1300`). | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | `INVOICE` | `5010` |
| 6 | `EXPENSE_RECEIPT` | Expense Receipts | `OUTGOING` | Retail, fuel, office supplies, repairs, and petty cash receipts. Captures deductible OPEX and flags supplementary OR/CR/AR receipts lacking Invoice status for VAT. | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | `INVOICE` | `6060` |
| 7 | `UTILITY_RENT_TELECOM` | Utility / Rent / Telecom Bills | `OUTGOING` | Meralco, Maynilad/Manila Water, PLDT/Globe, and commercial leases. Tracks fixed overhead, Input VAT on utilities, and EWT (`2310`) on commercial rent. | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | `INVOICE` | `6020` |
| 8 | `PAYROLL_STATUTORY_PROOF` | Payroll & Statutory Remittance Proofs | `OUTGOING` | Payroll registers, payslips, and SSS/PhilHealth/Pag-IBIG/BIR 1601-C payment slips. Records compensation (`6040`) and statutory remittances (`2300`/`2310`). | `application/pdf`, `text/csv`, `image/jpeg`, `image/png` | `PAYROLL_RECORD` | `6040` |
| 9 | `BANK_EWALLET_STATEMENT` | Bank & E-Wallet Statements | `TREASURY` | Monthly CSV/PDF statements from BDO, BPI, UnionBank, GCash, or Maya. Powers automated Bank & E-Wallet Reconciliation. | `text/csv`, `application/pdf`, `image/jpeg`, `image/png` | `BANK_STATEMENT` | `1020` |
| 10 | `INVENTORY_FIXED_ASSET` | Inventory / Fixed Asset Records | `TREASURY` | Stock count valuations, equipment purchase invoices, and depreciation schedules. Maintains `1200`, `1500`, `1510`, and `6090` accuracy. | `text/csv`, `application/pdf`, `image/jpeg`, `image/png` | `ASSET_INVENTORY_RECORD` | `1500` |
| 11 | `PRIOR_TAX_OPENING_BALANCE` | Prior-Period Tax Filings / Opening Balances | `PRIOR` | Previous BIR 2550Q/2551Q/1701Q filings, prior trial balances, or opening balances. Carries forward YTD gross sales (₱3M threshold / ₱250k 8% exemption) and opening BS accounts. | `application/pdf`, `text/csv`, `image/jpeg`, `image/png` | `PRIOR_TAX_FILING` | `3020` |

### CSV vs. PDF/Image Parsing Behavior (`src/app/api/agents/[agent]/[card]/route.ts:506–623`)
- **CSV (`text/csv`):** Parsed deterministically with RFC-4180 quote handling (`parseCsvLines` / `extractCsvDataRows` — automatically keeps row 0 if `col[0]` matches `YYYY-MM-DD`, otherwise skips header row). Expected column positions: `[0] date`, `[1] description`, `[2] reference_no`, `[3] debit_php`, `[4] credit_php`, `[5] running_balance_php`.
  - If `category === 'BANK_EWALLET_STATEMENT'`: emits `bank_transactions` lines (`matched_receipt_id: null` until matched) and `0` `bookkeeping_entries`.
  - If `category === 'MARKETPLACE_PAYOUT'`: `credit > 0 && debit === 0` maps to `INCOMING` `4020` (`EWALLET`); debits map to `OUTGOING` (`5010` for inventory/supplier/restock/cogs/merchandise, `6080` for shipping/J&T/LBC/packaging/freight, `6070` otherwise).
  - All other CSV categories map via `mapCsvRowToBookkeepingEntry()` using `catMeta.default_coa_code` (or `'2200'` for `PRIOR_TAX_OPENING_BALANCE`), applying `splitInclusiveVat(gross)` when `taxRegime === 'VAT_12'` (except `PAYROLL_STATUTORY_PROOF`, `PRIOR_TAX_OPENING_BALANCE`, and `OFFICIAL_COLLECTION_RECEIPT` on `1100`).
- **Images & PDFs:** Extracted via `extractBookkeepingArtifact()` (`gemini-2.5-flash` or deterministic sandbox extractor). `BANK_EWALLET_STATEMENT` populates `bank_lines` (and leaves `entries` empty unless explicit `6070` bank fees appear).

### Built-In 7-File Sample Bundle (`src/lib/bookkeeping/sample-fixtures.ts`)
`buildBookkeepingSampleSpecs(referenceDate?)` / `buildBookkeepingSampleFiles(referenceDate?)` generate **7 valid files** (6 JPEGs + 1 4-row CSV = **7 Credits**):
1. `SALES_SERVICE_INVOICE` — `sample-sales-invoice.jpg` (`1 cr`)
2. `OFFICIAL_COLLECTION_RECEIPT` — `sample-collection-receipt.jpg` (`1 cr`)
3. `POS_Z_READING` — `sample-pos-z-reading.jpg` (`1 cr`)
4. `SUPPLIER_BILL_INVOICE` — `sample-puregold-supplier-invoice.jpg` (`1 cr`)
5. `UTILITY_RENT_TELECOM` — `sample-meralco-bill-mismatch.jpg` (`1 cr`, intentionally triggers `math_mismatch = true` / `needs_review = true` to showcase 0-credit inline editing)
6. `EXPENSE_RECEIPT` — `sample-petron-fuel-receipt.jpg` (`1 cr`)
7. `BANK_EWALLET_STATEMENT` — `sample-gcash-bpi-statement.csv` (4 rows: `SI-SAMPLE1` `+11,200.00`, `MER-SAMPLE` `-4,480.00`, `CR-SAMPLE` `+5,000.00`, `FEE-01` `-15.00`; `1 cr`)

---

## 3. Upload Caps, Pre-Flight Validation & Credit Pricing Formula

### Upload & Batch Caps (`POST /api/uploads/sign` & `POST /api/agents/accountant/run-bookkeeping`)
- **Max files per batch:** `30` files (`413 BATCH_LIMIT_EXCEEDED`).
- **Max file size:** `10 MB` (`10 * 1024 * 1024` bytes) per file (`413 BATCH_LIMIT_EXCEEDED`).
- **Max PDF pages per run:** `15` total pages across all uploaded PDFs in the batch (`413 BATCH_LIMIT_EXCEEDED`).
- **Max CSV rows per file:** `1,000` data rows (`413 BATCH_LIMIT_EXCEEDED`).
- **Allowed MIME types:** `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/csv`.
- **Explicit rejections:**
  - `.heic` / `.heif` -> `415 INVALID_FILE_TYPE` (`"iPhone HEIC photo detected — please convert to JPG or set Camera format to Most Compatible."`)
  - `.svg` / `.svgz` or disallowed MIME -> `415 INVALID_FILE_TYPE`
  - Spoofed magic bytes (`verifyMagicBytes` in `src/lib/bouncer/magic-bytes.ts`: JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`, PDF `%PDF`, CSV rejects `MZ`/`ELF`/NUL bytes) -> `415 INVALID_FILE_TYPE`
  - Encrypted/password-protected PDF (`PDFDocument.load(..., { ignoreEncryption: false })`) -> `422 ENCRYPTED_PDF_UNSUPPORTED`
- **Client image compression:** `browser-image-compression` (`maxWidthOrHeight: 2048`, `initialQuality: 0.82`, `maxSizeMB: 2`) compresses camera photos before direct upload.

### Credit Pricing & Atomic Refund Rules
- **Unit pricing per item (`AiAccountant50`, `₱50 = 60 Credits / 24h`):**
  - Image (`.jpg`, `.png`, `.webp`): **`1` credit** per image.
  - PDF (`.pdf`): **`1` credit per page** (up to `15` pages total).
  - CSV (`.csv`): **`Math.max(1, Math.ceil(csvRows.length / 100))`** credits (`1 cr` per `100` data rows, rounded up; max `1,000` rows = `10` credits).
- **Execution & settlement:**
  - Items execute with bounded concurrency **`3`** (`runWithBoundedConcurrency(preparedItems, 3, ...)`).
  - Empty CSV (`0` data rows), `raw_unreadable_reason !== null`, or `entries.length === 0 && bank_lines.length === 0` marks that item's `failedUnits = item.units`.
  - If `0 < refundCredits < totalCredits`: `complete_partial_job(jobId, refundCredits, partialReason)` sets job status to `'PARTIAL'`, commits valid units, and refunds failed units (+15 min expiry grace if bucket expired mid-flight).
  - If `refundCredits >= totalCredits` or zero lines extracted across the entire batch: `refund_job(jobId, ...)` restores 100% of reserved credits (+15 min grace) and leaves books untouched.
  - If `refundCredits === 0`: `commit_job(jobId)` finalizes all reserved credits (`status: 'COMPLETED'`).
  - Orphan reservations (`status = 'RESERVED'` older than **`180 seconds`**) are swept lazily on every `withCreditBouncer` call and every 5 minutes by `POST /api/cron/sweep-orphans`.

---

## 4. Philippine MSME Chart of Accounts (All 30 COA Codes)

Defined in `CHART_OF_ACCOUNTS` (`src/lib/engines/bookkeeping-types.ts:81–139`), `0005_bookkeeping_agent.sql:76–86`, and `BOOKKEEPING_COA_CODES` (`src/lib/ai/schemas.ts:134–142`):

| `code` | Account Name | `account_type` | `normal_balance` | `is_contra` |
| :---: | :--- | :---: | :---: | :---: |
| `1010` | Cash on Hand | `ASSET` | `DEBIT` | `false` |
| `1020` | Cash in Bank | `ASSET` | `DEBIT` | `false` |
| `1030` | E-Wallet (GCash / Maya) | `ASSET` | `DEBIT` | `false` |
| `1100` | Accounts Receivable | `ASSET` | `DEBIT` | `false` |
| `1200` | Merchandise Inventory | `ASSET` | `DEBIT` | `false` |
| `1300` | Input VAT Claimable | `ASSET` | `DEBIT` | `false` |
| `1400` | Creditable Withholding Tax | `ASSET` | `DEBIT` | `false` |
| `1500` | Property & Equipment | `ASSET` | `DEBIT` | `false` |
| `1510` | Accumulated Depreciation | `ASSET` | `CREDIT` | **`true`** |
| `2010` | Accounts Payable | `LIABILITY` | `CREDIT` | `false` |
| `2100` | Output VAT Payable | `LIABILITY` | `CREDIT` | `false` |
| `2200` | Income / Percentage Tax Payable | `LIABILITY` | `CREDIT` | `false` |
| `2300` | Statutory Contributions Payable | `LIABILITY` | `CREDIT` | `false` |
| `2310` | Withholding Tax Payable | `LIABILITY` | `CREDIT` | `false` |
| `3010` | Owner's Capital | `EQUITY` | `CREDIT` | `false` |
| `3020` | Retained Earnings / Opening Balance Equity | `EQUITY` | `CREDIT` | `false` |
| `4010` | Sales / Service Revenue | `REVENUE` | `CREDIT` | `false` |
| `4020` | Marketplace Sales Revenue | `REVENUE` | `CREDIT` | `false` |
| `4090` | Sales Discounts & Allowances | `REVENUE` | `DEBIT` | **`true`** |
| `5010` | Cost of Goods Sold | `COGS` | `DEBIT` | `false` |
| `6010` | Rent & Lease | `OPEX` | `DEBIT` | `false` |
| `6020` | Utilities | `OPEX` | `DEBIT` | `false` |
| `6030` | Telecom & Internet | `OPEX` | `DEBIT` | `false` |
| `6040` | Salaries & Statutory Benefits | `OPEX` | `DEBIT` | `false` |
| `6050` | Fuel & Transport | `OPEX` | `DEBIT` | `false` |
| `6060` | Supplies & Repairs | `OPEX` | `DEBIT` | `false` |
| `6070` | Marketplace Commissions & Bank Fees | `OPEX` | `DEBIT` | `false` |
| `6080` | General & Misc Operating Expenses | `OPEX` | `DEBIT` | `false` |
| `6090` | Depreciation Expense | `OPEX` | `DEBIT` | `false` |
| `7010` | Income / Percentage Tax Expense | `TAX_EXPENSE` | `DEBIT` | `false` |

---

## 5. Step-by-Step Double-Entry Bookkeeping Procedure & Deterministic Centavo Formulas

Implemented in `computeBookkeepingDeliverables()` (`src/lib/engines/bookkeeping.ts:471–1459`). Every journal entry passes through `buildBalancedJournalEntry()`, which throws `DOUBLE_ENTRY_IMBALANCE` if `SUM(debit_centavos) !== SUM(credit_centavos)`.

### Step 1 — Math Validation & Duplicate Detection
1. **VAT/Gross Math Check (`validateBookkeepingEntryMath`):**
   ```
   parts = vatable_sales_centavos + vat_amount_centavos + vat_exempt_centavos + zero_rated_centavos
   delta = Math.abs(parts - gross_centavos)
   math_mismatch = delta > 1   // ±1 centavo rounding tolerance
   ```
2. **Duplicate Fingerprinting (`buildBookkeepingFingerprint` & `markDuplicateBookkeepingEntries`):**
   - Requires non-empty `document_number` and non-empty `(tin || merchant_or_counterparty)`.
   - Key: `${(tin || merchant).toUpperCase()}|${document_number.toUpperCase()}|${transaction_date}|${gross_centavos}|${document_category}`.
   - Matching rows are tagged `duplicate_suspect = true`, `needs_review = true`, `include_in_books = false`.
3. **Active Inclusion Filter:**
   - Entry is posted to books iff `entry.include_in_books !== false && !(entry.duplicate_suspect && !entry.is_user_edited)`.

### Step 2 — Carried-Forward Opening Balance Journal (`GJ-0001`, `OPEN-BAL`)
If any opening balance in `OpeningBalancesInput` is non-zero:
- Posts signed asset balances (`1010`, `1020`, `1030`, `1100`, `1200`, `1500` debit-normal), contra-asset `1510` (credit-normal), and liability `2010` (credit-normal).
- Posts `3010` (`owners_capital_centavos`) if defined; plugs residual `currDr - currCr` into `3020` (`Retained Earnings / Opening Balance Equity`) — or if `owners_capital_centavos` is omitted and `retained_earnings_centavos` is provided, posts `3020` and plugs any remaining imbalance to `3010`.
- Recorded in `GENERAL` journal (`entry_source: 'OPENING'`, dated `period_start`).

### Step 3 — Transaction Posting Rules Across the 5 Special & General Journals
Journal IDs are sequential with prefixes: `CR-` (`CASH_RECEIPTS`), `CD-` (`CASH_DISBURSEMENTS`), `SJ-` (`SALES`), `PJ-` (`PURCHASES`), `GJ-` (`GENERAL`).

- **Treasury Bank Statements (`BANK_EWALLET_STATEMENT`):** Skipped from transaction journal generation unless `coa_code === '6070'` (explicit bank charge); statement rows populate Bank & E-Wallet Reconciliation instead.
- **`PRIOR_TAX_OPENING_BALANCE`:**
  - Settled via `CASH`/`BANK`/`EWALLET` -> `CD`: Dr `2200` (if `coa_code === '2200'`) or `3020` / Cr Cash/Bank/EWallet (`1010`/`1020`/`1030`).
  - Asset (`isAssetAccount` & non-cash) -> `GJ`: Dr `coa_code` / Cr `3020` (and adds `gross` to `openingBankAssetDelta` when `coa_code` is `1020`/`1030`).
  - Liability (`isLiabilityAccount`) -> `GJ`: Dr `3020` / Cr `coa_code`.
- **`INVENTORY_FIXED_ASSET`:**
  - `coa_code === '1200' && payment_channel === 'NON_CASH'` -> `GJ`: Dr `1200` / Cr `3020`.
  - `coa_code === '6090' || coa_code === '1510' || (coa_code !== '1200' && payment_channel === 'NON_CASH')` -> `GJ`: Dr `6090` / Cr `1510`.
  - Acquisition (`AP` -> `PJ`, cash/bank/ewallet -> `CD`): Dr `assetCoa` (`1200` or `1500`) for `gross - claimableInputVat` + Dr `1300` for `claimableInputVat` / Cr `payCoa` (`2010`/`1010`/`1020`/`1030`) for `gross - ewt` + Cr `2310` for `ewt`.
- **`INCOMING` Flows:**
  1. **AR Collection Receipt (`OFFICIAL_COLLECTION_RECEIPT` & `coa_code === '1100'`):** `CR` — Dr Cash/Bank/EWallet (`gross - cwt`, default `1020`) + Dr `1400` (`cwt`) / Cr `1100` (`gross`). Zero revenue double-count.
  2. **Sales Discounts & Allowances (`coa_code === '4090'`):** `SJ` (if `AR`), `CD` (if cash settlement > 0), or `GJ` — Dr `4090` (`gross - outputVatReversal`) + Dr `2100` (`outputVatReversal` under `VAT_12`) / Cr settlement (`gross - cwt - mktFee`) + Cr `1400` (`cwt`) + Cr `6070` (`mktFee`).
  3. **Sales / Service / Marketplace Revenue (`4010` / `4020`):** `SJ` (if `payment_channel === 'AR'`) or `CR` — Dr settlement (`1010`/`1020`/`1030`/`1100` for `gross - cwt - mktFee`) + Dr `1400` (`cwt`) + Dr `6070` (`mktFee`) / Cr `4010` or `4020` (`gross - outputVat`) + Cr `2100` (`outputVat` under `VAT_12`). Under `VAT_12`, if `vat_amount_centavos === 0` and entry is `VATABLE` with zero split fields, `splitInclusiveVat(gross)` computes `vatable = Math.round((gross * 100) / 112)` and `outputVat = gross - vatable`. Non-VAT regimes assign `outputVat = 0` (full `gross` to revenue).
- **`OUTGOING` Flows:**
  1. **AP Settlement (`coa_code === '2010' && payment_channel !== 'AP'`):** `CD` — Dr `2010` (`gross`) / Cr Cash/Bank/EWallet (`gross - ewt`) + Cr `2310` (`ewt`).
  2. **Purchases & Operating Expenses:** `PJ` (if `payment_channel === 'AP'`) or `CD` — Dr `targetExpenseCoa` (`CASH_COA_CODES` coerced to `6080`; amount = `gross - claimableInputVat`) + Dr `1300` (`claimableInputVat`) / Cr `creditCoa` (`gross - ewt`) + Cr `2310` (`ewt`).
     - **RA 11976 Input VAT Disallowance:** Under `VAT_12` with `vat_amount_centavos > 0` and `VATABLE`, if `ra11976.is_supplementary_receipt === true`, `claimableInputVat = 0` (full `gross` capitalized to expense), `disallowedInputVatCentavos += declaredInputVat`, and an RA 11976 advisory warning is added. If claimable and `gross > 100_000` (`₱1,000`) without supplier `tin`, a TIN verification warning is emitted.

### Step 4 — Unadjusted Trial Balance, Period-End Tax Provision (`ADJ-TAX`) & Adjusted Trial Balance / GL
1. **Unadjusted Trial Balance:** Aggregates `OPENING` + `TRANSACTION` journals; derives `periodGrossSales = (-unadj['4010']) + (-unadj['4020']) - unadj['4090']`, `periodCogs = unadj['5010']`, `periodOpex = SUM(unadj['6010'..'6090'])`, `periodPreTaxIncome = periodGrossSales - periodCogs - periodOpex`.
2. **Period-End Tax Provision (`ADJ-TAX`, `GENERAL`, `entry_source: 'ADJUSTMENT'`, dated `period.end`):**
   - `NON_VAT_8`: `eightPercentTax = max(0, round(max(0, priorYtdGross + max(0, periodGrossSales) - 25_000_000) * 0.08) - round(max(0, priorYtdGross - 25_000_000) * 0.08))`.
   - `NON_VAT_PERCENTAGE`: `percentageTax3Pct = round(max(0, periodGrossSales) * 0.03)` + `graduatedIncomeTax = max(0, computeGraduatedIncomeTaxAnnual(max(0, priorYtdNetIncome + max(0, periodPreTaxIncome - percentageTax3Pct))) - computeGraduatedIncomeTaxAnnual(max(0, priorYtdNetIncome)))`.
   - `VAT_12`: `graduatedIncomeTax = max(0, computeGraduatedIncomeTaxAnnual(max(0, priorYtdNetIncome + max(0, periodPreTaxIncome))) - computeGraduatedIncomeTaxAnnual(max(0, priorYtdNetIncome)))`.
   - If `totalTaxProvision > 0`: Dr `7010` / Cr `2200` (`totalTaxProvision`).
3. **General Ledger & Adjusted Trial Balance (`buildTrialBalanceAndLedger`):**
   - Sorts journals chronologically by `date`, then `OPENING` < `TRANSACTION` < `ADJUSTMENT`.
   - Running balance per posting increments in each account's `normal_balance` direction (`DEBIT`: `dr - cr`; `CREDIT`: `cr - dr`).
   - Verifies `total_debits_centavos === total_credits_centavos` (`is_balanced: true`).

### Step 5 — Financial Statements
- **Income Statement:** `net_sales = rev4010 + rev4020 - discounts4090`; `gross_profit = net_sales - cogs5010`; `operating_income = gross_profit - total_opex(6010..6090)`; `net_income = operating_income - tax7010`.
- **Balance Sheet:**
  - `total_assets = SUM(1010..1510)` (where `1510` is negative debit = credit-normal accumulated depreciation, so `net_ppe = adjBal['1500'] + adjBal['1510']`).
  - `total_liabilities = SUM(-adjBal['2010'..'2310'])`.
  - `total_equity = (-adjBal['3010']) + (-adjBal['3020']) + net_income`.
  - Checks `is_balanced = (total_assets === total_liabilities + total_equity)`.
- **Cash Flow Summary:** Walks all non-`OPENING` journals touching `1010`/`1020`/`1030`: entries touching `1500` classify to `investing_cash_flow_centavos`; entries touching `3010` classify to `financing_cash_flow_centavos`; remaining net positive/negative cash movements classify to `operating_inflows_centavos` / `operating_outflows_centavos`.

### Step 6 — Bank & E-Wallet Reconciliation
1. **Channel Resolution (`resolveEffectiveSettlementChannel`):** Canonical helper shared by journal generation, bank matching, and outstanding item accumulation.
2. **Matching (`matchBankTransactionsToBookkeeping`):**
   - Considers active entries whose effective settlement channel is `BANK` or `EWALLET`.
   - Net settlement cash `entrySettlementCashAmount(e)`: `gross - wht - marketplace_fee` for non-AR-collection inflows; `gross - wht` for outflows and `1100` AR collections.
   - Matches bank `credit_centavos` (inflows) or `debit_centavos` (outflows) 1-to-1 when `netCash === txAmount` AND (`dayDiffAbs <= 3` calendar days OR `tx.reference_no` contains `e.document_number` case-insensitively).
3. **Reconciliation Equations:**
   - `deposits_in_transit` = sum of unmatched active `BANK`/`EWALLET` inflow net cash (`coa_code !== '4090'`).
   - `outstanding_payments` = sum of unmatched active `BANK`/`EWALLET` outflow net cash.
   - `statement_ending_balance`: latest `running_balance_centavos` sorted by `transaction_date` if present; otherwise `openBank + openEwallet + openingBankAssetDelta + totalStmtCredits - totalStmtDebits`.
   - `adjusted_bank_balance = statement_ending_balance + deposits_in_transit - outstanding_payments`.
   - `adjusted_book_balance = (cash_in_bank + ewallet_balance) + unrecorded_bank_credits - unrecorded_bank_charges`.
   - `reconciliation_difference = adjusted_bank_balance - adjusted_book_balance`; `is_reconciled = (reconciliation_difference === 0)`.

---

## 6. Philippine BIR / RA 11976 (EOPT Act) & TRAIN Law Compliance Rules

### RA 11976 Document Classification (`classifyRa11976Document`, `src/lib/engines/vat-pnl.ts:73–178`)
Under Republic Act No. 11976 (Ease of Paying Taxes Act), **Sales/Service Invoices** (`INVOICE`) are the primary source document for Input/Output VAT claims, while Official/Collection/Acknowledgement Receipts (`SUPPLEMENTARY_RECEIPT`) are supplementary proof of payment/collection:
- `INVOICE`: `SALES_SERVICE_INVOICE`, `SUPPLIER_BILL_INVOICE`, `UTILITY_RENT_TELECOM` (unless explicitly tagged `SUPPLEMENTARY_RECEIPT`), and `EXPENSE_RECEIPT` without an `OR`/`CR`/`AR` prefix.
- `SUPPLEMENTARY_RECEIPT`: `OFFICIAL_COLLECTION_RECEIPT`, and `EXPENSE_RECEIPT` whose `document_number` starts with `/^(OR|CR|AR)[-\s#]/i`.
- Other classes: `POS_Z_READING`, `SETTLEMENT_STATEMENT`, `BANK_STATEMENT`, `PAYROLL_RECORD`, `ASSET_INVENTORY_RECORD`, `PRIOR_TAX_FILING`.

### Annual TRAIN Law Graduated Tax Brackets (`computeGraduatedIncomeTaxAnnual`)
Applied in integer centavos (`src/lib/engines/vat-pnl.ts:189–205`):
- `<= ₱250,000` (`25_000_000`): **`₱0` (0%)**
- `> ₱250,000` to `₱400,000` (`40_000_000`): `15%` of excess over `₱250,000`
- `> ₱400,000` to `₱800,000` (`80_000_000`): `₱22,500` (`2_250_000`) + `20%` of excess over `₱400,000`
- `> ₱800,000` to `₱2,000,000` (`200_000_000`): `₱102,500` (`10_250_000`) + `25%` of excess over `₱800,000`
- `> ₱2,000,000` to `₱8,000,000` (`800_000_000`): `₱402,500` (`40_250_000`) + `30%` of excess over `₱2,000,000`
- `> ₱8,000,000`: `₱2,202,500` (`220_250_000`) + `35%` of excess over `₱8,000,000`

### ₱3,000,000 YTD VAT Threshold Tracker (`evaluateVatThreshold`)
- Threshold constant: `VAT_REGISTRATION_THRESHOLD_CENTAVOS = 300_000_000` (`₱3,000,000.00`).
- `NON_VAT_8` exemption constant: `NON_VAT_8_EXEMPTION_CENTAVOS = 25_000_000` (`₱250,000.00`).
- Status values:
  - `'VAT_REGISTERED'` when `taxRegime === 'VAT_12'` (`vat_threshold_alert = false`).
  - `'EXCEEDED_MANDATORY_VAT'` when non-VAT and `cumulative >= 300_000_000` (`vat_threshold_alert = true`, triggers compliance warning and persistent profile alert).
  - `'APPROACHING_80_PCT'` when non-VAT and `utilization_pct >= 80` (`< 300_000_000`).
  - `'WITHIN_NON_VAT'` otherwise.

---

## 7. Deliverables Structure, UI Tabs & Export Specifications

`BookkeepingDeliverables` packages **6+1 deliverables** across **7 UI tabs**, section-selectable `.csv`, an **8-sheet `.xlsx`**, and a **3-page A4 `.pdf`**:

| # | Deliverable | `BookkeepingDeliverables` Key | UI Tab `data-testid` | `.csv` `?card=` Param | `.xlsx` Sheet Name | PDF Page |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 1 | Executive Bookkeeping Report | `executive_report` | `deliverable-tab-executive` | `executive` | `Executive Report` | Page 1 |
| 2 | Special & General Journals | `journals` | `deliverable-tab-journals` | `journals` | `Journals` | — |
| 3 | General Ledger & Trial Balance | `general_ledger`, `trial_balance` | `deliverable-tab-ledger` | `ledger` / `trial_balance` | `General Ledger`, `Trial Balance` | Page 3 (Adjusted TB) |
| 4 | Financial Statements (IS, BS, CF) | `financial_statements` | `deliverable-tab-statements` | `statements` | `Financial Statements` | Page 2 |
| 5 | Bank & E-Wallet Reconciliation | `bank_reconciliation` | `deliverable-tab-recon` | `recon` / `reconcile-ledger` | `Bank Reconciliation` | Page 3 |
| 6 | BIR / RA 11976 Tax Compliance | `bir_tax_compliance` | `deliverable-tab-tax` | `tax` | `BIR RA 11976 Tax` | Page 1 |
| +1 | Extracted Document Entries (0-Credit Editable) | `bookkeeping_entries` (plus `profile_rollforward`) | `deliverable-tab-entries` | default (`entries`) | `Document Entries` | — |

- **Human-Readable Ledger Marks (UI):** Raw snake_case DB flags (`needs_review`, `math_mismatch`, `duplicate_suspect`) are never rendered verbatim in UI text; they map to human-readable status marks (`✓ Tallied`, `VAT math off`, `Possible duplicate`, `Check entry`).
- **0-Credit Export Bar (`ZeroCreditExportBar`):** For `accountant`, renders `export-csv-btn`, `export-xlsx-btn`, and `export-pdf-btn` simultaneously (`GET /api/workspaces/[id]/export?format=csv|xlsx|pdf`).
- **3-Page A4 PDF (`src/lib/engines/bookkeeping-pdf.tsx`):** Styled with Palod Cobalt (`#1D3557`), Mango (`#E5A00D`), and Cool Paper (`#F4F6F9`), `PALOD RESIBO` tag, ASCII-safe currency (`formatPhpAscii` -> `PHP X.XX`), Page 1 (Executive Summary, Highlights/Audit Flags, BIR RA 11976 Summary), Page 2 (Income Statement, Balance Sheet, Cash Flow), Page 3 (Adjusted Trial Balance, Bank & E-Wallet Reconciliation).
- **Formula-Injection Sanitization:** Every string cell in `.csv` and `.xlsx` runs through `sanitizeSpreadsheetCell()` (`src/lib/engines/export-sanitizer.ts`), prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`.

---

## 8. AI Extraction Prompts, `<untrusted_document>` Isolation & Zod Schemas

- **Prompt (`PROMPTS.bookkeepingDocument`, `src/lib/ai/prompts.ts:37–50`):** Prepends `SECURITY_PREFIX`, instructs strict untrusted-data treatment, defines all 11 categories across 4 flows, and enforces Manila `YYYY-MM-DD` dates, integer centavos, RA 11976 `INVOICE` vs `SUPPLEMENTARY_RECEIPT` classification, `1100` for AR collections, `4020` + `marketplace_fee_centavos` for marketplace payouts, `4090` for sales discounts, 30 COA codes, `bank_lines` for statements, and `raw_unreadable_reason` for illegible scans.
- **Model Config (`src/lib/ai/gemini-client.ts:929–945`):** `gemini-2.5-flash` (`GEMINI_MODEL_FAST`), `temperature: 0.0`, `maxTokens: 4096`, `25,000 ms` `AbortController` + 1 retry, `wrapUntrustedDocument('bookkeeping_document', ...)` payload containing `{ expected_category, tax_regime, reference_date, filename }` + raw file bytes.
- **Sandbox Mode (`!isGeminiConfigured()`):** Deterministic fixture extractor handling all 11 categories, `unreadable`/`corrupt`/`blur`/empty-bytes failure triggers (`raw_unreadable_reason`), and `mismatch` triggers (`confidence: 0.72`, off-by-VAT totals).
- **Zod Schemas (`src/lib/ai/schemas.ts:120–201`):**
  - `BookkeepingExtractedEntrySchema` (`merchant_or_counterparty`, `tin`, `document_number`, `transaction_date`, `ra11976_doc_class`, `coa_code`, `payment_channel`, `vat_classification`, 5 VAT/gross centavo fields, `withholding_tax_centavos`, `marketplace_fee_centavos`, `confidence_score`, `notes`)
  - `BookkeepingBankLineSchema` (`transaction_date`, `description`, `reference_no`, `debit_centavos`, `credit_centavos`, `running_balance_centavos`)
  - `BookkeepingDocumentSchema` (`raw_unreadable_reason`, `document_category`, `entries`, `bank_lines`)

---

## 9. Database Persistence, 0-Credit Recompute & Cumulative Profile Rollforward

### Tables & Columns (`supabase/migrations/0005_bookkeeping_agent.sql`)
1. **`public.bookkeeping_runs`:** `id`, `user_id`, `workspace_id`, `job_id` (unique partial index `idx_bookkeeping_runs_job_unique WHERE job_id IS NOT NULL`), `period_start`, `period_end`, `period_label`, `tax_regime`, `checked_categories` (`JSONB`), `opening_balances` (`JSONB`), `deliverables` (`JSONB`), `profile_delta` (`JSONB`), `applied_to_profile` (`BOOLEAN DEFAULT FALSE`), `created_at`, `updated_at`. RLS: `SELECT` own.
2. **`public.bookkeeping_entries`:** `id`, `user_id`, `workspace_id`, `job_id`, `entry_index` (unique partial index `(job_id, entry_index) WHERE job_id IS NOT NULL`), `source_artifact_id`, `document_category` (11 values), `flow_direction` (`INCOMING | OUTGOING | TREASURY | PRIOR | PRIOR_BALANCE`), `ra11976_doc_class`, `merchant_or_counterparty`, `tin`, `document_number`, `transaction_date`, `coa_code` (30 codes), `payment_channel` (10 DB-accepted values: `CASH`, `BANK`, `EWALLET`, `AR`, `AP`, `ACCOUNTS_RECEABLE`, `ACCOUNTS_PAYABLE`, `CREDIT_AP_AR`, `NON_CASH`, `OTHER`), 6 centavo fields, `confidence_score`, `math_mismatch`, `duplicate_suspect`, `needs_review`, `include_in_books`, `is_user_edited`, `notes`. RLS: `SELECT` and `UPDATE` own.
3. **`public.business_profiles` (12 Rollforward Columns):** `ytd_gross_sales_centavos`, `ytd_expenses_centavos`, `ytd_net_income_centavos`, `cash_on_hand_centavos`, `bank_balance_centavos`, `ewallet_balance_centavos`, `ar_balance_centavos`, `ap_balance_centavos`, `last_closed_period`, `carried_forward_balances`, `vat_threshold_alert`, `last_bookkeeping_run_id`.

### Atomic RPCs & Multi-Run / Interleaved-Workspace Rules
- **`apply_bookkeeping_profile_rollforward(p_user_id, p_run_id, p_period_label, p_profile_delta, p_carried_forward_balances)`:** `service_role` only. Locks `bookkeeping_runs` and `business_profiles` `FOR UPDATE`; replays idempotently when `applied_to_profile = TRUE`; adds `period_gross_sales_centavos` & `period_expenses_centavos` to YTD totals; updates Cash/Bank/E-Wallet/AR/AP, `last_closed_period`, `carried_forward_balances`, `last_bookkeeping_run_id`, and `vat_threshold_alert = (tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000)`.
- **`update_bookkeeping_run_deliverables(p_user_id, p_workspace_id, p_run_id, p_deliverables, p_profile_delta, p_carried_forward_balances)`:** `service_role` only. Updates `deliverables` and `profile_delta`; if `applied_to_profile = TRUE` and `p_profile_delta IS NOT NULL`, applies incremental YTD diffs (`new - old`), recomputes `vat_threshold_alert`, and updates ending Cash/Bank/E-Wallet/AR/AP + `carried_forward_balances` **only** when `last_bookkeeping_run_id = p_run_id`.
- **Repeat Runs & Interleaved Workspaces (`run-bookkeeping` & `PATCH /api/workspaces/[id]/rows`):**
  - Repeat runs in the same workspace zero out prior applied `profile_delta` sales/expenses before applying the recomputed workspace run so YTD totals are never double-counted.
  - Interleaved multi-workspace edits/runs compute cash/AR/AP/BS diffs relative to the workspace's prior snapshot so balances from other workspaces are preserved accurately.
  - `PATCH /api/workspaces/[id]/rows` auto-recomputes VAT splits when `gross_centavos` changes without explicit VAT fields, auto-clears `math_mismatch`, auto-enables `include_in_books = true` when clearing `duplicate_suspect`, recomputes `computeBookkeepingDeliverables()`, persists via `updateBookkeepingRunDeliverables()`, and returns `{ row, recalculated_summary, deliverables }`.

### Canonical UI Selectors (`375x812` Mobile-First)
- **Checklist & Run:** `doc-check-${category}`, `doc-upload-${category}`, `load-bookkeeping-sample-btn`, `credit-preview-bar`, `run-bookkeeping-btn`, `agent-success-banner`.
- **Deliverables & Inline Edits:** `deliverable-tab-executive`, `deliverable-tab-journals`, `deliverable-tab-ledger`, `deliverable-tab-statements`, `deliverable-tab-recon`, `deliverable-tab-tax`, `deliverable-tab-entries`, `entry-merchant-${id}` (`>= 260px` wide at `375x812`), `entry-gross-${id}`, `export-csv-btn`, `export-xlsx-btn`, `export-pdf-btn`.
- **Profile Summary (`/onboarding`):** `profile-bookkeeping-summary`, `profile-ytd-gross-sales`, `profile-vat-threshold-alert`, `profile-ytd-expenses`, `profile-ytd-net-income`, `profile-cash-bank-ewallet`, `profile-ar-ap`, `profile-last-closed-period`.
