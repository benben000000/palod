# Deployment & Operations Runbook (`docs/DEPLOYMENT.md`)

This runbook covers reproducible local setup, Supabase provisioning, PayMongo Sandbox-to-Live configuration, Vercel deployment with Cron orphan sweeping, and Go/No-Go launch verification.

---

## 1. Local Development Setup

### Prerequisites
- Node.js `22.x` LTS + `pnpm` (`corepack enable`)
- Supabase CLI (`pnpm dlx supabase --version` or native CLI)
- Git + OpenSSL (for generating `CRON_SECRET`)

### Step-by-Step Local Bootstrap
1. **Clone & Install:**
   ```bash
   pnpm install
   cp .env.example .env.local
   ```
2. **Configure `.env.local`:** Fill `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `GEMINI_API_KEY`, `PAYMONGO_SECRET_KEY` (`sk_test_...`), `PAYMONGO_WEBHOOK_SECRET`, and `CRON_SECRET`.
3. **Apply Database Migrations (`supabase/migrations/`):**
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
4. **Seed `promo_catalog` (Mandatory Idempotent Seed):**
   ```sql
   INSERT INTO public.promo_catalog (promo_code, agent_code, display_name, price_centavos, credits_granted, validity_hours, is_active)
   VALUES
     ('AiAccountant50', 'accountant', 'AiAccountant50 (₱50 / 24h · 60 Credits)', 5000, 60, 24, TRUE),
     ('AiSocMed50',     'socmed',     'AiSocMed50 (₱50 / 24h · 60 Credits)',     5000, 60, 24, TRUE),
     ('AiPayroll50',    'payroll',    'AiPayroll50 (₱50 / 24h · 60 Credits)',    5000, 60, 24, TRUE)
   ON CONFLICT (promo_code) DO UPDATE SET
     price_centavos = EXCLUDED.price_centavos,
     credits_granted = EXCLUDED.credits_granted,
     validity_hours = EXCLUDED.validity_hours,
     is_active = EXCLUDED.is_active;
   ```
5. **Local Webhook Tunnel (for PayMongo testing):**
   ```bash
   pnpm dev
   # In a second terminal:
   cloudflared tunnel --url http://localhost:3000
   ```

---

## 2. Supabase Production Provisioning Checklist

1. **Auth Providers:** Under *Authentication -> URL Configuration*, set `Site URL` to `https://<your-vercel-domain>` and add `https://<your-vercel-domain>/auth/callback` (plus `http://localhost:3000/auth/callback` for dev) to Redirect URLs.
2. **Private Storage Bucket:** Verify `tingi-uploads` exists with **`public = false`** and RLS policies (`tingi_uploads_insert_own`, `tingi_uploads_select_own`, `tingi_uploads_delete_own`) active on `storage.objects`.
3. **Storage Lifecycle Cleanup:** Schedule daily cleanup (Supabase Edge/SQL or Vercel Cron) purging `uploaded_artifacts` + storage files where `job_id IS NULL AND created_at < NOW() - INTERVAL '24 hours'`.
4. **RPC Permission Audit:** Run via SQL Editor and confirm **0 rows** returned for `anon` or `authenticated` execute grants:
   ```sql
   SELECT routine_name, grantee, privilege_type
   FROM information_schema.role_routine_grants
   WHERE routine_schema = 'public'
     AND routine_name IN ('reserve_credits','commit_job','complete_partial_job','refund_job','sweep_expired_reservations','activate_sachet_from_payment')
     AND grantee IN ('PUBLIC','anon','authenticated');
   ```

---

## 3. PayMongo Sandbox-to-Live Configuration

1. **Webhook Registration:** In PayMongo Developers Dashboard -> *Webhooks -> Create*:
   - **URL:** `https://<your-vercel-domain>/api/payments/webhook/paymongo`
   - **Event:** Subscribe strictly to **`checkout_session.payment.paid`**.
   - Copy the generated `whsk_...` secret into `PAYMONGO_WEBHOOK_SECRET` on Vercel.
2. **Sandbox E2E Test:** Trigger a ₱50 (`AiAccountant50`) Checkout Session using PayMongo test GCash/QR Ph credentials, verify `payment_intents.status = 'PAID'`, `payment_events` recorded, `user_promos` granted `60` credits expiring in `24h`, and `credit_ledger` contains `CREDIT_GRANT`.
3. **Production Switch:** Swap `sk_test_` / `pk_test_` for `sk_live_` / `pk_live_`, re-create the live webhook secret (`PAYMONGO_WEBHOOK_SECRET`), and set `PAYMONGO_MODE=live`.

---

## 4. Vercel Deployment & Cron Configuration

Create `vercel.json` at the repository root:
```json
{
  "crons": [
    {
      "path": "/api/cron/sweep-orphans",
      "schedule": "*/5 * * * *"
    }
  ]
}
```
- **Environment Variables:** Populate all variables from `.env.example` in Vercel Project Settings (Production & Preview). Ensure `CRON_SECRET` is set so Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` to `/api/cron/sweep-orphans`.
- **Route Timeouts:** Verify every `/api/agents/**` and `/api/workspaces/[id]/export` route exports `export const maxDuration = 60;` and `export const runtime = 'nodejs';`.
- **Operational Alerts:** Monitor Vercel logs for spikes in `AI_PROVIDER_UNAVAILABLE` (`503`), `sweep_expired_reservations` non-zero sweeps (`> 5` in 15m), or `401` signature failures on `/api/payments/webhook/paymongo`.

---

## 5. Go/No-Go Launch & Rollback Checklist

### Go/No-Go Gate
- [ ] All 5 tiers in `docs/TEST_PLAN.md` pass cleanly (`vitest` + `playwright`) on release commit.
- [ ] Security audit (`/ponytail-audit`) clean; zero `NEXT_PUBLIC_` secret leaks in `.next/static/`.
- [ ] Live ₱50 PayMongo smoke test (1 receipt scan + 1 inline edit + 1 `.xlsx` export) verified end-to-end.

### Migration & Release Rollback Plan
1. **App Regression:** Instant rollback via Vercel Dashboard (*Deployments -> Promote Previous Production Deployment*).
2. **Database Migration Issue:** Never drop production ledger tables (`credit_ledger`, `user_promos`, `payment_events`). Deploy a forward-fix SQL migration (`0004_hotfix.sql`) via `supabase db push` or temporarily toggle `promo_catalog.is_active = FALSE` to pause new purchases cleanly during hotfix.
