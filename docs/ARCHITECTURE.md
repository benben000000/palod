# System Architecture (`docs/ARCHITECTURE.md`) — Tingi Demo v1

## 1. Architecture Decision Record (ADR-001): Unified TypeScript Full-Stack
**Decision:** Build Tingi Demo v1 on a single unified **Next.js 16 (App Router) + TypeScript (`strict: true`) + `@supabase/ssr` + Supabase PostgreSQL (RLS + PL/pgSQL RPCs) + Supabase Private Storage + Vercel AI SDK (`@ai-sdk/google`, `zod`) + PayMongo Checkout/Webhooks** codebase deployed on Vercel.

**Why Alternatives Were Rejected:**
1. *Prisma + Better Auth alongside Supabase Storage/RLS:* Breaks Supabase's native `auth.uid()` inside PostgreSQL Row-Level Security unless custom JWT bridging is maintained across every request.
2. *Separate Python FastAPI Backend:* Doubles auth synchronization, CORS surface, cold-start latency, and deployment pipelines with zero benefit for Demo v1 because `@ai-sdk/google`, `zod`, `xlsx`, `@react-pdf/renderer`, and deterministic centavo engines run natively in TypeScript.

---

## 2. High-Level System Topology & Trust Boundaries

```mermaid
flowchart TB
    subgraph Client["Boundary A: Browser Client (Untrusted, 375px Mobile-First)"]
        UI["Next.js App Router + shadcn/ui + @tanstack/react-table"]
        Comp["browser-image-compression (<=2048px) & pdf-lib Page Counter"]
    end

    subgraph Vercel["Boundary B: Next.js Route Handlers / Backend Bouncer (Trusted Server)"]
        Sign["/api/uploads/sign (Caps + Signed PUT URL)"]
        Bouncer["src/lib/bouncer (Auth + Lazy Sweep + Idempotency + RPC Reserve)"]
        AI["src/lib/ai (p-limit(3) + 25s AbortController + XML Fencing + Zod)"]
        Engines["src/lib/engines (centavos, vat-pnl, ph-payroll, export-sanitizer, PDF)"]
        Pay["/api/payments/checkout, /reconcile & /webhook/paymongo (HMAC)"]
        Cron["/api/cron/sweep-orphans (Every 5m, CRON_SECRET)"]
    end

    subgraph Supabase["Boundary C: Supabase Data & Storage Plane"]
        RLS["PostgreSQL 15+ (RLS auth.uid() = user_id + BIGINT centavos)"]
        RPC["SECURITY DEFINER RPCs (service_role only, FOR UPDATE FIFO)"]
        Bucket["Private Storage Bucket: tingi-uploads ({user_id}/{workspace_id}/...)"]
    end

    subgraph External["Boundary D: External Providers"]
        PM["PayMongo API (GCash, Maya, QR Ph)"]
        Gemini["Google Gemini API (2.5-flash & 2.5-pro)"]
    end

    UI --> Comp
    Comp -->|"1. Metadata pre-flight"| Sign
    Sign -->|"2. Signed PUT URL"| Comp
    Comp -->|"3. Direct PUT (Bypasses 4.5MB Vercel limit)"| Bucket
    UI -->|"4. Run Action Card + Idempotency-Key"| Bouncer
    Bouncer -->|"5. Reserve / Commit / Refund"| RPC
    Bouncer --> AI
    AI -->|"6. Read file bytes"| Bucket
    AI -->|"7. Untrusted XML prompt + Zod"| Gemini
    AI -->|"8. Extracted raw fields"| Engines
    Engines -->|"9. Verified rows"| RLS
    UI -->|"Checkout / Reconcile"| Pay
    Pay <--> PM
    Cron --> RPC
```

---

## 3. The 5 Core Subsystems

### 3.1 Direct-to-Storage Upload Pipeline (`src/app/api/uploads/sign/route.ts`)
Vercel Serverless Functions enforce a **4.5 MB** HTTP request body limit. Therefore, raw images and PDFs **never** transit Next.js Route Handlers:
1. Client compresses camera photos (`maxWidthOrHeight: 2048`, `initialQuality: 0.82`) and rejects `.heic`/`.heif` before upload.
2. Client inspects PDFs via `pdf-lib` (`ignoreEncryption: false`), rejecting encrypted PDFs and capturing exact `page_count`.
3. Client calls `POST /api/uploads/sign` with file metadata (`filename`, `mime_type`, `byte_size`, `page_count`, `sha256`).
4. Server enforces hard caps (`MAX_BATCH_IMAGES=20`, `MAX_BATCH_PDF_PAGES=15`, `MAX_BATCH_CSV_ROWS=1000`, max `10 MB` per compressed artifact), creates `uploaded_artifacts` (`job_id = NULL`), and issues short-lived (`120s`) Supabase Storage signed PUT URLs scoped strictly to `{user_id}/{workspace_id}/{artifact_id}.{ext}`.
5. **Orphan Artifact Cleanup:** Daily maintenance deletes `uploaded_artifacts` (and their Storage objects) where `job_id IS NULL AND created_at < NOW() - INTERVAL '24 hours'`.

### 3.2 The Backend Bouncer (`src/lib/bouncer/`)
Every paid Action Card route (`/api/agents/{accountant|socmed|payroll}/{card}`) executes this exact lifecycle:
1. **Authenticate & Gate:** `supabase.auth.getUser()` must return a valid user; verify `business_profiles` exists (`428 PROFILE_INCOMPLETE` if missing).
2. **Pre-Flight File & Ownership Validation:** Verify every referenced `artifact_id` belongs to `user_id` and `workspace_id`, download bytes from `tingi-uploads`, validate **magic bytes** (`FF D8 FF` JPEG, `89 50 4E 47` PNG, `52 49 46 46` WEBP, `25 50 44 46` PDF, valid UTF-8 text for CSV), and recompute authoritative credit cost server-side (never trusting client credit counts).
3. **Lazy Orphan Sweep:** Call `sweep_expired_reservations(user_id, 180)` to immediately refund any stuck `RESERVED` job older than `180 seconds` (`3 minutes`) before checking balance.
4. **Atomic Reservation (`reserve_credits`):** Executes inside PostgreSQL `FOR UPDATE` FIFO locking (`ORDER BY expires_at ASC`), deduplicating on `(user_id, idempotency_key)` and recording exact per-bucket deductions inside `agent_jobs.bucket_allocations`. Returns `402 INSUFFICIENT_CREDITS` or `403 PROMO_EXPIRED` if unavailable.
5. **Bounded Parallel AI Execution:** Uses `p-limit(3)` concurrency and a `25,000 ms` `AbortController` per Gemini call (with max `1` jittered retry on HTTP `429`/`503`).
6. **Guaranteed Terminal Resolution (`try / catch / finally`):**
   - `100%` items succeeded -> `commit_job(job_id)`
   - Partial items failed (`> 0` valid, `> 0` failed) -> `complete_partial_job(job_id, failed_credits, reason)`
   - `0` items succeeded or unexpected exception -> `refund_job(job_id, reason)`

### 3.3 PayMongo Payment & Reconciliation Pipeline (`src/app/api/payments/`)
- **Server-Only Catalog Lookup:** `POST /api/payments/checkout` accepts **only** `{ promo_code }` and reads `price_centavos` (`5000`), `credits_granted` (`60`), and `validity_hours` (`24`) from `promo_catalog`.
- **Webhook Verification (`/api/payments/webhook/paymongo`):**
  1. Read raw request text (`await req.text()`) — never parse JSON before HMAC check.
  2. Parse `Paymongo-Signature` header (`t=<ts>,te=<test_sig>,li=<live_sig>`), select signature matching `PAYMONGO_MODE`, verify timestamp freshness (`|now - ts| <= 300s`), and compare `HMAC-SHA256(secret, ts + '.' + rawBody)` via `crypto.timingSafeEqual`.
  3. On `checkout_session.payment.paid`, call `activate_sachet_from_payment(event_id, session_id, paid_centavos)` which enforces `UNIQUE(provider_event_id)` in `payment_events` and locks `payment_intents` (`FOR UPDATE`) so retries never double-grant.
- **Redirect-Drop Fallback (`/api/payments/reconcile`):** Rate-limited to `1 req / 5s` per `payment_intent_id`. Queries PayMongo Retrieve Checkout Session API directly; if `paid` and still `PENDING` locally, calls `activate_sachet_from_payment` with a synthetic deterministic event key `reconcile:{session_id}`.

### 3.4 Deterministic Calculation & Sanitized Export Layer (`src/lib/engines/`)
- **`centavos.ts`:** Integer-only arithmetic helpers, PHP formatter (`₱1,234.50`), and `Math.round` boundary guards.
- **`vat-pnl.ts`:** Receipt equation verification (`vatable + vat + exempt + zero_rated == gross`, `±1` centavo tolerance), duplicate fingerprint detection, bank/GCash `±3 day` centavo matching, and P&L + 12% VAT / 8% Flat Tax / 3% Percentage Tax aggregation.
- **`ph-payroll.ts`:** Overnight shift duration (`out < in => +1440m`), Night Differential (`22:00–06:00`), OT/Holiday multipliers, and 2025/2026 SSS, PhilHealth, Pag-IBIG, and BIR TRAIN/MWE deduction calculators.
- **`export-sanitizer.ts`:** Neutralizes spreadsheet formula injection (`/^[=+\-@\t\r]/` prefixed with `'`) for `xlsx`/`.csv`, and streams 2-up A4 PDF payslips via `@react-pdf/renderer`.

### 3.5 Observability, Route Budgets & Cron Sweeper
- **Function Budgets:** Set `export const maxDuration = 60;` and `export const runtime = 'nodejs';` on all `/api/agents/**` and `/api/workspaces/[id]/export` routes (Edge runtime is disabled because `@react-pdf/renderer`, `xlsx`, and raw crypto HMAC require Node APIs).
- **Cron Protection:** `vercel.json` invokes `POST /api/cron/sweep-orphans` every `5 minutes` (`*/5 * * * *`) authenticated via `Authorization: Bearer ${CRON_SECRET}`.
- **Structured Logging:** Log `{ request_id, user_id_hash, job_id, action_card, status, duration_ms, credits_delta }` as single-line JSON—never log receipt OCR text, TINs, employee salaries, or API secrets.
