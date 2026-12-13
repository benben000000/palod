# AGENTS.md — Tingi Platform Master Coding-Agent Ruleset

This file is the **non-negotiable engineering constitution** for every AI coding agent and developer working in the **Tingi Prepaid "Sachet" AI Agent Platform (Demo v1)** repository. Violation of any rule below is an automatic rejection criterion.

---

## 1. Mandatory Read-Before-Code Index

Before writing, editing, or refactoring **any** code or SQL migration, read `tasks/todo.md` and the relevant specification files in `/docs`:

| Document | Scope & Authority |
| :--- | :--- |
| [master_pre_requisite_blueprint.md](./master_pre_requisite_blueprint.md) | Master architectural thesis, 7 invariants, failure modes, build sequence |
| [docs/PRD.md](./docs/PRD.md) | Demo v1 scope, 9 Action Cards, FIFO sachet economics, edge cases, non-goals |
| [docs/UI_DESIGN_SYSTEM.md](./docs/UI_DESIGN_SYSTEM.md) | `375px` mobile-first layout, Cattleya & Cobalt tokens, `shadcn/ui` contracts, 6 interactive states |
| [docs/UI_DICTIONARY.md](./docs/UI_DICTIONARY.md) | Palod UI Dictionary, bundled typography, folder-tab/passbook metaphors, Anti-Slop bans |
| [docs/COLOR_DICTIONARY.md](./docs/COLOR_DICTIONARY.md) | Sari-Sari Ballpen & Signboard color palette (`#1D3557`, `#F4F6F9`, `#E5A00D`), WCAG contrast rules |
| [docs/DOMAIN_GLOSSARY.md](./docs/DOMAIN_GLOSSARY.md) | PH BIR (12% VAT / 8% Flat), DOLE labor, SSS/PhilHealth/Pag-IBIG, Taglish lexicon |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | Unified Next.js + Supabase stack, trust boundaries, Backend Bouncer, PayMongo |
| [docs/DATA_MODEL.md](./docs/DATA_MODEL.md) | PostgreSQL DDL (`BIGINT` centavos), RLS policies, PL/pgSQL atomic RPCs |
| [docs/API_CONTRACTS.md](./docs/API_CONTRACTS.md) | Route handlers, `Idempotency-Key`, Zod payloads, standard error code registry |
| [docs/PROMPTS_AND_SCHEMAS.md](./docs/PROMPTS_AND_SCHEMAS.md) | Hidden prompts, `<untrusted_document>` tags, Zod schemas, deterministic TS math |
| [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) | STRIDE controls, double-spend prevention, injection defense, negative tests |
| [docs/TEST_PLAN.md](./docs/TEST_PLAN.md) | 5-tier pass/fail Vitest + RLS + Playwright mobile verification suites |
| [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) | Local dev, Supabase CLI migrations, PayMongo webhook setup, Vercel cron runbook |

---

## 2. Session & Planning Protocol

1. **Plan Mode First:** Before making multi-file edits, adding database migrations, altering credit/payment logic, or modifying AI schemas, write your step-by-step plan and target file list in `tasks/todo.md`.
2. **Respect Locked Phases:** Follow Phases 1–5 in `tasks/todo.md` sequentially. Do not build Phase 4 AI routes before Phase 1 database RPCs and Phase 3 Backend Bouncer primitives exist.
3. **Minimal, Focused Diffs:** Prefer native framework features over unnecessary abstractions. Keep validation strictly intact at trust boundaries. Run `/ponytail full` during implementation and `/ponytail-audit` before Phase 5 sign-off (if installed).

---

## 3. Locked Tech Stack & UI Library Constraints

- **Framework:** Next.js 16 (App Router) + React 19 + TypeScript (`"strict": true`). Zero `any` casts on API boundaries or financial math.
- **UI Components:** Tailwind CSS + **`shadcn/ui`** + `lucide-react` + **`@tanstack/react-table`**.
  - **STRICT RULE:** Never render raw unstyled HTML `<input>`, `<select>`, `<textarea>`, `<button>`, or `<table>` elements outside `src/components/ui/**`. Always compose `shadcn/ui` primitives (`Input`, `Select`, `Button`, `Dialog`, `Table`, `Badge`).
  - **ANTI-SLOP UI RULE (`docs/UI_DICTIONARY.md` & `docs/COLOR_DICTIONARY.md`):** Never use `<Sparkles>` icons, emojis, glowing drop-shadows, `//` pseudo-brutalist labels, boxed icon alerts, Claude beige/terracotta (`#F6F4EF`/`#C84B31`), neon colors (`teal-*`/`cyan-*`/`emerald-*`/`indigo-*`/`violet-*`/`purple-*`), or outlined `rounded-full border` pill badges anywhere in `src/`. Use bundled `Bricolage Grotesque` + `DM Sans` + `IBM Plex Mono` with the Sari-Sari Cobalt (`#1D3557`), Cool Paper (`#F4F6F9`), and Mango (`#E5A00D`) system.
- **Database, Auth & Storage:** **`@supabase/ssr`** + `@supabase/supabase-js`.
  - User-scoped queries must run with the SSR user client so PostgreSQL Row-Level Security (`auth.uid() = user_id`) is always enforced.
  - **NEVER** install Prisma, Drizzle, or Better Auth alongside Supabase RLS; mixing ORMs/auth providers breaks `auth.uid()` in RLS policies.
  - Any helper importing `SUPABASE_SERVICE_ROLE_KEY` **must** live in `src/lib/supabase/admin.ts` (or `src/lib/bouncer/**`) and declare `import 'server-only'` on line 1.
- **AI SDK:** Vercel AI SDK (`ai`, `@ai-sdk/google`) + `zod` using `generateObject()` for structured extraction and generation. Never parse raw regex-scraped LLM markdown for tabular outputs.
- **Payments:** **PayMongo** Checkout Sessions + raw-body HMAC webhook (`Paymongo-Signature`). Never accept promo prices or credit quantities from client request bodies.
- **Documents & Compression:** `browser-image-compression`, `pdf-lib`, `xlsx` (SheetJS), `@react-pdf/renderer`.

---

## 4. The 5 Hard Engineering Laws

### Law 1 — Credit Bouncer Law (Atomic Two-Phase Reservation)
- **NEVER** execute a Gemini API call before reserving credits in PostgreSQL via `reserve_credits(p_user_id, p_workspace_id, p_agent_code, p_action_card, p_required_credits, p_idempotency_key)` using `SELECT ... FOR UPDATE` FIFO locking on `user_promos`.
- **NEVER** deduct credits *after* AI execution, and **NEVER** permanently burn credits on failed requests.
- Every AI execution route **must** wrap work in a `try / catch / finally` flow calling exactly one terminal RPC:
  - `commit_job(p_job_id)` when 100% of items succeed.
  - `complete_partial_job(p_job_id, p_refund_credits, p_reason)` when some items in a batch fail OCR/validation.
  - `refund_job(p_job_id, p_reason)` when upstream AI/system failure aborts the run.
- Every execution route must trigger `sweep_expired_reservations` lazily (and Vercel Cron runs `/api/cron/sweep-orphans` every 5 minutes) to recover any `RESERVED` job older than `180 seconds`.

### Law 2 — Deterministic Centavo Math Law ("AI Extracts, Code Calculates")
- All monetary values in PostgreSQL (`BIGINT`) and TypeScript (`number` integer) **must be integer centavos** (`₱50.00 = 5000`, `₱1.00 = 100`). Never store or sum PHP currency using IEEE-754 floating-point decimals.
- LLMs (`gemini-2.5-flash`, `gemini-2.5-pro`) are **strictly forbidden** from computing P&L sums, VAT splits, overtime pay, night differentials, SSS/PhilHealth/Pag-IBIG brackets, or BIR withholding tax.
- All financial arithmetic must run inside pure, unit-tested deterministic modules (`src/lib/engines/vat-pnl.ts`, `src/lib/engines/ph-payroll.ts`, `src/lib/engines/centavos.ts`).

### Law 3 — 0-Credit Edit & Forever-Free Export Law
- `PATCH /api/workspaces/[id]/rows` (inline cell editing, resolving `needs_review`, clearing `duplicate_suspect`) and `GET /api/workspaces/[id]/export` (`.csv`, `.xlsx`, `.pdf`) **must cost 0 Credits forever**.
- Expiry (`user_promos.expires_at <= NOW()`) **only** blocks starting new credit-spending AI Action Cards (`403 PROMO_EXPIRED`). Users must always retain full edit and export access to all previously generated workspaces.

### Law 4 — `Asia/Manila` Time Law (`UTC+8`)
- Store database event timestamps in `TIMESTAMPTZ` (UTC), but compute **all** business calendar dates (`transaction_date`, `work_date`, 15th/30th payroll cutoffs, 30-day social calendars) in `Asia/Manila` via `src/lib/time.ts`.
- **NEVER** use `new Date().toISOString().slice(0, 10)` for Philippine business dates (it shifts late-night or early-morning Manila timestamps by ±1 day).

### Law 5 — Zero-Trust Security Hygiene Law
- **Secrets:** Never prefix `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `GEMINI_API_KEY`, `PAYMONGO_SECRET_KEY`, `PAYMONGO_WEBHOOK_SECRET`, or `CRON_SECRET` with `NEXT_PUBLIC_`.
- **Prompt Isolation:** Wrap all OCR/CSV/user-uploaded text in `<untrusted_document>...</untrusted_document>` XML tags inside prompts. Grant the LLM **zero** database or tool-calling capabilities.
- **Uploads:** Never proxy raw camera images or multi-page PDFs through Next.js API routes (Vercel 4.5 MB limit). Always compress client-side and upload directly to private bucket `tingi-uploads` via signed URLs after checking magic bytes and caps (`20` images / `15` PDF pages / `1,000` CSV rows).
- **Exports:** Pass every string cell exported to `.csv` or `.xlsx` through `sanitizeSpreadsheetCell()` (`src/lib/engines/export-sanitizer.ts`) to neutralize leading `=`, `+`, `-`, `@`, `\t`, and `\r` formula-injection payloads.

---

## 5. Verification Before Completion

No task in `tasks/todo.md` may be checked off `[x]` unless you have:
1. Run the relevant Vitest / Playwright / SQL verification command **after** your final edit.
2. Observed all assertions pass (never claim tests passed from memory or with skipped assertions).
3. Logged the exact command and observed output in `tasks/todo.md`.
