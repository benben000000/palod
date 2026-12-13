# Tingi Platform — Active Build Checklist & Session Log (`tasks/todo.md`)

> [!IMPORTANT]
> **Session Protocol (Mandatory for Coding Agents):**
> 1. Before editing any file, fill in **Section 3 (Active Task Workspace)** with your concrete plan, target file paths, and edge cases to verify.
> 2. Follow **Phases 1–5** strictly in order. Do not skip exit gates.
> 3. Only mark a checkbox `[x]` after running the specified verification command post-edit and recording its observed output in **Section 4 (Verified Completion Log)**.

---

## 1. Phase 0 — Pre-Requisite Blueprint & 13-Doc Foundation

- [x] Finalize & double-check `master_pre_requisite_blueprint.md`
- [x] Create Root Control files (`AGENTS.md`, `.env.example`, `tasks/todo.md`)
- [x] Create Product & PH Domain specs (`docs/PRD.md`, `docs/UI_DESIGN_SYSTEM.md`, `docs/DOMAIN_GLOSSARY.md`)
- [x] Create Architecture, Data, API & AI specs (`docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/API_CONTRACTS.md`, `docs/PROMPTS_AND_SCHEMAS.md`)
- [x] Create Security, Test & Deployment specs (`docs/THREAT_MODEL.md`, `docs/TEST_PLAN.md`, `docs/DEPLOYMENT.md`)

---

## 2. Locked Build Phases (Phases 1–5)

### Phase 1 — Database Schema, RLS & Atomic Credit Bouncer RPCs
**Specs:** `docs/DATA_MODEL.md`, `docs/THREAT_MODEL.md`, `docs/DEPLOYMENT.md`
- [x] Initialize Next.js 16 + TypeScript (`strict: true`) + Tailwind + `shadcn/ui` + `@supabase/ssr` project structure
- [x] Author `supabase/migrations/0001_core_tables.sql` (`business_profiles`, `promo_catalog`, `user_promos`, `payment_intents`, `payment_events`, `credit_ledger`, `workspace_sessions`, `agent_jobs`, `uploaded_artifacts`, `receipt_rows`, `bank_transactions`, `socmed_outputs`, `dtr_rows`, `payroll_runs`, `payroll_run_items`) with `BIGINT` centavos & composite indexes
- [x] Author `supabase/migrations/0002_rls_and_storage.sql` enabling RLS (`auth.uid() = user_id`) on all 15 tables + private bucket `tingi-uploads` path policies (`{auth.uid()}/...`)
- [x] Author `supabase/migrations/0003_atomic_rpcs.sql` (`reserve_credits`, `commit_job`, `complete_partial_job`, `refund_job`, `sweep_expired_reservations`, `activate_sachet_from_payment`) with `FOR UPDATE` FIFO locking, `bucket_allocations` tracking, `+15m` mid-flight expiry grace, and `REVOKE EXECUTE` from `anon`/`authenticated`
- [x] Seed `promo_catalog` (`AiAccountant50`, `AiSocMed50`, `AiPayroll50` at `5000` centavos / `60` cr / `24h`)
- [x] **Phase 1 Exit Gate:** Pass 10-tab `Promise.all` double-spend concurrency test, FIFO bucket stacking test, partial/orphan refund test, and cross-user RLS negative tests

### Phase 2 — Mobile-First App Shell, Onboarding & 0-Credit Editable UI
**Specs:** `docs/PRD.md`, `docs/UI_DESIGN_SYSTEM.md`
- [x] Implement Supabase Auth flows (`(auth)/login`, OTP/Google OAuth callback) & `src/lib/time.ts` (`Asia/Manila`)
- [x] Build 1-Minute Free Business Profile Onboarding wizard (`src/app/(dashboard)/onboarding`)
- [x] Build Sticky Top Sachet Wallet Pill (active agent balance, `HH:MM:SS` countdown, stacked buckets tooltip, Top-Up modal trigger)
- [x] Build 3-Agent Power Trio Dashboard & 9 Action Card grid using `shadcn/ui` strictly
- [x] Build Mobile Batch Dropzone (`browser-image-compression` `max 2048px`/`0.82`, `pdf-lib` encryption check & page counter, upfront credit preview pill)
- [x] Build reusable `@tanstack/react-table` 0-Credit Editable Table (`needs_review`, `math_mismatch`, `duplicate_suspect` badges, debounced `PATCH` auto-save + `localStorage` draft buffer, sticky `"Export (0 Credits)"` bar)
- [x] **Phase 2 Exit Gate:** Zero horizontal page overflow at `375x812` mobile viewport; zero raw unstyled HTML inputs/tables; inline edits persist and recalculate deterministically

### Phase 3 — Backend Bouncer, Signed Uploads, PayMongo & Orphan Sweeper
**Specs:** `docs/ARCHITECTURE.md`, `docs/API_CONTRACTS.md`, `docs/THREAT_MODEL.md`
- [x] Implement `src/lib/supabase/admin.ts` (`import 'server-only'`), `src/lib/bouncer/credit-bouncer.ts`, `data-adapter.ts`, and `rate-limit.ts`
- [x] Implement `GET/POST /api/profile`, `GET /api/wallet`, and `POST /api/uploads/sign` (batch caps + signed PUT URLs)
- [x] Implement `POST /api/payments/checkout` (server-side `promo_catalog` lookup only), `POST /api/payments/webhook/paymongo` (raw-body HMAC + `300s` window + idempotent RPC), and `POST /api/payments/reconcile` (1 req/5s fallback)
- [x] Implement `POST /api/cron/sweep-orphans` (`CRON_SECRET` protected) + `vercel.json` 5-minute cron schedule
- [x] Implement `PATCH /api/workspaces/[id]/rows` (0-credit server recalculation) & `GET /api/workspaces/[id]/export`
- [x] **Phase 3 Exit Gate:** PayMongo test-mode/sandbox webhook grants 60 credits once across 3 webhook replays + reconcile rate limit; invalid HMAC returns `401`

### Phase 4 — Power Trio AI Cards, Deterministic Engines & Exports
**Specs:** `docs/PROMPTS_AND_SCHEMAS.md`, `docs/DOMAIN_GLOSSARY.md`
- [x] Build deterministic engines (`src/lib/engines/centavos.ts`, `vat-pnl.ts`, `ph-payroll.ts`, `export-sanitizer.ts`) and 100% unit test coverage
- [x] Implement `src/lib/ai/gemini-client.ts`, `prompt-sanitizer.ts` (`<untrusted_document>` XML isolation), and Zod schemas for all 9 cards
- [x] Wire `AiAccountant50` routes (`scan-receipts`, `reconcile-ledger`, `generate-pnl`) + intra-workspace Card 1 -> 2 -> 3 chaining + `.csv`/`.xlsx` export
- [x] Wire `AiSocMed50` routes (`product-7day-posts`, `promo-ad-hooks`, `campaign-30day-calendar`) + Taglish/EN `.csv`/`.xlsx` export
- [x] Wire `AiPayroll50` routes (`scan-dtr`, `compute-payroll` with `422 UNRESOLVED_DTR_FLAGS` gate, `generate-payslips`) + `@react-pdf/renderer` 2-up A4 PDF + GCash/Bank CSV export
- [x] **Phase 4 Exit Gate:** All unit tests (integer centavos, overnight `22:00->06:00` DTR, SSS/PhilHealth/Pag-IBIG/MWE caps, formula sanitization) & build pass

### Phase 5 — Adversarial Security Audit, E2E Mobile Suite & Launch Readiness
**Specs:** `docs/THREAT_MODEL.md`, `docs/TEST_PLAN.md`, `docs/DEPLOYMENT.md`
- [x] Run full automated `TEST_PLAN.md` Vitest + SQL concurrency + RLS negative suite (`17/17` passed)
- [x] Run Playwright `375x812` mobile E2E suite (Onboarding -> Purchase -> Upload -> Edit -> Expire -> Verify `403` TopUp Modal + 0-Credit Export + Payroll Blocker & `%PDF-` download)
- [x] Run security negative checks (`=HYPERLINK` CSV export, spoofed `.exe`-as-`.jpg` magic bytes, `>15` PDF pages, cross-user IDOR, zero `.next/static` secret leaks, zero raw HTML controls/UTC date slices)
- [ ] Run `/ponytail-audit` and complete `DEPLOYMENT.md` live-cloud Go/No-Go checklist once production Supabase/Gemini/PayMongo keys are populated in `.env.local`
- [x] **Phase 5 Local v0.1 Gate:** Zero failing automated tests (`17/17` Vitest + `1/1` mobile Playwright E2E), `tsc --noEmit` & `next build --webpack` exit `0`

---

## 3. Bookkeeping Agent Upgrade (M1–M4)

### M1 — DB Schema, Atomic RPCs & Profile Adapter
- [x] Author `supabase/migrations/0005_bookkeeping_agent.sql` (`bookkeeping_runs`, `bookkeeping_entries` with `entry_index`, 12 `business_profiles` rollforward columns, `apply_bookkeeping_profile_rollforward`, `update_bookkeeping_run_deliverables`)
- [x] Update `src/lib/supabase/pglite-harness.ts`, `src/lib/bouncer/data-adapter.ts`, and `src/app/api/profile/route.ts`
- [x] **M1 Verification:** `tests/database-rpcs-and-rls.test.ts` (`12/12` passing)

### M2 — Deterministic Double-Entry Engine & Exporters
- [x] Author `src/lib/engines/bookkeeping-types.ts` (11 `DOCUMENT_CATEGORY_CATALOG` items, 30 `CHART_OF_ACCOUNTS` codes `1010`–`7010`) and `src/lib/engines/bookkeeping.ts` (`computeBookkeepingDeliverables`, `matchBankTransactionsToBookkeeping`, `markDuplicateBookkeepingEntries`, `validateBookkeepingEntryMath`)
- [x] Extend `src/lib/engines/vat-pnl.ts` (RA 11976 classifier, `computeGraduatedIncomeTaxAnnual`, `evaluateVatThreshold` `₱3,000,000` tracker), `src/lib/engines/exporters.ts` (section `.csv` + 8-sheet `.xlsx`), and `src/lib/engines/bookkeeping-pdf.tsx` (3-page A4 PDF)
- [x] **M2 Verification:** `tests/bookkeeping.test.ts` (`15/15` passing; `38/38` total Vitest across 4 files)

### M3 — Backend AI, Sample Fixtures, API Routes & Integration Tests
- [x] Implement `src/lib/ai/schemas.ts`, `src/lib/ai/prompts.ts`, `src/lib/ai/prompt-sanitizer.ts`, `src/lib/ai/gemini-client.ts`, and `src/lib/bookkeeping/sample-fixtures.ts` (7-file PH MSME sample bundle)
- [x] Update `src/app/api/uploads/sign/route.ts` (`<=30` files, `<=15` PDF pages, `.heic`/`.svg` rejection), `src/app/api/agents/[agent]/[card]/route.ts` (`run-bookkeeping`), `src/lib/bouncer/workspace-repo.ts`, `src/app/api/workspaces/[id]/rows/route.ts`, and `src/app/api/workspaces/[id]/export/route.ts`
- [x] **M3 Verification:** `tests/bookkeeping-api.test.ts` (`53/53` Vitest passing, `npm.cmd run typecheck` exit `0`, M3 Gate CLEAN)

### M4 — Mobile Bookkeeping UI, Profile UI & 1:1 Docs Sync
- [x] Implement `src/components/ui/checkbox.tsx`, `src/components/bookkeeping/document-checklist.tsx`, and `src/components/bookkeeping/deliverables-view.tsx`
- [x] Update `src/components/action-cards/editable-data-table.tsx`, `src/app/(dashboard)/agents/[agent]/page.tsx`, `src/app/(dashboard)/page.tsx`, `src/app/(dashboard)/onboarding/page.tsx`, and `src/components/wallet/top-up-modal.tsx`
- [x] Author exhaustive 1:1 `docs/BOOKKEEPING_AGENT_SPEC.md` and sync `docs/PRD.md`, `docs/DATA_MODEL.md`, `docs/API_CONTRACTS.md`, `docs/PROMPTS_AND_SCHEMAS.md`, and `tasks/todo.md`
- [x] **M4 / Final Verification Gate:** Run `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run build`, `tests/e2e/static-hygiene.ts`, and `npx.cmd playwright test` (`375x812` on isolated port `3100`)

### M5 — MiroFish Simulation-Driven Software Upgrades (Sprint 1 + Sprint 2)
- [x] Author `supabase/migrations/0006_mirofish_upgrades.sql` & update `src/lib/supabase/pglite-harness.ts` (`client_profiles`, rollover promos, RA 10173 purge columns, provenance/informal cash columns, payroll `cash_advance_centavos`, atomic client rollforward RPCs)
- [x] Build `src/lib/engines/csv-mapper.ts` (Shopee Income, TikTok Settlement, Lazada Statement, PH Bank/GCash header-aware mapper + `5,000`-row cap + `payout_leak_summary`)
- [x] Implement 0-Credit Deterministic Watermarked Kaliwaan Preview (`/api/agents/accountant/preview-kaliwaan` + `/api/workspaces/[id]/unlock`)
- [x] Implement RA 10173 Raw File Purge (`DELETE /api/workspaces/[id]/artifacts`), Non-CAS Working-Paper banner, and Export Provenance + SHA-256 digest
- [x] Implement Multi-TIN Client Folders (`/api/clients` + per-TIN isolated rollforward under shared wallet)
- [x] Implement `7-Day Rollover` Sachets + Practitioner Pack (`AiAccountant79_7d`, `AiAccountant99_7d`, `AiAccountant499_30d`, `AiSocMed79_7d`, `AiPayroll79_7d`) + `QR Ph` primary checkout + 1-Tap `Palengke Cash` + `Sweldo` `Vale` deduction
- [x] **M5 Verification Gate:** `npm.cmd run typecheck`, `static-hygiene.ts`, `npm.cmd run test`, `npm.cmd run build`, `npx.cmd playwright test`, and `/api/health` on `localhost:3000`

### M6 — Security Hardening, Logout & Anti-Back-Button Session Protection, Loading States & Error Pages
- [x] Implement `src/lib/security/redirect.ts` (`sanitizeRedirectPath`, `verifySameOriginMutation`) and `src/proxy.ts` (CSRF origin check, protected-route server auth gate, global `no-store` / `Vary: Cookie` headers)
- [x] Harden `next.config.ts` (`poweredByHeader: false`, CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`), create `src/app/robots.ts`, fix `/auth/callback` open redirect, sanitize 500 errors in `errors.ts`, and add 5-failure/min login brute-force throttling + max-length password bound
- [x] Fix broken sign-out state & browser Back-button session bypass (`POST /api/auth/logout`, `GET /api/auth/session`, `<SessionGuard />` BFCache/popstate/multi-tab lock, `SachetHeaderBar` full reload + callback, honor `?next=` in `/login`)
- [x] Add `PalodPageLoader` (`loading.tsx`, skeleton shimmer, top progress strip, button press & fade-up micro-animations respecting `prefers-reduced-motion`) and Cattleya-styled `src/app/not-found.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx`
- [x] Add `tests/security-and-ux.test.ts` + `tests/e2e/security-and-ux-e2e.spec.ts` (`375x812`) and pass `typecheck`, `static-hygiene.ts`, `vitest`, `next build`, `playwright test`, and `/api/health`

### M7 — Simulation-Proven Bundle Store, All-Desks Combo, Batch 3-Client Setup & Post-Unlock Upsell
- [x] Author `supabase/migrations/0007_bundle_store.sql` (`Seller3Store249_14d`, `Bookkeeper3Client399_30d`, `DesktopBacklogPro1499_30d`, `NegosyoAllDesks199_7d`, `AiSocMed199_30d`, `AiPayroll199_14d`, multi-desk `all_desks` split activation RPC) & update `src/lib/supabase/pglite-harness.ts`
- [x] Create `src/lib/billing/promo-bundles.ts` and update `src/lib/bouncer/data-adapter.ts`, `/api/payments/checkout`, `/api/payments/reconcile` (dynamic `credits_granted`), and `POST /api/clients` (batch 1–10 folders)
- [x] Upgrade `TopUpModal` (2×2 quick-pick grid + `initialPromoCode` + savings badges within `375x812`), `SachetHeaderBar` (`Active Load` bundle links), `SandboxCheckoutPage`, `WalletPage` (dynamic reconcile grant + bundle shelf), and Dashboard Home (Sachets + Featured Bundles)
- [x] Add 1-click **Setup 3 Folders** dialog + **Post-Unlock Bundle Upsell** bar (`Load 3-Client Desktop · ₱399`, `Load 3-Store Seller · ₱249`) on `/agents/accountant` (`DeliverablesView` + `page.tsx`)
- [x] Add `tests/bundle-store.test.ts` + `tests/e2e/bundle-store-e2e.spec.ts` (`375x812`) and pass `typecheck`, `static-hygiene.ts`, `vitest`, `next build`, `playwright test`, and `/api/health`

### M8 — MiroFish PH MSME "No-Brainer Urgent Agent" Discovery Tournament
- [x] Log M8 plan in `tasks/todo.md` and run 5 parallel OASIS cohort subagents (`Groups A–E`, `N=25` personas × `12` candidates)
- [x] Build `mirofish-sim/agent_discovery/cohort_votes.json` and `mirofish-sim/agent_discovery_engine.py` (`10,000`-MSME × `90`-day Lineup Monte Carlo + SQLite `agent_discovery_*` tables)
- [x] Run `python mirofish-sim/agent_discovery_engine.py` and verify SQLite tables & JSON summary
- [x] Wire `/api/agent-discovery` (`mirofish-sim/server.py`) + Tab 8 (`mirofish-sim/dashboard.html`) and restart `:3005` server cleanly
- [x] Verify `http://127.0.0.1:3005/api/agent-discovery` and `http://127.0.0.1:3000/api/health` return `200 OK`, and deliver HTML simulator + executive report artifacts

### M9 — 4-Desk PH Negosyo OS & Auto-Filled Official Forms
- [x] Log M9 plan, author `supabase/migrations/0008_four_desk_os.sql`, update `pglite-harness.ts` and `promo-bundles.ts` (`'legal'` desk + `NegosyoAllDesks199_7d` `400 cr` = `100 × 4`)
- [x] Build pure deterministic PH statutory engines (`bir-shield.ts`, extended `ph-payroll.ts`, `legal-shield.ts`, `presyo-costing.ts`)
- [x] Build auto-filled official & working PDF form renderers (`official-forms-pdf.tsx`, `payslip-pdf.tsx`) and extend `.XLSX`/`.CSV`/`.DAT` exporters (`exporters.ts`)
- [x] Wire data-adapter, workspace-repo, AI schemas/prompts/client, sample bundles, API routes (`run-bir-shield`, `run-payroll-pro`, `run-legal-shield`, `run-presyo-benta`), 0-credit row `PATCH`, and 0-credit exports
- [x] Upgrade 4-Desk mobile UI (`sachet-header-bar.tsx`, `top-up-modal.tsx`, `dashboard`, `wallet`, `sandbox-checkout`, and `src/components/desks/*`) strictly passing `static-hygiene.ts` & `375x812` mobile viewport
- [x] Update & add Vitest + RLS + Playwright E2E suites (`four-desk-os.test.ts`, `four-desk-os-e2e.spec.ts`), pass `typecheck`, `test`, `build`, `playwright test`, and restart `:3000`

---

## 4. Active Task Workspace *(Fill Before Each Coding Session)*

- **Current Phase / Task:** `Milestone M9 — 4-Desk PH Negosyo OS & Auto-Filled Official Forms`
- **Target Files:**
  - `supabase/migrations/0008_four_desk_os.sql`, `src/lib/supabase/pglite-harness.ts`, `src/lib/billing/promo-bundles.ts`
  - `src/lib/engines/bir-shield.ts`, `src/lib/engines/ph-payroll.ts`, `src/lib/engines/legal-shield.ts`, `src/lib/engines/presyo-costing.ts`, `src/lib/engines/official-forms-pdf.tsx`, `src/lib/engines/exporters.ts`
  - `src/lib/ai/schemas.ts`, `src/lib/ai/prompts.ts`, `src/lib/ai/gemini-client.ts`, `src/lib/samples/four-desk-samples.ts`
  - `src/lib/bouncer/data-adapter.ts`, `src/lib/bouncer/workspace-repo.ts`, `src/app/api/**`
  - `src/components/wallet/*`, `src/components/desks/*`, `src/app/(dashboard)/**`, `src/app/sandbox-checkout/page.tsx`
  - `tests/bundle-store.test.ts`, `tests/four-desk-os.test.ts`, `tests/e2e/bundle-store-e2e.spec.ts`, `tests/e2e/four-desk-os-e2e.spec.ts`
- **Edge Cases & Invariants to Preserve:**
  - Laws 1–5 (`AGENTS.md`): Zero Gemini calls before `reserve_credits()`, integer centavos (`BIGINT`), 0-credit edits & forever-free exports even post-expiry, `Asia/Manila` dates (`toManilaDateString`), `sanitizeSpreadsheetCell()`, and strict RLS (`auth.uid() = user_id`).
  - Anti-Slop UI (`tests/e2e/static-hygiene.ts`) & Backward Compatibility: preserve all existing `Resibo` / `Sweldo` DTR Punch Gate / `bundle-store` / `mobile-flows` testids and behaviors.
- **Planned Verification Commands:** `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run build`, `npx.cmd playwright test`

---

## 5. Verified Completion Log *(Append Command Outputs Here)*

| Date (Asia/Manila) | Phase / Item | Verification Command | Observed Result |
| :--- | :--- | :--- | :--- |
| `2026-11-30` | Phase 0 Blueprint Verification | PowerShell regex check on `master_pre_requisite_blueprint.md` | `13/13` doc instructions verified `>= 1,000` chars (`1,674`–`2,467` chars) |
| `2026-11-30` | Phase 1 Database & Engines | `npm.cmd run test -- tests/database-rpcs-and-rls.test.ts tests/engines.test.ts` | `14/14` tests passed (`6/6` RPC/RLS PGlite tests + `8/8` engine tests) |
| `2026-11-30` | Phases 1–4 Full Vitest Suite | `npm.cmd run test` | `17/17` tests passed across `3` test files (`engines` 8, `database-rpcs-and-rls` 6, `payments-and-security` 3) |
| `2026-11-30` | Typecheck & Production Build | `npm.cmd run typecheck` & `npm.cmd run build` | Both exited `0`; `19` routes compiled cleanly |
| `2026-11-30` | Static Hygiene & Secret Audit | PowerShell scan across `src/` & `.next/static/` | `Secrets: 0 \| RawTags: 0 \| UtcSlice: 0` |
| `2026-11-30` | Phase 5 Mobile `375x812` E2E | `npx.cmd playwright test` | `1 passed (23.0s)` (`tests/e2e/mobile-flows.spec.ts` full MSME lifecycle) |
| `2026-11-30` | Palod Anti-Slop UI Overhaul | Anti-Slop grep + `typecheck` + `test` + `build` + `playwright test` | `Sparkles:0 PillBorders:0 Neon:0 Shadows:0 Emojis:0 RawTags:0 UtcSlice:0`; `17/17` Vitest; `20` routes built; `1 passed (16.6s)` mobile E2E |
| `2026-11-30` | Palod Color Dictionary, Bundled Fonts & Passbook Layout | Design gate + `typecheck` + `test` + `build` + `playwright test` | `Sparkles:0 AlertIcons:0 Slashes:0 BannedColors:0 PillBorders:0 RawTags:0 UtcSlice:0`; `Secrets:0 BundledWoff2:9`; `17/17` Vitest; `1 passed (20.4s)` mobile E2E |
| `2026-11-30` | Palod Bookkeeper Ink & Highlighter Revision | Anti-slop static check + `typecheck` + `test` + `build` + `playwright test` + 6 screenshots | `GreenHex:0 SlopText:0 SlopIcons:0`; `tsc` exit `0`; `17/17` Vitest; `20/20` routes built; `1 passed (18.7s)` mobile E2E; `6/6` screenshots verified |
| `2026-11-30` | Mobile Modal Bottom-Sheets & Cattleya Ledger Slips | `RawTags` check + `typecheck` + `test` + `build` + strengthened `playwright test` + 6 screenshots | `RawTags:0`; `tsc` exit `0`; `17/17` Vitest; `20/20` routes built; `1 passed (15.6s)` (`375x812` modal bounds & `>=260px` merchant input width verified); `6/6` screenshots verified |
| `2026-11-30` | Copy Decluttering & Minimalist Text Pass | `RawTags` check + `typecheck` + `test` + `build` + `playwright test` + 6 screenshots | `RawTags:0`; `tsc` exit `0`; `17/17` Vitest; `20/20` routes built; `1 passed (12.9s)` mobile E2E; `6/6` screenshots verified |
| `2026-11-30` | Full Interactive Demo Mode (`localhost:3000`) | `typecheck` + `test` + `build` + 2-journey `playwright test` + 7 screenshots + `/api/health` | `tsc` exit `0`; `17/17` Vitest; `20/20` routes built; `2 passed` mobile E2E (Onboarding/Lifecycle + Landing/Signup/Profile/Samples/Reconcile/Timer/SignOut); `7/7` screenshots verified; `http://localhost:3000/api/health` `200 OK` |
| `2026-12-01` | Bookkeeping Agent M1–M4 Complete Upgrade | `npm.cmd run typecheck` + `static-hygiene.ts` + `npm.cmd run test` + `npm.cmd run build` + `npx.cmd playwright test` | `tsc` exit `0`; `VIOLATIONS: []`; `53/53` Vitest (`5` files, `0` skipped); `20/20` static pages & all routes built; `23 passed (40.4s)` `375x812` mobile Playwright E2E (`21` Bookkeeping Tiers 1–4 + `2` Mobile Lifecycle/Demo journeys) |
| `2026-12-02` | Milestone M5 MiroFish Simulation Upgrades (Sprint 1 + Sprint 2) | `npm.cmd run typecheck` + `npm.cmd run test` + `npm.cmd run build` + `npx.cmd playwright test` + `/api/health` | `tsc` exit `0`; `static-hygiene` `[]`; `60/60` Vitest (`6` files, `0` skipped); `22/22` static pages & all routes built; `24 passed (45.8s)` `375x812` mobile Playwright E2E (`21` Bookkeeping + `1` M5 Flow + `2` Mobile journeys); `http://127.0.0.1:3000/api/health` `200 OK` (`{"ok":true,"mode":"sandbox","timezone":"Asia/Manila"}`) |
| `2026-12-02` | Milestone M6 Security Hardening, Logout & Anti-Back Session Guard, Loaders & 404/Error Pages | `npm.cmd run typecheck` + `npm.cmd run test` + `npm.cmd run build` + `npx.cmd playwright test` + `/api/health` | `tsc` exit `0`; `static-hygiene` `[]`; `64/64` Vitest (`7` files, `0` skipped); `25/25` static pages + `ƒ Proxy` built; `28 passed (1.8m)` `375x812` mobile Playwright E2E; `http://127.0.0.1:3000/api/health` `200 OK` (`XFO:DENY`, `no-store`) |
| `2026-12-02` | Milestone M7 Sachet & Multi-Client / Multi-Store / All-Desks Bundle Store Upgrade | `npm.cmd run typecheck` + `npm.cmd run test` + `npm.cmd run build` + `npx.cmd playwright test` + `/api/health` | `tsc` exit `0`; `static-hygiene` `[]`; `67/67` Vitest (`8` files, `0` skipped); `25/25` static pages + `ƒ Proxy` built; `30 passed (1.2m)` `375x812` mobile Playwright E2E; `http://127.0.0.1:3000/api/health` `200 OK` |
| `2026-12-02` | Milestone M8 MiroFish PH MSME Urgent-Agent Discovery Tournament | `python mirofish-sim/agent_discovery_engine.py` + `py_compile` + `:3005/api/agent-discovery` + `:3000/api/health` | `25` OASIS personas × `12` candidates (`300` votes + `25` debates/wildcards) & `10,000`-MSME × `90`-day Monte Carlo stored in `oasis_palod.db`; Lineup D (`6.29x` net profit lift vs Baseline); `3005` (`200 OK`, `12/300/25`) & `3000` (`200 OK`) live |
| `2026-12-02` | Milestone M9 4-Desk PH Negosyo OS & Auto-Filled Official Forms | `npm.cmd run typecheck` + `npm.cmd run test` + `npm.cmd run build` + `npx.cmd playwright test` + `/api/health` | `tsc` exit `0`; `static-hygiene` `[]`; `70/70` Vitest (`9` files, `0` skipped); `26/26` static pages + `34` routes + `ƒ Proxy` built; `31/31` Playwright `375x812` mobile E2E passed (`1.4m`); `:3000` & `:3005` live |
