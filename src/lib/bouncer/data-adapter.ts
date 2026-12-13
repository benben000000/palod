import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { cookies } from 'next/headers';
import {
  ALL_PROMO_CODES,
  type AgentCode,
  type PromoCatalogAgentCode,
  type PromoCode,
} from '@/lib/billing/promo-bundles';
import { createSupabaseAdminClient, isSandboxMode } from '@/lib/supabase/admin';
import { createTingiPglite, ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { TaxRegime as VatTaxRegime } from '@/lib/engines/vat-pnl';
import type { StatutorySplitMode as PayrollSplitMode } from '@/lib/engines/ph-payroll';
import { formatManilaDateTime, toManilaDateString } from '@/lib/time';
import { TingiApiError } from './errors';

export { ALL_PROMO_CODES, type AgentCode, type PromoCatalogAgentCode, type PromoCode };

export const SANDBOX_COOKIE_NAME = 'tingi_sandbox_uid';
export const DEFAULT_SANDBOX_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DEFAULT_SANDBOX_EMAIL = 'demo-msme@tingi.test';
export const VAT_REGISTRATION_THRESHOLD_CENTAVOS = 300_000_000; // PHP 3,000,000.00

export type BookkeepingFlowDirection =
  | 'INCOMING'
  | 'OUTGOING'
  | 'TREASURY'
  | 'PRIOR'
  | 'PRIOR_BALANCE';

export type BookkeepingPaymentChannel =
  | 'CASH'
  | 'BANK'
  | 'EWALLET'
  | 'AR'
  | 'AP'
  | 'ACCOUNTS_RECEABLE'
  | 'ACCOUNTS_PAYABLE'
  | 'CREDIT_AP_AR'
  | 'NON_CASH'
  | 'OTHER';

export interface CarriedForwardBalances {
  cash_on_hand_centavos?: number;
  bank_balance_centavos?: number;
  ewallet_balance_centavos?: number;
  ar_balance_centavos?: number;
  ap_balance_centavos?: number;
  inventory_centavos?: number;
  fixed_assets_centavos?: number;
  property_equipment_centavos?: number;
  accumulated_depreciation_centavos?: number;
  owner_equity_centavos?: number;
  owners_capital_centavos?: number;
  retained_earnings_centavos?: number;
  ytd_gross_sales_centavos?: number;
  ytd_expenses_centavos?: number;
  ytd_net_income_centavos?: number;
  last_period_end?: string | null;
}

export interface BusinessProfileRecord {
  user_id: string;
  business_name: string;
  tin: string | null;
  industry: string;
  tax_regime: VatTaxRegime;
  pay_frequency: 'SEMI_MONTHLY' | 'WEEKLY' | 'MONTHLY';
  statutory_split_mode: PayrollSplitMode;
  brand_voice: 'TAGLISH_FRIENDLY' | 'ENGLISH_PROFESSIONAL' | 'TAGALOG_WARM';
  target_audience: string;
  primary_platform: 'FACEBOOK' | 'TIKTOK' | 'INSTAGRAM';
  timezone: 'Asia/Manila';
  // Cumulative bookkeeping rollforward fields (0005_bookkeeping_agent.sql)
  ytd_gross_sales_centavos: number;
  ytd_expenses_centavos: number;
  ytd_net_income_centavos: number;
  cash_on_hand_centavos: number;
  bank_balance_centavos: number;
  ewallet_balance_centavos: number;
  ar_balance_centavos: number;
  ap_balance_centavos: number;
  last_closed_period: string | null;
  carried_forward_balances: CarriedForwardBalances;
  vat_threshold_alert: boolean;
  last_bookkeeping_run_id: string | null;
}

export interface UpsertBusinessProfileInput {
  business_name: string;
  tin: string | null;
  industry: string;
  tax_regime: VatTaxRegime;
  pay_frequency: 'SEMI_MONTHLY' | 'WEEKLY' | 'MONTHLY';
  statutory_split_mode: PayrollSplitMode;
  brand_voice: 'TAGLISH_FRIENDLY' | 'ENGLISH_PROFESSIONAL' | 'TAGALOG_WARM';
  target_audience: string;
  primary_platform: 'FACEBOOK' | 'TIKTOK' | 'INSTAGRAM';
  // Optional overrides; omitted keys preserve existing DB values on conflict
  ytd_gross_sales_centavos?: number;
  ytd_expenses_centavos?: number;
  ytd_net_income_centavos?: number;
  cash_on_hand_centavos?: number;
  bank_balance_centavos?: number;
  ewallet_balance_centavos?: number;
  ar_balance_centavos?: number;
  ap_balance_centavos?: number;
  last_closed_period?: string | null;
  carried_forward_balances?: CarriedForwardBalances;
}

export interface BookkeepingEntryRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  source_artifact_id: string | null;
  document_category: string;
  flow_direction: BookkeepingFlowDirection;
  ra11976_doc_class: string;
  merchant_or_counterparty: string;
  tin: string | null;
  document_number: string | null;
  transaction_date: string; // YYYY-MM-DD (Asia/Manila)
  coa_code: string;
  payment_channel: BookkeepingPaymentChannel | string;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  withholding_tax_centavos: number;
  provenance: 'OCR_VERIFIED' | 'CSV_IMPORTED' | 'USER_EDITED' | 'INFORMAL_PALENGKE_CASH';
  is_informal_cash: boolean;
  confidence_score: number;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  needs_review: boolean;
  include_in_books: boolean;
  is_user_edited: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientProfileRecord {
  id: string;
  user_id: string;
  business_name: string;
  tin: string | null;
  industry: string;
  tax_regime: VatTaxRegime;
  ytd_gross_sales_centavos: number;
  ytd_expenses_centavos: number;
  ytd_net_income_centavos: number;
  cash_on_hand_centavos: number;
  bank_balance_centavos: number;
  ewallet_balance_centavos: number;
  ar_balance_centavos: number;
  ap_balance_centavos: number;
  last_closed_period: string | null;
  carried_forward_balances: CarriedForwardBalances;
  vat_threshold_alert: boolean;
  last_bookkeeping_run_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateClientProfileInput {
  business_name: string;
  tin: string | null;
  industry?: string;
  tax_regime: VatTaxRegime;
  cash_on_hand_centavos?: number;
  bank_balance_centavos?: number;
  ewallet_balance_centavos?: number;
  ar_balance_centavos?: number;
  ap_balance_centavos?: number;
}

export interface BookkeepingProfileDelta {
  period_gross_sales_centavos: number;
  period_expenses_centavos: number;
  period_net_income_centavos: number;
  ending_cash_on_hand_centavos: number;
  ending_bank_balance_centavos: number;
  ending_ewallet_balance_centavos: number;
  ending_ar_balance_centavos: number;
  ending_ap_balance_centavos: number;
}

export interface BookkeepingRunRecord<TDeliverables = Record<string, unknown>> {
  id: string;
  user_id: string;
  workspace_id: string;
  client_profile_id: string | null;
  job_id: string | null;
  period_start: string; // YYYY-MM-DD
  period_end: string; // YYYY-MM-DD
  period_label: string;
  tax_regime: VatTaxRegime;
  checked_categories: string[];
  opening_balances: CarriedForwardBalances;
  deliverables: TDeliverables;
  profile_delta: BookkeepingProfileDelta;
  applied_to_profile: boolean;
  created_at: string;
  updated_at: string;
}

export interface SaveBookkeepingRunInput<TDeliverables = Record<string, unknown>> {
  userId: string;
  workspaceId: string;
  clientProfileId?: string | null;
  jobId: string | null;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  taxRegime: VatTaxRegime;
  checkedCategories: string[];
  openingBalances: CarriedForwardBalances;
  deliverables: TDeliverables;
  profileDelta: BookkeepingProfileDelta;
}

export interface CreateBookkeepingEntryInput {
  source_artifact_id: string | null;
  document_category: string;
  flow_direction: BookkeepingFlowDirection;
  ra11976_doc_class: string;
  merchant_or_counterparty: string;
  tin: string | null;
  document_number: string | null;
  transaction_date: string;
  coa_code: string;
  payment_channel: BookkeepingPaymentChannel | string;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  withholding_tax_centavos: number;
  provenance?: 'OCR_VERIFIED' | 'CSV_IMPORTED' | 'USER_EDITED' | 'INFORMAL_PALENGKE_CASH';
  is_informal_cash?: boolean;
  confidence_score: number;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  needs_review: boolean;
  include_in_books: boolean;
  notes?: string | null;
}

export interface UpdateBookkeepingEntryPatch {
  merchant_or_counterparty?: string;
  tin?: string | null;
  document_number?: string | null;
  transaction_date?: string;
  document_category?: string;
  flow_direction?: BookkeepingFlowDirection;
  ra11976_doc_class?: string;
  coa_code?: string;
  payment_channel?: BookkeepingPaymentChannel | string;
  gross_centavos?: number;
  vatable_sales_centavos?: number;
  vat_amount_centavos?: number;
  vat_exempt_centavos?: number;
  zero_rated_centavos?: number;
  withholding_tax_centavos?: number;
  provenance?: 'OCR_VERIFIED' | 'CSV_IMPORTED' | 'USER_EDITED' | 'INFORMAL_PALENGKE_CASH';
  is_informal_cash?: boolean;
  math_mismatch?: boolean;
  duplicate_suspect?: boolean;
  needs_review?: boolean;
  include_in_books?: boolean;
  notes?: string | null;
}

export interface ApplyBookkeepingRollforwardInput {
  userId: string;
  runId: string;
  periodLabel: string;
  periodEnd?: string;
  profileDelta: BookkeepingProfileDelta;
  carriedForwardBalances: CarriedForwardBalances;
}

export interface ApplyBookkeepingRollforwardResult {
  applied: boolean;
  idempotent_replay: boolean;
  profile: BusinessProfileRecord;
}

export interface WalletBucket {
  id: string;
  agent_code: AgentCode;
  promo_code: PromoCode;
  credits_remaining: number;
  credits_total: number;
  expires_at: string;
  seconds_remaining: number;
}

export interface WalletSnapshot {
  balances: Record<AgentCode, number>;
  active_buckets: WalletBucket[];
  expired_agents: AgentCode[];
  recent_ledger: Array<{
    id: number;
    agent_code: AgentCode;
    entry_type: string;
    delta_credits: number;
    note: string | null;
    created_at: string;
  }>;
}

export interface UploadedArtifactRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  page_count: number;
  sha256_hash: string;
}

export interface ReceiptRowRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  artifact_id: string | null;
  merchant_name: string;
  tin: string | null;
  or_si_number: string | null;
  transaction_date: string;
  bir_category: string;
  vat_classification: 'VATABLE' | 'VAT_EXEMPT' | 'ZERO_RATED' | 'NON_VAT_RECEIPT';
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  confidence_score: number;
  needs_review: boolean;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  include_in_pnl: boolean;
  is_user_edited: boolean;
}

export interface BankTransactionRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  transaction_date: string;
  description: string;
  reference_no: string | null;
  debit_centavos: number;
  credit_centavos: number;
  running_balance_centavos: number | null;
  match_status: 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT';
  matched_receipt_id: string | null;
  is_user_edited: boolean;
}

export interface SocmedOutputRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  card_type: 'product-7day-posts' | 'promo-ad-hooks' | 'campaign-30day-calendar';
  day_index: number;
  scheduled_date: string | null;
  platform: string;
  content_angle: string;
  headline_or_hook: string;
  taglish_caption: string;
  english_caption: string;
  hashtags: string[];
  cta_text: string;
  is_user_edited: boolean;
}

export interface DtrRowRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  employee_name_raw: string;
  work_date: string;
  time_in: string | null;
  time_out: string | null;
  break_minutes: number;
  day_type: 'REGULAR' | 'REST_DAY' | 'SPECIAL_HOLIDAY' | 'REGULAR_HOLIDAY';
  worked_minutes: number;
  night_diff_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  confidence_score: number;
  needs_review: boolean;
  review_reason: string | null;
  is_user_edited: boolean;
}

export interface PayrollRunItemRecord {
  id: string;
  user_id: string;
  payroll_run_id: string;
  employee_name: string;
  payout_account: string | null;
  daily_rate_centavos: number;
  is_minimum_wage_earner: boolean;
  regular_pay_centavos: number;
  overtime_pay_centavos: number;
  night_diff_centavos: number;
  holiday_pay_centavos: number;
  late_deduction_centavos: number;
  gross_pay_centavos: number;
  sss_ee_centavos: number;
  sss_er_centavos: number;
  philhealth_ee_centavos: number;
  philhealth_er_centavos: number;
  pagibig_ee_centavos: number;
  pagibig_er_centavos: number;
  withholding_tax_centavos: number;
  cash_advance_centavos?: number;
  pay_type?: 'DAILY' | 'MONTHLY' | 'PIECE_COMMISSION';
  tin?: string | null;
  commission_centavos?: number;
  deminimis_exempt_centavos?: number;
  sss_mpf_ee_centavos?: number;
  sss_mpf_er_centavos?: number;
  sss_ec_er_centavos?: number;
  loan_deduction_centavos?: number;
  thirteenth_month_centavos?: number;
  sil_payout_centavos?: number;
  final_backpay_net_centavos?: number;
  is_separating?: boolean;
  unused_sil_days?: number;
  ytd_basic_earned_centavos?: number;
  net_pay_centavos: number;
  taglish_summary: string;
}

export interface PayrollRunRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  period_start: string;
  period_end: string;
  cutoff_label: string;
  total_gross_centavos: number;
  total_deductions_centavos: number;
  total_net_centavos: number;
  payslips_generated_at: string | null;
  created_at: string;
}

const globalForPglite = globalThis as unknown as {
  __tingiPglitePromise?: Promise<PGlite>;
};

export async function getSandboxDb(): Promise<PGlite> {
  if (!globalForPglite.__tingiPglitePromise) {
    const useMemory = process.env.VITEST === 'true';
    const dbName = process.env.TINGI_LOCAL_DB_DIR || '.tingi-local-db';
    const dataDir = useMemory ? undefined : path.resolve(process.cwd(), dbName);
    if (dataDir) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    globalForPglite.__tingiPglitePromise = createTingiPglite(dataDir);
  }
  return globalForPglite.__tingiPglitePromise;
}

export async function resetSandboxDbForTests(): Promise<void> {
  if (globalForPglite.__tingiPglitePromise) {
    const db = await globalForPglite.__tingiPglitePromise;
    await db.close();
    globalForPglite.__tingiPglitePromise = undefined;
  }
}

export function getSandboxStorageDir(): string {
  const storageName = process.env.TINGI_LOCAL_STORAGE_DIR || '.tingi-local-storage';
  const dir = path.resolve(process.cwd(), storageName);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function requireAuthenticatedUser(): Promise<{ id: string; email: string }> {
  if (isSandboxMode()) {
    const cookieStore = await cookies();
    const uid = cookieStore.get(SANDBOX_COOKIE_NAME)?.value;
    if (!uid) {
      throw new TingiApiError('UNAUTHORIZED', 'Please sign in to continue.');
    }
    const db = await getSandboxDb();
    const existing = await db.query<{ id: string; email: string | null }>(
      `SELECT id, email FROM auth.users WHERE id = $1::uuid`,
      [uid],
    );
    if (existing.rows[0]?.email) {
      return { id: existing.rows[0].id, email: existing.rows[0].email };
    }
    const fallbackEmail = uid === DEFAULT_SANDBOX_USER_ID ? DEFAULT_SANDBOX_EMAIL : `${uid}@tingi.test`;
    await ensureAuthUser(db, uid, fallbackEmail);
    return { id: uid, email: fallbackEmail };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    throw new TingiApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return { id: user.id, email: user.email ?? '' };
}

export function computeVatThresholdAlert(taxRegime: VatTaxRegime, ytdGrossSalesCentavos: number): boolean {
  return taxRegime !== 'VAT_12' && Math.trunc(ytdGrossSalesCentavos) >= VAT_REGISTRATION_THRESHOLD_CENTAVOS;
}

export function toIntCentavos(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') {
    const n = Math.trunc(fallback);
    return n === 0 ? 0 : n;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Invalid numeric centavo value');
    const n = Math.trunc(value);
    return n === 0 ? 0 : n;
  }
  if (typeof value === 'bigint') {
    const n = Number(value);
    return n === 0 ? 0 : n;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      const n = Math.trunc(fallback);
      return n === 0 ? 0 : n;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) throw new Error(`Invalid centavo string: ${trimmed}`);
    const n = Math.trunc(parsed);
    return n === 0 ? 0 : n;
  }
  throw new Error('Unsupported centavo value type');
}

export function normalizePgDate(value: unknown): string {
  if (value instanceof Date) return toManilaDateString(value);
  const str = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str.slice(0, 10) : toManilaDateString(parsed);
}

export function normalizePgTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

export function normalizeJsonValue<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof value === 'object') {
    return value as T;
  }
  return fallback;
}

function normalizeCarriedForwardBalances(value: unknown): CarriedForwardBalances {
  const raw = normalizeJsonValue<Record<string, unknown>>(value, {});
  const out: CarriedForwardBalances = {};
  const numericKeys: Array<Exclude<keyof CarriedForwardBalances, 'last_period_end'>> = [
    'cash_on_hand_centavos',
    'bank_balance_centavos',
    'ewallet_balance_centavos',
    'ar_balance_centavos',
    'ap_balance_centavos',
    'inventory_centavos',
    'fixed_assets_centavos',
    'property_equipment_centavos',
    'accumulated_depreciation_centavos',
    'owner_equity_centavos',
    'owners_capital_centavos',
    'retained_earnings_centavos',
    'ytd_gross_sales_centavos',
    'ytd_expenses_centavos',
    'ytd_net_income_centavos',
  ];
  for (const key of numericKeys) {
    if (raw[key] !== undefined && raw[key] !== null) {
      out[key] = toIntCentavos(raw[key]);
    }
  }
  if (raw.last_period_end !== undefined) {
    out.last_period_end = raw.last_period_end === null ? null : normalizePgDate(raw.last_period_end);
  }
  return out;
}

function normalizeProfileDelta(value: unknown): BookkeepingProfileDelta {
  const raw = normalizeJsonValue<Record<string, unknown>>(value, {});
  return {
    period_gross_sales_centavos: toIntCentavos(raw.period_gross_sales_centavos, 0),
    period_expenses_centavos: toIntCentavos(raw.period_expenses_centavos, 0),
    period_net_income_centavos: toIntCentavos(raw.period_net_income_centavos, 0),
    ending_cash_on_hand_centavos: toIntCentavos(raw.ending_cash_on_hand_centavos, 0),
    ending_bank_balance_centavos: toIntCentavos(raw.ending_bank_balance_centavos, 0),
    ending_ewallet_balance_centavos: toIntCentavos(raw.ending_ewallet_balance_centavos, 0),
    ending_ar_balance_centavos: toIntCentavos(raw.ending_ar_balance_centavos, 0),
    ending_ap_balance_centavos: toIntCentavos(raw.ending_ap_balance_centavos, 0),
  };
}

function sanitizeProfileDelta(delta: BookkeepingProfileDelta): BookkeepingProfileDelta {
  const periodSales = Math.max(0, toIntCentavos(delta.period_gross_sales_centavos, 0));
  const periodExpenses = Math.max(0, toIntCentavos(delta.period_expenses_centavos, 0));
  return {
    period_gross_sales_centavos: periodSales,
    period_expenses_centavos: periodExpenses,
    period_net_income_centavos: periodSales - periodExpenses,
    ending_cash_on_hand_centavos: toIntCentavos(delta.ending_cash_on_hand_centavos, 0),
    ending_bank_balance_centavos: toIntCentavos(delta.ending_bank_balance_centavos, 0),
    ending_ewallet_balance_centavos: toIntCentavos(delta.ending_ewallet_balance_centavos, 0),
    ending_ar_balance_centavos: toIntCentavos(delta.ending_ar_balance_centavos, 0),
    ending_ap_balance_centavos: toIntCentavos(delta.ending_ap_balance_centavos, 0),
  };
}

export function normalizeBusinessProfileRow(row: Record<string, unknown>): BusinessProfileRecord {
  const taxRegime = row.tax_regime as VatTaxRegime;
  const ytdGrossSales = toIntCentavos(row.ytd_gross_sales_centavos, 0);
  const ytdExpenses = toIntCentavos(row.ytd_expenses_centavos, 0);
  return {
    user_id: String(row.user_id),
    business_name: String(row.business_name),
    tin: row.tin === null || row.tin === undefined ? null : String(row.tin),
    industry: String(row.industry ?? 'other'),
    tax_regime: taxRegime,
    pay_frequency: (row.pay_frequency ?? 'SEMI_MONTHLY') as BusinessProfileRecord['pay_frequency'],
    statutory_split_mode: (row.statutory_split_mode ?? 'HALF_ON_15TH_30TH') as PayrollSplitMode,
    brand_voice: (row.brand_voice ?? 'TAGLISH_FRIENDLY') as BusinessProfileRecord['brand_voice'],
    target_audience: String(row.target_audience ?? 'Filipino value-conscious shoppers'),
    primary_platform: (row.primary_platform ?? 'FACEBOOK') as BusinessProfileRecord['primary_platform'],
    timezone: 'Asia/Manila',
    ytd_gross_sales_centavos: ytdGrossSales,
    ytd_expenses_centavos: ytdExpenses,
    ytd_net_income_centavos: toIntCentavos(row.ytd_net_income_centavos, ytdGrossSales - ytdExpenses),
    cash_on_hand_centavos: toIntCentavos(row.cash_on_hand_centavos, 0),
    bank_balance_centavos: toIntCentavos(row.bank_balance_centavos, 0),
    ewallet_balance_centavos: toIntCentavos(row.ewallet_balance_centavos, 0),
    ar_balance_centavos: toIntCentavos(row.ar_balance_centavos, 0),
    ap_balance_centavos: toIntCentavos(row.ap_balance_centavos, 0),
    last_closed_period:
      row.last_closed_period === null || row.last_closed_period === undefined
        ? null
        : String(row.last_closed_period),
    carried_forward_balances: normalizeCarriedForwardBalances(row.carried_forward_balances),
    vat_threshold_alert:
      typeof row.vat_threshold_alert === 'boolean'
        ? row.vat_threshold_alert
        : computeVatThresholdAlert(taxRegime, ytdGrossSales),
    last_bookkeeping_run_id:
      row.last_bookkeeping_run_id === null || row.last_bookkeeping_run_id === undefined
        ? null
        : String(row.last_bookkeeping_run_id),
  };
}

export function normalizeClientProfileRow(row: Record<string, unknown>): ClientProfileRecord {
  const taxRegime = row.tax_regime as VatTaxRegime;
  const ytdGrossSales = toIntCentavos(row.ytd_gross_sales_centavos, 0);
  const ytdExpenses = toIntCentavos(row.ytd_expenses_centavos, 0);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    business_name: String(row.business_name),
    tin: row.tin === null || row.tin === undefined ? null : String(row.tin),
    industry: String(row.industry ?? 'other'),
    tax_regime: taxRegime,
    ytd_gross_sales_centavos: ytdGrossSales,
    ytd_expenses_centavos: ytdExpenses,
    ytd_net_income_centavos: toIntCentavos(row.ytd_net_income_centavos, ytdGrossSales - ytdExpenses),
    cash_on_hand_centavos: toIntCentavos(row.cash_on_hand_centavos, 0),
    bank_balance_centavos: toIntCentavos(row.bank_balance_centavos, 0),
    ewallet_balance_centavos: toIntCentavos(row.ewallet_balance_centavos, 0),
    ar_balance_centavos: toIntCentavos(row.ar_balance_centavos, 0),
    ap_balance_centavos: toIntCentavos(row.ap_balance_centavos, 0),
    last_closed_period:
      row.last_closed_period === null || row.last_closed_period === undefined
        ? null
        : String(row.last_closed_period),
    carried_forward_balances: normalizeCarriedForwardBalances(row.carried_forward_balances),
    vat_threshold_alert:
      typeof row.vat_threshold_alert === 'boolean'
        ? row.vat_threshold_alert
        : computeVatThresholdAlert(taxRegime, ytdGrossSales),
    last_bookkeeping_run_id:
      row.last_bookkeeping_run_id === null || row.last_bookkeeping_run_id === undefined
        ? null
        : String(row.last_bookkeeping_run_id),
    created_at: normalizePgTimestamp(row.created_at),
    updated_at: normalizePgTimestamp(row.updated_at),
  };
}

export function normalizeBookkeepingEntryRow(row: Record<string, unknown>): BookkeepingEntryRecord {
  const rawProv = String(row.provenance ?? 'OCR_VERIFIED');
  const provenance: BookkeepingEntryRecord['provenance'] =
    rawProv === 'CSV_IMPORTED' || rawProv === 'USER_EDITED' || rawProv === 'INFORMAL_PALENGKE_CASH'
      ? rawProv
      : 'OCR_VERIFIED';
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    workspace_id: String(row.workspace_id),
    job_id: row.job_id === null || row.job_id === undefined ? null : String(row.job_id),
    source_artifact_id:
      row.source_artifact_id === null || row.source_artifact_id === undefined
        ? null
        : String(row.source_artifact_id),
    document_category: String(row.document_category),
    flow_direction: row.flow_direction as BookkeepingFlowDirection,
    ra11976_doc_class: String(row.ra11976_doc_class ?? 'SUPPLEMENTARY_RECEIPT'),
    merchant_or_counterparty: String(row.merchant_or_counterparty),
    tin: row.tin === null || row.tin === undefined ? null : String(row.tin),
    document_number:
      row.document_number === null || row.document_number === undefined ? null : String(row.document_number),
    transaction_date: normalizePgDate(row.transaction_date),
    coa_code: String(row.coa_code),
    payment_channel: String(row.payment_channel ?? 'CASH'),
    gross_centavos: toIntCentavos(row.gross_centavos, 0),
    vatable_sales_centavos: toIntCentavos(row.vatable_sales_centavos, 0),
    vat_amount_centavos: toIntCentavos(row.vat_amount_centavos, 0),
    vat_exempt_centavos: toIntCentavos(row.vat_exempt_centavos, 0),
    zero_rated_centavos: toIntCentavos(row.zero_rated_centavos, 0),
    withholding_tax_centavos: toIntCentavos(row.withholding_tax_centavos, 0),
    provenance,
    is_informal_cash: Boolean(row.is_informal_cash),
    confidence_score: Number(row.confidence_score ?? 1),
    math_mismatch: Boolean(row.math_mismatch),
    duplicate_suspect: Boolean(row.duplicate_suspect),
    needs_review: Boolean(row.needs_review),
    include_in_books: row.include_in_books === undefined ? true : Boolean(row.include_in_books),
    is_user_edited: Boolean(row.is_user_edited),
    notes: row.notes === null || row.notes === undefined ? null : String(row.notes),
    created_at: normalizePgTimestamp(row.created_at),
    updated_at: normalizePgTimestamp(row.updated_at),
  };
}

export function normalizeBookkeepingRunRow<TDeliverables = Record<string, unknown>>(
  row: Record<string, unknown>,
): BookkeepingRunRecord<TDeliverables> {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    workspace_id: String(row.workspace_id),
    client_profile_id:
      row.client_profile_id === null || row.client_profile_id === undefined
        ? null
        : String(row.client_profile_id),
    job_id: row.job_id === null || row.job_id === undefined ? null : String(row.job_id),
    period_start: normalizePgDate(row.period_start),
    period_end: normalizePgDate(row.period_end),
    period_label: String(row.period_label),
    tax_regime: row.tax_regime as VatTaxRegime,
    checked_categories: normalizeJsonValue<string[]>(row.checked_categories, []),
    opening_balances: normalizeCarriedForwardBalances(row.opening_balances),
    deliverables: normalizeJsonValue<TDeliverables>(row.deliverables, {} as TDeliverables),
    profile_delta: normalizeProfileDelta(row.profile_delta),
    applied_to_profile: Boolean(row.applied_to_profile),
    created_at: normalizePgTimestamp(row.created_at),
    updated_at: normalizePgTimestamp(row.updated_at),
  };
}

export async function getBusinessProfile(userId: string): Promise<BusinessProfileRecord | null> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.business_profiles WHERE user_id = $1::uuid`,
      [userId],
    );
    return res.rows[0] ? normalizeBusinessProfileRow(res.rows[0]) : null;
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from('business_profiles').select('*').eq('user_id', userId).maybeSingle();
  return data ? normalizeBusinessProfileRow(data as Record<string, unknown>) : null;
}

export async function requireBusinessProfile(userId: string): Promise<BusinessProfileRecord> {
  const profile = await getBusinessProfile(userId);
  if (!profile) {
    throw new TingiApiError(
      'PROFILE_INCOMPLETE',
      'Please complete your 1-minute Business Profile onboarding first (0 Credits).',
    );
  }
  return profile;
}

export async function upsertBusinessProfile(
  userId: string,
  input: UpsertBusinessProfileInput,
): Promise<BusinessProfileRecord> {
  const ytdSalesIn = input.ytd_gross_sales_centavos !== undefined ? toIntCentavos(input.ytd_gross_sales_centavos) : null;
  const ytdExpensesIn = input.ytd_expenses_centavos !== undefined ? toIntCentavos(input.ytd_expenses_centavos) : null;
  const hasYtdNetOverride = input.ytd_net_income_centavos !== undefined;
  const ytdNetIn = hasYtdNetOverride ? toIntCentavos(input.ytd_net_income_centavos) : null;
  const cashIn = input.cash_on_hand_centavos !== undefined ? toIntCentavos(input.cash_on_hand_centavos) : null;
  const bankIn = input.bank_balance_centavos !== undefined ? toIntCentavos(input.bank_balance_centavos) : null;
  const ewalletIn = input.ewallet_balance_centavos !== undefined ? toIntCentavos(input.ewallet_balance_centavos) : null;
  const arIn = input.ar_balance_centavos !== undefined ? toIntCentavos(input.ar_balance_centavos) : null;
  const apIn = input.ap_balance_centavos !== undefined ? toIntCentavos(input.ap_balance_centavos) : null;
  const hasLastClosedPeriod = input.last_closed_period !== undefined;
  const lastClosedPeriodIn = input.last_closed_period ?? null;
  const carriedForwardJson =
    input.carried_forward_balances !== undefined ? JSON.stringify(input.carried_forward_balances) : null;

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `INSERT INTO public.business_profiles (
        user_id, business_name, tin, industry, tax_regime, pay_frequency,
        statutory_split_mode, brand_voice, target_audience, primary_platform, timezone,
        ytd_gross_sales_centavos, ytd_expenses_centavos, ytd_net_income_centavos,
        cash_on_hand_centavos, bank_balance_centavos, ewallet_balance_centavos,
        ar_balance_centavos, ap_balance_centavos, last_closed_period,
        carried_forward_balances, vat_threshold_alert, updated_at
      ) VALUES (
        $1::uuid, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, 'Asia/Manila',
        COALESCE($11::bigint, 0),
        COALESCE($12::bigint, 0),
        CASE WHEN $22::boolean THEN COALESCE($13::bigint, 0) ELSE COALESCE($11::bigint, 0) - COALESCE($12::bigint, 0) END,
        COALESCE($14::bigint, 0),
        COALESCE($15::bigint, 0),
        COALESCE($16::bigint, 0),
        COALESCE($17::bigint, 0),
        COALESCE($18::bigint, 0),
        CASE WHEN $19::boolean THEN $20::text ELSE NULL END,
        COALESCE($21::jsonb, '{}'::jsonb),
        ($5 <> 'VAT_12' AND COALESCE($11::bigint, 0) >= 300000000),
        NOW()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        business_name = EXCLUDED.business_name,
        tin = EXCLUDED.tin,
        industry = EXCLUDED.industry,
        tax_regime = EXCLUDED.tax_regime,
        pay_frequency = EXCLUDED.pay_frequency,
        statutory_split_mode = EXCLUDED.statutory_split_mode,
        brand_voice = EXCLUDED.brand_voice,
        target_audience = EXCLUDED.target_audience,
        primary_platform = EXCLUDED.primary_platform,
        ytd_gross_sales_centavos = COALESCE($11::bigint, public.business_profiles.ytd_gross_sales_centavos),
        ytd_expenses_centavos = COALESCE($12::bigint, public.business_profiles.ytd_expenses_centavos),
        ytd_net_income_centavos = CASE
          WHEN $22::boolean THEN COALESCE($13::bigint, 0)
          WHEN ($11::bigint IS NOT NULL OR $12::bigint IS NOT NULL)
            THEN COALESCE($11::bigint, public.business_profiles.ytd_gross_sales_centavos) - COALESCE($12::bigint, public.business_profiles.ytd_expenses_centavos)
          ELSE public.business_profiles.ytd_net_income_centavos
        END,
        cash_on_hand_centavos = COALESCE($14::bigint, public.business_profiles.cash_on_hand_centavos),
        bank_balance_centavos = COALESCE($15::bigint, public.business_profiles.bank_balance_centavos),
        ewallet_balance_centavos = COALESCE($16::bigint, public.business_profiles.ewallet_balance_centavos),
        ar_balance_centavos = COALESCE($17::bigint, public.business_profiles.ar_balance_centavos),
        ap_balance_centavos = COALESCE($18::bigint, public.business_profiles.ap_balance_centavos),
        last_closed_period = CASE
          WHEN $19::boolean THEN $20::text
          ELSE public.business_profiles.last_closed_period
        END,
        carried_forward_balances = COALESCE($21::jsonb, public.business_profiles.carried_forward_balances),
        vat_threshold_alert = (EXCLUDED.tax_regime <> 'VAT_12' AND COALESCE($11::bigint, public.business_profiles.ytd_gross_sales_centavos) >= 300000000),
        updated_at = NOW()
      RETURNING *`,
      [
        userId,
        input.business_name,
        input.tin,
        input.industry,
        input.tax_regime,
        input.pay_frequency,
        input.statutory_split_mode,
        input.brand_voice,
        input.target_audience,
        input.primary_platform,
        ytdSalesIn,
        ytdExpensesIn,
        ytdNetIn,
        cashIn,
        bankIn,
        ewalletIn,
        arIn,
        apIn,
        hasLastClosedPeriod,
        lastClosedPeriodIn,
        carriedForwardJson,
        hasYtdNetOverride,
      ],
    );
    return normalizeBusinessProfileRow(res.rows[0]);
  }

  const existing = await getBusinessProfile(userId);
  const nextYtdSales = ytdSalesIn ?? existing?.ytd_gross_sales_centavos ?? 0;
  const nextYtdExpenses = ytdExpensesIn ?? existing?.ytd_expenses_centavos ?? 0;
  const nextYtdNet = hasYtdNetOverride
    ? (ytdNetIn ?? 0)
    : ytdSalesIn !== null || ytdExpensesIn !== null
      ? nextYtdSales - nextYtdExpenses
      : (existing?.ytd_net_income_centavos ?? 0);

  const payload: Record<string, unknown> = {
    user_id: userId,
    business_name: input.business_name,
    tin: input.tin,
    industry: input.industry,
    tax_regime: input.tax_regime,
    pay_frequency: input.pay_frequency,
    statutory_split_mode: input.statutory_split_mode,
    brand_voice: input.brand_voice,
    target_audience: input.target_audience,
    primary_platform: input.primary_platform,
    timezone: 'Asia/Manila',
    vat_threshold_alert: computeVatThresholdAlert(input.tax_regime, nextYtdSales),
    updated_at: new Date().toISOString(),
  };

  if (ytdSalesIn !== null) payload.ytd_gross_sales_centavos = ytdSalesIn;
  if (ytdExpensesIn !== null) payload.ytd_expenses_centavos = ytdExpensesIn;
  if (hasYtdNetOverride || ytdSalesIn !== null || ytdExpensesIn !== null) {
    payload.ytd_net_income_centavos = nextYtdNet;
  }
  if (cashIn !== null) payload.cash_on_hand_centavos = cashIn;
  if (bankIn !== null) payload.bank_balance_centavos = bankIn;
  if (ewalletIn !== null) payload.ewallet_balance_centavos = ewalletIn;
  if (arIn !== null) payload.ar_balance_centavos = arIn;
  if (apIn !== null) payload.ap_balance_centavos = apIn;
  if (hasLastClosedPeriod) payload.last_closed_period = lastClosedPeriodIn;
  if (input.carried_forward_balances !== undefined) {
    payload.carried_forward_balances = input.carried_forward_balances;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('business_profiles')
    .upsert(payload)
    .select('*')
    .single();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return normalizeBusinessProfileRow(data as Record<string, unknown>);
}

export async function getWalletSnapshot(userId: string): Promise<WalletSnapshot> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const bucketsRes = await db.query<{
      id: string;
      agent_code: AgentCode;
      promo_code: PromoCode;
      credits_remaining: number;
      credits_total: number;
      expires_at: string;
      seconds_remaining: number;
    }>(
      `SELECT id, agent_code, promo_code, credits_remaining, credits_total,
              expires_at::text AS expires_at,
              GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW()))))::int AS seconds_remaining
       FROM public.user_promos
       WHERE user_id = $1::uuid AND credits_remaining > 0 AND expires_at > NOW()
       ORDER BY expires_at ASC`,
      [userId],
    );

    const anyBucketRes = await db.query<{ agent_code: AgentCode }>(
      `SELECT DISTINCT agent_code FROM public.user_promos WHERE user_id = $1::uuid`,
      [userId],
    );

    const ledgerRes = await db.query<{
      id: number;
      agent_code: AgentCode;
      entry_type: string;
      delta_credits: number;
      note: string | null;
      created_at: string;
    }>(
      `SELECT id, agent_code, entry_type, delta_credits, note, created_at::text AS created_at
       FROM public.credit_ledger WHERE user_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 20`,
      [userId],
    );

    const balances: Record<AgentCode, number> = { accountant: 0, socmed: 0, payroll: 0, legal: 0 };
    const activeAgents = new Set<AgentCode>();
    for (const b of bucketsRes.rows) {
      balances[b.agent_code] += b.credits_remaining;
      activeAgents.add(b.agent_code);
    }
    const expired_agents = anyBucketRes.rows
      .map((r) => r.agent_code)
      .filter((a) => !activeAgents.has(a));

    return {
      balances,
      active_buckets: bucketsRes.rows,
      expired_agents,
      recent_ledger: ledgerRes.rows,
    };
  }

  const supabase = await createSupabaseServerClient();
  const nowIso = new Date().toISOString();
  const { data: allPromos } = await supabase
    .from('user_promos')
    .select('id, agent_code, promo_code, credits_remaining, credits_total, expires_at')
    .eq('user_id', userId)
    .order('expires_at', { ascending: true });

  const { data: ledger } = await supabase
    .from('credit_ledger')
    .select('id, agent_code, entry_type, delta_credits, note, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(20);

  const balances: Record<AgentCode, number> = { accountant: 0, socmed: 0, payroll: 0, legal: 0 };
  const activeBuckets: WalletBucket[] = [];
  const hadBucket = new Set<AgentCode>();
  const hasActiveWindow = new Set<AgentCode>();

  for (const p of (allPromos ?? []) as Array<Omit<WalletBucket, 'seconds_remaining'>>) {
    hadBucket.add(p.agent_code);
    const secs = Math.max(0, Math.floor((Date.parse(p.expires_at) - Date.parse(nowIso)) / 1000));
    if (secs > 0) {
      hasActiveWindow.add(p.agent_code);
      if (p.credits_remaining > 0) {
        balances[p.agent_code] += p.credits_remaining;
        activeBuckets.push({ ...p, seconds_remaining: secs });
      }
    }
  }

  const expired_agents = Array.from(hadBucket).filter((a) => !hasActiveWindow.has(a));
  return {
    balances,
    active_buckets: activeBuckets,
    expired_agents,
    recent_ledger: (ledger ?? []) as WalletSnapshot['recent_ledger'],
  };
}

export async function getPromoFromCatalog(promoCode: PromoCode) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      promo_code: PromoCode;
      agent_code: PromoCatalogAgentCode;
      display_name: string;
      price_centavos: string | number;
      credits_granted: number;
      validity_hours: number;
    }>(`SELECT * FROM public.promo_catalog WHERE promo_code = $1 AND is_active = TRUE`, [promoCode]);
    const row = res.rows[0];
    if (!row) return null;
    return { ...row, price_centavos: Number(row.price_centavos) };
  }
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('promo_catalog')
    .select('*')
    .eq('promo_code', promoCode)
    .eq('is_active', true)
    .maybeSingle();
  return data
    ? {
        ...(data as {
          promo_code: PromoCode;
          agent_code: PromoCatalogAgentCode;
          display_name: string;
          price_centavos: string | number;
          credits_granted: number;
          validity_hours: number;
        }),
        price_centavos: Number(data.price_centavos),
      }
    : null;
}

export async function createPaymentIntent(params: {
  userId: string;
  promoCode: PromoCode;
  amountCentavos: number;
}) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ id: string }>(
      `INSERT INTO public.payment_intents (user_id, promo_code, amount_centavos, status)
       VALUES ($1::uuid, $2, $3, 'PENDING') RETURNING id`,
      [params.userId, params.promoCode, params.amountCentavos],
    );
    return res.rows[0].id;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from('payment_intents')
    .insert({ user_id: params.userId, promo_code: params.promoCode, amount_centavos: params.amountCentavos, status: 'PENDING' })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

export async function attachSessionIdToIntent(intentId: string, providerSessionId: string) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(
      `UPDATE public.payment_intents SET provider_session_id = $1 WHERE id = $2::uuid`,
      [providerSessionId, intentId],
    );
    return;
  }
  const admin = createSupabaseAdminClient();
  await admin
    .from('payment_intents')
    .update({ provider_session_id: providerSessionId })
    .eq('id', intentId);
}

export async function getPaymentIntentById(userId: string, intentId: string) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      id: string;
      user_id: string;
      promo_code: PromoCode;
      provider_session_id: string | null;
      amount_centavos: string | number;
      status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
    }>(`SELECT * FROM public.payment_intents WHERE id = $1::uuid AND user_id = $2::uuid`, [intentId, userId]);
    const row = res.rows[0];
    return row ? { ...row, amount_centavos: Number(row.amount_centavos) } : null;
  }
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('payment_intents')
    .select('*')
    .eq('id', intentId)
    .eq('user_id', userId)
    .maybeSingle();
  return data ? { ...data, amount_centavos: Number(data.amount_centavos) } : null;
}

export async function rpcActivateSachetFromPayment(params: {
  providerEventId: string;
  providerSessionId: string;
  paidCentavos: number;
}) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ res: Record<string, unknown> }>(
      `SELECT public.activate_sachet_from_payment($1, $2, $3) AS res`,
      [params.providerEventId, params.providerSessionId, params.paidCentavos],
    );
    return res.rows[0].res;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('activate_sachet_from_payment', {
    p_provider_event_id: params.providerEventId,
    p_provider_session_id: params.providerSessionId,
    p_paid_centavos: params.paidCentavos,
  });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export async function ensureWorkspaceOwned(
  userId: string,
  workspaceId: string | undefined,
  agentCode: AgentCode,
  clientProfileId?: string | null,
) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    if (workspaceId) {
      const check = await db.query<{
        id: string;
        user_id: string;
        agent_code: AgentCode;
        title: string;
        client_profile_id: string | null;
      }>(
        `SELECT id, user_id, agent_code, title, client_profile_id FROM public.workspace_sessions WHERE id = $1::uuid`,
        [workspaceId],
      );
      const row = check.rows[0];
      if (!row || row.user_id !== userId) {
        throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
      }
      if (clientProfileId && !row.client_profile_id) {
        await db.query(
          `UPDATE public.workspace_sessions SET client_profile_id = $1::uuid, updated_at = NOW() WHERE id = $2::uuid`,
          [clientProfileId, workspaceId],
        );
        return { ...row, client_profile_id: clientProfileId };
      }
      return row;
    }
    const created = await db.query<{
      id: string;
      user_id: string;
      agent_code: AgentCode;
      title: string;
      client_profile_id: string | null;
    }>(
      `INSERT INTO public.workspace_sessions (user_id, agent_code, title, client_profile_id)
       VALUES ($1::uuid, $2, $3, $4::uuid)
       RETURNING id, user_id, agent_code, title, client_profile_id`,
      [userId, agentCode, `${agentCode.toUpperCase()} Session`, clientProfileId ?? null],
    );
    return created.rows[0];
  }

  const supabase = await createSupabaseServerClient();
  if (workspaceId) {
    const { data } = await supabase
      .from('workspace_sessions')
      .select('id, user_id, agent_code, title, client_profile_id')
      .eq('id', workspaceId)
      .maybeSingle();
    if (!data || data.user_id !== userId) {
      throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
    }
    if (clientProfileId && !data.client_profile_id) {
      await supabase
        .from('workspace_sessions')
        .update({ client_profile_id: clientProfileId, updated_at: new Date().toISOString() })
        .eq('id', workspaceId)
        .eq('user_id', userId);
      return {
        ...(data as { id: string; user_id: string; agent_code: AgentCode; title: string; client_profile_id: string | null }),
        client_profile_id: clientProfileId,
      };
    }
    return data as { id: string; user_id: string; agent_code: AgentCode; title: string; client_profile_id: string | null };
  }
  const { data, error } = await supabase
    .from('workspace_sessions')
    .insert({
      user_id: userId,
      agent_code: agentCode,
      title: `${agentCode.toUpperCase()} Session`,
      client_profile_id: clientProfileId ?? null,
    })
    .select('id, user_id, agent_code, title, client_profile_id')
    .single();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return data as { id: string; user_id: string; agent_code: AgentCode; title: string; client_profile_id: string | null };
}

export async function registerArtifactUpload(params: {
  id: string;
  userId: string;
  workspaceId: string;
  storagePath: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  pageCount: number;
  sha256Hash: string;
}) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(
      `INSERT INTO public.uploaded_artifacts (id, user_id, workspace_id, storage_path, original_filename, mime_type, byte_size, page_count, sha256_hash)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)`,
      [
        params.id,
        params.userId,
        params.workspaceId,
        params.storagePath,
        params.originalFilename,
        params.mimeType,
        params.byteSize,
        params.pageCount,
        params.sha256Hash,
      ],
    );
    return;
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('uploaded_artifacts').insert({
    id: params.id,
    user_id: params.userId,
    workspace_id: params.workspaceId,
    storage_path: params.storagePath,
    original_filename: params.originalFilename,
    mime_type: params.mimeType,
    byte_size: params.byteSize,
    page_count: params.pageCount,
    sha256_hash: params.sha256Hash,
  });
  if (error) throw new Error(error.message);
}

export async function createSignedUploadUrlForPath(storagePath: string): Promise<{ signedUrl: string; token: string }> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from('tingi-uploads').createSignedUploadUrl(storagePath);
  if (error || !data) throw new Error(error?.message ?? 'Failed to sign upload URL');
  return { signedUrl: data.signedUrl, token: data.token };
}

export async function readArtifactBytes(userId: string, artifactId: string): Promise<{
  artifact: UploadedArtifactRecord;
  bytes: Uint8Array;
}> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<UploadedArtifactRecord>(
      `SELECT * FROM public.uploaded_artifacts WHERE id = $1::uuid`,
      [artifactId],
    );
    const artifact = res.rows[0];
    if (!artifact || artifact.user_id !== userId) {
      throw new TingiApiError('FORBIDDEN', 'Artifact not found or access denied.');
    }
    const localPath = path.join(getSandboxStorageDir(), artifact.storage_path);
    if (!fs.existsSync(localPath)) {
      throw new TingiApiError('BAD_REQUEST', 'Uploaded file missing from storage.');
    }
    return {
      artifact: { ...artifact, byte_size: Number(artifact.byte_size) },
      bytes: new Uint8Array(fs.readFileSync(localPath)),
    };
  }

  const admin = createSupabaseAdminClient();
  const { data: artifact } = await admin
    .from('uploaded_artifacts')
    .select('*')
    .eq('id', artifactId)
    .maybeSingle();
  if (!artifact || artifact.user_id !== userId) {
    throw new TingiApiError('FORBIDDEN', 'Artifact not found or access denied.');
  }
  const { data: fileBlob, error } = await admin.storage
    .from('tingi-uploads')
    .download(artifact.storage_path);
  if (error || !fileBlob) {
    throw new TingiApiError('BAD_REQUEST', 'Uploaded file missing from storage.');
  }
  return {
    artifact: { ...(artifact as UploadedArtifactRecord), byte_size: Number(artifact.byte_size) },
    bytes: new Uint8Array(await fileBlob.arrayBuffer()),
  };
}

export async function attachArtifactsToJob(artifactIds: string[], jobId: string) {
  if (artifactIds.length === 0) return;
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(
      `UPDATE public.uploaded_artifacts SET job_id = $1::uuid WHERE id = ANY($2::uuid[])`,
      [jobId, artifactIds],
    );
    return;
  }
  const admin = createSupabaseAdminClient();
  await admin.from('uploaded_artifacts').update({ job_id: jobId }).in('id', artifactIds);
}

export async function rpcSweepExpiredReservations(userId: string | null, thresholdSeconds = 180) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ res: { swept_jobs_count: number; refunded_credits_total: number } }>(
      `SELECT public.sweep_expired_reservations($1::uuid, $2) AS res`,
      [userId, thresholdSeconds],
    );
    return res.rows[0].res;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('sweep_expired_reservations', {
    p_user_id: userId,
    p_threshold_seconds: thresholdSeconds,
  });
  if (error) throw new Error(error.message);
  return data as { swept_jobs_count: number; refunded_credits_total: number };
}

export async function rpcReserveCredits(params: {
  userId: string;
  workspaceId: string;
  agentCode: AgentCode;
  actionCard: string;
  requiredCredits: number;
  idempotencyKey: string;
}) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      res: {
        ok: boolean;
        idempotent_replay?: boolean;
        job_id?: string;
        status?: string;
        error_code?: 'INSUFFICIENT_CREDITS' | 'PROMO_EXPIRED';
        available?: number;
        required?: number;
      };
    }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, $3, $4, $5, $6) AS res`,
      [
        params.userId,
        params.workspaceId,
        params.agentCode,
        params.actionCard,
        params.requiredCredits,
        params.idempotencyKey,
      ],
    );
    return res.rows[0].res;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('reserve_credits', {
    p_user_id: params.userId,
    p_workspace_id: params.workspaceId,
    p_agent_code: params.agentCode,
    p_action_card: params.actionCard,
    p_required_credits: params.requiredCredits,
    p_idempotency_key: params.idempotencyKey,
  });
  if (error) throw new Error(error.message);
  return data as {
    ok: boolean;
    idempotent_replay?: boolean;
    job_id?: string;
    status?: string;
    error_code?: 'INSUFFICIENT_CREDITS' | 'PROMO_EXPIRED';
    available?: number;
    required?: number;
  };
}

export async function rpcCommitJob(jobId: string) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ res: Record<string, unknown> }>(`SELECT public.commit_job($1::uuid) AS res`, [jobId]);
    return res.rows[0].res;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('commit_job', { p_job_id: jobId });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export async function rpcCompletePartialJob(jobId: string, refundCredits: number, reason: string) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ res: Record<string, unknown> }>(
      `SELECT public.complete_partial_job($1::uuid, $2, $3) AS res`,
      [jobId, refundCredits, reason],
    );
    return res.rows[0].res;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('complete_partial_job', {
    p_job_id: jobId,
    p_refund_credits: refundCredits,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export async function rpcRefundJob(jobId: string, reason: string) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ res: Record<string, unknown> }>(
      `SELECT public.refund_job($1::uuid, $2) AS res`,
      [jobId, reason],
    );
    return res.rows[0].res;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('refund_job', { p_job_id: jobId, p_reason: reason });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export async function saveBookkeepingRun<TDeliverables = Record<string, unknown>>(
  params: SaveBookkeepingRunInput<TDeliverables>,
): Promise<BookkeepingRunRecord<TDeliverables>> {
  const periodStart = normalizePgDate(params.periodStart);
  const periodEnd = normalizePgDate(params.periodEnd);
  const sanitizedDelta = sanitizeProfileDelta(params.profileDelta);

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    if (params.jobId) {
      const existing = await db.query<Record<string, unknown>>(
        `SELECT * FROM public.bookkeeping_runs WHERE job_id = $1::uuid AND user_id = $2::uuid`,
        [params.jobId, params.userId],
      );
      if (existing.rows[0]) {
        return normalizeBookkeepingRunRow<TDeliverables>(existing.rows[0]);
      }
    }

    const res = await db.query<Record<string, unknown>>(
      `INSERT INTO public.bookkeeping_runs (
        user_id, workspace_id, client_profile_id, job_id, period_start, period_end, period_label,
        tax_regime, checked_categories, opening_balances, deliverables, profile_delta,
        applied_to_profile, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::date, $6::date, $7,
        $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb,
        FALSE, NOW()
      )
      ON CONFLICT (job_id) WHERE job_id IS NOT NULL DO NOTHING
      RETURNING *`,
      [
        params.userId,
        params.workspaceId,
        params.clientProfileId ?? null,
        params.jobId,
        periodStart,
        periodEnd,
        params.periodLabel,
        params.taxRegime,
        JSON.stringify(params.checkedCategories),
        JSON.stringify(params.openingBalances),
        JSON.stringify(params.deliverables),
        JSON.stringify(sanitizedDelta),
      ],
    );

    if (res.rows[0]) {
      return normalizeBookkeepingRunRow<TDeliverables>(res.rows[0]);
    }

    if (params.jobId) {
      const replay = await db.query<Record<string, unknown>>(
        `SELECT * FROM public.bookkeeping_runs WHERE job_id = $1::uuid AND user_id = $2::uuid`,
        [params.jobId, params.userId],
      );
      if (replay.rows[0]) {
        return normalizeBookkeepingRunRow<TDeliverables>(replay.rows[0]);
      }
    }
    throw new TingiApiError('FORBIDDEN', 'Bookkeeping run conflict or access denied.');
  }

  const admin = createSupabaseAdminClient();
  if (params.jobId) {
    const { data: existing } = await admin
      .from('bookkeeping_runs')
      .select('*')
      .eq('job_id', params.jobId)
      .eq('user_id', params.userId)
      .maybeSingle();
    if (existing) {
      return normalizeBookkeepingRunRow<TDeliverables>(existing as Record<string, unknown>);
    }
  }

  const { data, error } = await admin
    .from('bookkeeping_runs')
    .insert({
      user_id: params.userId,
      workspace_id: params.workspaceId,
      client_profile_id: params.clientProfileId ?? null,
      job_id: params.jobId,
      period_start: periodStart,
      period_end: periodEnd,
      period_label: params.periodLabel,
      tax_regime: params.taxRegime,
      checked_categories: params.checkedCategories,
      opening_balances: params.openingBalances,
      deliverables: params.deliverables,
      profile_delta: sanitizedDelta,
      applied_to_profile: false,
      updated_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && params.jobId) {
      const { data: replay } = await admin
        .from('bookkeeping_runs')
        .select('*')
        .eq('job_id', params.jobId)
        .eq('user_id', params.userId)
        .maybeSingle();
      if (replay) {
        return normalizeBookkeepingRunRow<TDeliverables>(replay as Record<string, unknown>);
      }
      throw new TingiApiError('FORBIDDEN', 'Bookkeeping run conflict or access denied.');
    }
    throw new Error(error.message);
  }
  return normalizeBookkeepingRunRow<TDeliverables>(data as Record<string, unknown>);
}

export async function saveBookkeepingEntries(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  entries: CreateBookkeepingEntryInput[];
}): Promise<BookkeepingEntryRecord[]> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    return db.transaction(async (tx) => {
      if (params.jobId) {
        const jobRes = await tx.query<{ id: string; user_id: string }>(
          `SELECT id, user_id FROM public.agent_jobs WHERE id = $1::uuid FOR UPDATE`,
          [params.jobId],
        );
        if (!jobRes.rows[0] || jobRes.rows[0].user_id !== params.userId) {
          throw new TingiApiError('FORBIDDEN', 'Job not found or not owned by user');
        }

        const existing = await tx.query<Record<string, unknown>>(
          `SELECT * FROM public.bookkeeping_entries
           WHERE user_id = $1::uuid AND job_id = $2::uuid
           ORDER BY transaction_date DESC, entry_index ASC, created_at ASC`,
          [params.userId, params.jobId],
        );
        if (existing.rows.length > 0) {
          return existing.rows.map(normalizeBookkeepingEntryRow);
        }
      }

      if (params.entries.length === 0) return [];

      const inserted: BookkeepingEntryRecord[] = [];
      for (let idx = 0; idx < params.entries.length; idx += 1) {
        const entry = params.entries[idx];
        const res = await tx.query<Record<string, unknown>>(
          `INSERT INTO public.bookkeeping_entries (
            user_id, workspace_id, job_id, entry_index, source_artifact_id,
            document_category, flow_direction, ra11976_doc_class,
            merchant_or_counterparty, tin, document_number, transaction_date,
            coa_code, payment_channel,
            gross_centavos, vatable_sales_centavos, vat_amount_centavos,
            vat_exempt_centavos, zero_rated_centavos, withholding_tax_centavos,
            provenance, is_informal_cash,
            confidence_score, math_mismatch, duplicate_suspect,
            needs_review, include_in_books, is_user_edited, notes, updated_at
          ) VALUES (
            $1::uuid, $2::uuid, $3::uuid, $4::integer, $5::uuid,
            $6, $7, $8,
            $9, $10, $11, $12::date,
            $13, $14,
            $15::bigint, $16::bigint, $17::bigint,
            $18::bigint, $19::bigint, $20::bigint,
            $21, $22::boolean,
            $23::numeric, $24::boolean, $25::boolean,
            $26::boolean, $27::boolean, FALSE, $28, NOW()
          )
          ON CONFLICT (job_id, entry_index) WHERE job_id IS NOT NULL DO NOTHING
          RETURNING *`,
          [
            params.userId,
            params.workspaceId,
            params.jobId,
            idx,
            entry.source_artifact_id,
            entry.document_category,
            entry.flow_direction,
            entry.ra11976_doc_class,
            entry.merchant_or_counterparty,
            entry.tin,
            entry.document_number,
            normalizePgDate(entry.transaction_date),
            entry.coa_code,
            entry.payment_channel,
            toIntCentavos(entry.gross_centavos),
            toIntCentavos(entry.vatable_sales_centavos),
            toIntCentavos(entry.vat_amount_centavos),
            toIntCentavos(entry.vat_exempt_centavos),
            toIntCentavos(entry.zero_rated_centavos),
            toIntCentavos(entry.withholding_tax_centavos),
            entry.provenance ?? 'OCR_VERIFIED',
            Boolean(entry.is_informal_cash),
            Number(entry.confidence_score),
            Boolean(entry.math_mismatch),
            Boolean(entry.duplicate_suspect),
            Boolean(entry.needs_review),
            Boolean(entry.include_in_books),
            entry.notes ?? null,
          ],
        );
        if (res.rows[0]) {
          inserted.push(normalizeBookkeepingEntryRow(res.rows[0]));
        }
      }

      if (params.jobId) {
        const rowsRes = await tx.query<Record<string, unknown>>(
          `SELECT * FROM public.bookkeeping_entries
           WHERE user_id = $1::uuid AND job_id = $2::uuid
           ORDER BY transaction_date DESC, entry_index ASC, created_at ASC`,
          [params.userId, params.jobId],
        );
        if (rowsRes.rows.length === 0) {
          throw new TingiApiError('FORBIDDEN', 'Bookkeeping entries conflict or access denied.');
        }
        return rowsRes.rows.map(normalizeBookkeepingEntryRow);
      }

      return inserted;
    });
  }

  const admin = createSupabaseAdminClient();
  if (params.jobId) {
    const { data: jobData, error: jobError } = await admin
      .from('agent_jobs')
      .select('id, user_id')
      .eq('id', params.jobId)
      .maybeSingle();
    if (jobError) {
      throw new Error(jobError.message);
    }
    if (!jobData || jobData.user_id !== params.userId) {
      throw new TingiApiError('FORBIDDEN', 'Job not found or not owned by user');
    }

    const { data: existing } = await admin
      .from('bookkeeping_entries')
      .select('*')
      .eq('user_id', params.userId)
      .eq('job_id', params.jobId)
      .order('transaction_date', { ascending: false })
      .order('entry_index', { ascending: true })
      .order('created_at', { ascending: true });
    if (existing && existing.length > 0) {
      return (existing as Record<string, unknown>[]).map(normalizeBookkeepingEntryRow);
    }
  }

  if (params.entries.length === 0) return [];

  const nowIso = new Date().toISOString();
  const payload = params.entries.map((entry, idx) => ({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    job_id: params.jobId,
    entry_index: idx,
    source_artifact_id: entry.source_artifact_id,
    document_category: entry.document_category,
    flow_direction: entry.flow_direction,
    ra11976_doc_class: entry.ra11976_doc_class,
    merchant_or_counterparty: entry.merchant_or_counterparty,
    tin: entry.tin,
    document_number: entry.document_number,
    transaction_date: normalizePgDate(entry.transaction_date),
    coa_code: entry.coa_code,
    payment_channel: entry.payment_channel,
    gross_centavos: toIntCentavos(entry.gross_centavos),
    vatable_sales_centavos: toIntCentavos(entry.vatable_sales_centavos),
    vat_amount_centavos: toIntCentavos(entry.vat_amount_centavos),
    vat_exempt_centavos: toIntCentavos(entry.vat_exempt_centavos),
    zero_rated_centavos: toIntCentavos(entry.zero_rated_centavos),
    withholding_tax_centavos: toIntCentavos(entry.withholding_tax_centavos),
    provenance: entry.provenance ?? 'OCR_VERIFIED',
    is_informal_cash: Boolean(entry.is_informal_cash),
    confidence_score: Number(entry.confidence_score),
    math_mismatch: Boolean(entry.math_mismatch),
    duplicate_suspect: Boolean(entry.duplicate_suspect),
    needs_review: Boolean(entry.needs_review),
    include_in_books: Boolean(entry.include_in_books),
    is_user_edited: false,
    notes: entry.notes ?? null,
    updated_at: nowIso,
  }));

  const { data, error } = await admin.from('bookkeeping_entries').insert(payload).select('*');
  if (error) {
    if (error.code === '23505' && params.jobId) {
      const { data: replay } = await admin
        .from('bookkeeping_entries')
        .select('*')
        .eq('user_id', params.userId)
        .eq('job_id', params.jobId)
        .order('transaction_date', { ascending: false })
        .order('entry_index', { ascending: true })
        .order('created_at', { ascending: true });
      if (replay && replay.length > 0) {
        return (replay as Record<string, unknown>[]).map(normalizeBookkeepingEntryRow);
      }
      throw new TingiApiError('FORBIDDEN', 'Bookkeeping entries conflict or access denied.');
    }
    throw new Error(error.message);
  }
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeBookkeepingEntryRow);
}

export async function listBookkeepingEntries(
  userId: string,
  workspaceId: string,
): Promise<BookkeepingEntryRecord[]> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.bookkeeping_entries
       WHERE user_id = $1::uuid AND workspace_id = $2::uuid
       ORDER BY transaction_date DESC, entry_index ASC, created_at ASC`,
      [userId, workspaceId],
    );
    return res.rows.map(normalizeBookkeepingEntryRow);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('bookkeeping_entries')
    .select('*')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .order('transaction_date', { ascending: false })
    .order('entry_index', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeBookkeepingEntryRow);
}

export async function updateBookkeepingEntryRow(params: {
  userId: string;
  workspaceId: string;
  rowId: string;
  patch: UpdateBookkeepingEntryPatch;
}): Promise<BookkeepingEntryRecord> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const existingRes = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.bookkeeping_entries
       WHERE id = $1::uuid AND user_id = $2::uuid AND workspace_id = $3::uuid`,
      [params.rowId, params.userId, params.workspaceId],
    );
    if (!existingRes.rows[0]) {
      throw new TingiApiError('FORBIDDEN', 'Bookkeeping entry not found or access denied.');
    }
    const current = normalizeBookkeepingEntryRow(existingRes.rows[0]);
    const p = params.patch;
    const merged = {
      merchant_or_counterparty: p.merchant_or_counterparty ?? current.merchant_or_counterparty,
      tin: p.tin !== undefined ? p.tin : current.tin,
      document_number: p.document_number !== undefined ? p.document_number : current.document_number,
      transaction_date: p.transaction_date !== undefined ? normalizePgDate(p.transaction_date) : current.transaction_date,
      document_category: p.document_category ?? current.document_category,
      flow_direction: p.flow_direction ?? current.flow_direction,
      ra11976_doc_class: p.ra11976_doc_class ?? current.ra11976_doc_class,
      coa_code: p.coa_code ?? current.coa_code,
      payment_channel: p.payment_channel ?? current.payment_channel,
      gross_centavos: p.gross_centavos !== undefined ? toIntCentavos(p.gross_centavos) : current.gross_centavos,
      vatable_sales_centavos:
        p.vatable_sales_centavos !== undefined ? toIntCentavos(p.vatable_sales_centavos) : current.vatable_sales_centavos,
      vat_amount_centavos:
        p.vat_amount_centavos !== undefined ? toIntCentavos(p.vat_amount_centavos) : current.vat_amount_centavos,
      vat_exempt_centavos:
        p.vat_exempt_centavos !== undefined ? toIntCentavos(p.vat_exempt_centavos) : current.vat_exempt_centavos,
      zero_rated_centavos:
        p.zero_rated_centavos !== undefined ? toIntCentavos(p.zero_rated_centavos) : current.zero_rated_centavos,
      withholding_tax_centavos:
        p.withholding_tax_centavos !== undefined
          ? toIntCentavos(p.withholding_tax_centavos)
          : current.withholding_tax_centavos,
      provenance: p.provenance ?? current.provenance,
      is_informal_cash:
        p.is_informal_cash !== undefined ? Boolean(p.is_informal_cash) : current.is_informal_cash,
      math_mismatch: p.math_mismatch !== undefined ? Boolean(p.math_mismatch) : current.math_mismatch,
      duplicate_suspect:
        p.duplicate_suspect !== undefined ? Boolean(p.duplicate_suspect) : current.duplicate_suspect,
      needs_review: p.needs_review !== undefined ? Boolean(p.needs_review) : current.needs_review,
      include_in_books: p.include_in_books !== undefined ? Boolean(p.include_in_books) : current.include_in_books,
      notes: p.notes !== undefined ? p.notes : current.notes,
    };

    const res = await db.query<Record<string, unknown>>(
      `UPDATE public.bookkeeping_entries
       SET merchant_or_counterparty = $1,
           tin = $2,
           document_number = $3,
           transaction_date = $4::date,
           document_category = $5,
           flow_direction = $6,
           ra11976_doc_class = $7,
           coa_code = $8,
           payment_channel = $9,
           gross_centavos = $10::bigint,
           vatable_sales_centavos = $11::bigint,
           vat_amount_centavos = $12::bigint,
           vat_exempt_centavos = $13::bigint,
           zero_rated_centavos = $14::bigint,
           withholding_tax_centavos = $15::bigint,
           provenance = $16,
           is_informal_cash = $17::boolean,
           math_mismatch = $18::boolean,
           duplicate_suspect = $19::boolean,
           needs_review = $20::boolean,
           include_in_books = $21::boolean,
           notes = $22,
           is_user_edited = TRUE,
           updated_at = NOW()
       WHERE id = $23::uuid AND user_id = $24::uuid AND workspace_id = $25::uuid
       RETURNING *`,
      [
        merged.merchant_or_counterparty,
        merged.tin,
        merged.document_number,
        merged.transaction_date,
        merged.document_category,
        merged.flow_direction,
        merged.ra11976_doc_class,
        merged.coa_code,
        merged.payment_channel,
        merged.gross_centavos,
        merged.vatable_sales_centavos,
        merged.vat_amount_centavos,
        merged.vat_exempt_centavos,
        merged.zero_rated_centavos,
        merged.withholding_tax_centavos,
        merged.provenance,
        merged.is_informal_cash,
        merged.math_mismatch,
        merged.duplicate_suspect,
        merged.needs_review,
        merged.include_in_books,
        merged.notes,
        params.rowId,
        params.userId,
        params.workspaceId,
      ],
    );
    return normalizeBookkeepingEntryRow(res.rows[0]);
  }

  const supabase = await createSupabaseServerClient();
  const { data: existingRow } = await supabase
    .from('bookkeeping_entries')
    .select('*')
    .eq('id', params.rowId)
    .eq('user_id', params.userId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle();
  if (!existingRow) {
    throw new TingiApiError('FORBIDDEN', 'Bookkeeping entry not found or access denied.');
  }

  const current = normalizeBookkeepingEntryRow(existingRow as Record<string, unknown>);
  const p = params.patch;
  const updatePayload = {
    merchant_or_counterparty: p.merchant_or_counterparty ?? current.merchant_or_counterparty,
    tin: p.tin !== undefined ? p.tin : current.tin,
    document_number: p.document_number !== undefined ? p.document_number : current.document_number,
    transaction_date: p.transaction_date !== undefined ? normalizePgDate(p.transaction_date) : current.transaction_date,
    document_category: p.document_category ?? current.document_category,
    flow_direction: p.flow_direction ?? current.flow_direction,
    ra11976_doc_class: p.ra11976_doc_class ?? current.ra11976_doc_class,
    coa_code: p.coa_code ?? current.coa_code,
    payment_channel: p.payment_channel ?? current.payment_channel,
    gross_centavos: p.gross_centavos !== undefined ? toIntCentavos(p.gross_centavos) : current.gross_centavos,
    vatable_sales_centavos:
      p.vatable_sales_centavos !== undefined ? toIntCentavos(p.vatable_sales_centavos) : current.vatable_sales_centavos,
    vat_amount_centavos:
      p.vat_amount_centavos !== undefined ? toIntCentavos(p.vat_amount_centavos) : current.vat_amount_centavos,
    vat_exempt_centavos:
      p.vat_exempt_centavos !== undefined ? toIntCentavos(p.vat_exempt_centavos) : current.vat_exempt_centavos,
    zero_rated_centavos:
      p.zero_rated_centavos !== undefined ? toIntCentavos(p.zero_rated_centavos) : current.zero_rated_centavos,
    withholding_tax_centavos:
      p.withholding_tax_centavos !== undefined
        ? toIntCentavos(p.withholding_tax_centavos)
        : current.withholding_tax_centavos,
    provenance: p.provenance ?? current.provenance,
    is_informal_cash:
      p.is_informal_cash !== undefined ? Boolean(p.is_informal_cash) : current.is_informal_cash,
    math_mismatch: p.math_mismatch !== undefined ? Boolean(p.math_mismatch) : current.math_mismatch,
    duplicate_suspect:
      p.duplicate_suspect !== undefined ? Boolean(p.duplicate_suspect) : current.duplicate_suspect,
    needs_review: p.needs_review !== undefined ? Boolean(p.needs_review) : current.needs_review,
    include_in_books: p.include_in_books !== undefined ? Boolean(p.include_in_books) : current.include_in_books,
    notes: p.notes !== undefined ? p.notes : current.notes,
    is_user_edited: true,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('bookkeeping_entries')
    .update(updatePayload)
    .eq('id', params.rowId)
    .eq('user_id', params.userId)
    .eq('workspace_id', params.workspaceId)
    .select('*')
    .single();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return normalizeBookkeepingEntryRow(data as Record<string, unknown>);
}

export async function getLatestBookkeepingRun<TDeliverables = Record<string, unknown>>(
  userId: string,
  workspaceId: string,
): Promise<BookkeepingRunRecord<TDeliverables> | null> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.bookkeeping_runs
       WHERE user_id = $1::uuid AND workspace_id = $2::uuid
       ORDER BY created_at DESC LIMIT 1`,
      [userId, workspaceId],
    );
    return res.rows[0] ? normalizeBookkeepingRunRow<TDeliverables>(res.rows[0]) : null;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('bookkeeping_runs')
    .select('*')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return data ? normalizeBookkeepingRunRow<TDeliverables>(data as Record<string, unknown>) : null;
}

export async function applyBookkeepingProfileRollforward(
  params: ApplyBookkeepingRollforwardInput,
): Promise<ApplyBookkeepingRollforwardResult> {
  const sanitizedDelta = sanitizeProfileDelta(params.profileDelta);
  const normalizedCarried = normalizeCarriedForwardBalances(params.carriedForwardBalances);
  const carriedForward: CarriedForwardBalances =
    params.periodEnd && normalizedCarried.last_period_end === undefined
      ? { ...normalizedCarried, last_period_end: normalizePgDate(params.periodEnd) }
      : normalizedCarried;

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      res: {
        applied: boolean;
        idempotent_replay: boolean;
        profile: Record<string, unknown>;
      };
    }>(
      `SELECT public.apply_bookkeeping_profile_rollforward($1::uuid, $2::uuid, $3, $4::jsonb, $5::jsonb) AS res`,
      [
        params.userId,
        params.runId,
        params.periodLabel,
        JSON.stringify(sanitizedDelta),
        JSON.stringify(carriedForward),
      ],
    );
    const payload = res.rows[0].res;
    return {
      applied: Boolean(payload.applied),
      idempotent_replay: Boolean(payload.idempotent_replay),
      profile: normalizeBusinessProfileRow(payload.profile),
    };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('apply_bookkeeping_profile_rollforward', {
    p_user_id: params.userId,
    p_run_id: params.runId,
    p_period_label: params.periodLabel,
    p_profile_delta: sanitizedDelta,
    p_carried_forward_balances: carriedForward,
  });
  if (error) throw new Error(error.message);
  const payload = data as {
    applied: boolean;
    idempotent_replay: boolean;
    profile: Record<string, unknown>;
  };
  return {
    applied: Boolean(payload.applied),
    idempotent_replay: Boolean(payload.idempotent_replay),
    profile: normalizeBusinessProfileRow(payload.profile),
  };
}

export async function updateBookkeepingRunDeliverables<TDeliverables = Record<string, unknown>>(params: {
  userId: string;
  workspaceId: string;
  runId: string;
  deliverables: TDeliverables;
  profileDelta?: BookkeepingProfileDelta;
  carriedForwardBalances?: CarriedForwardBalances;
}): Promise<{ run: BookkeepingRunRecord<TDeliverables>; profile: BusinessProfileRecord | null }> {
  const sanitizedDelta = params.profileDelta ? sanitizeProfileDelta(params.profileDelta) : null;
  const normalizedCarried =
    params.carriedForwardBalances !== undefined
      ? normalizeCarriedForwardBalances(params.carriedForwardBalances)
      : null;

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    try {
      const res = await db.query<{
        res: {
          run: Record<string, unknown>;
          profile: Record<string, unknown> | null;
        };
      }>(
        `SELECT public.update_bookkeeping_run_deliverables(
          $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::jsonb, $6::jsonb
        ) AS res`,
        [
          params.userId,
          params.workspaceId,
          params.runId,
          JSON.stringify(params.deliverables),
          sanitizedDelta ? JSON.stringify(sanitizedDelta) : null,
          normalizedCarried ? JSON.stringify(normalizedCarried) : null,
        ],
      );
      const payload = res.rows[0].res;
      return {
        run: normalizeBookkeepingRunRow<TDeliverables>(payload.run),
        profile: payload.profile ? normalizeBusinessProfileRow(payload.profile) : null,
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes('BOOKKEEPING_RUN_NOT_FOUND')) {
        throw new TingiApiError('FORBIDDEN', 'Bookkeeping run not found or access denied.');
      }
      throw err;
    }
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('update_bookkeeping_run_deliverables', {
    p_user_id: params.userId,
    p_workspace_id: params.workspaceId,
    p_run_id: params.runId,
    p_deliverables: params.deliverables,
    p_profile_delta: sanitizedDelta,
    p_carried_forward_balances: normalizedCarried,
  });
  if (error) {
    if (error.message.includes('BOOKKEEPING_RUN_NOT_FOUND')) {
      throw new TingiApiError('FORBIDDEN', 'Bookkeeping run not found or access denied.');
    }
    throw new Error(error.message);
  }
  const payload = data as {
    run: Record<string, unknown>;
    profile: Record<string, unknown> | null;
  };
  return {
    run: normalizeBookkeepingRunRow<TDeliverables>(payload.run),
    profile: payload.profile ? normalizeBusinessProfileRow(payload.profile) : null,
  };
}

// =============================================================================
// P1-1: Multi-TIN Client Profiles & P0-3: RA 10173 Raw Artifact Purge Helpers
// =============================================================================

export async function listClientProfiles(userId: string): Promise<ClientProfileRecord[]> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.client_profiles WHERE user_id = $1::uuid ORDER BY created_at ASC`,
      [userId],
    );
    return res.rows.map(normalizeClientProfileRow);
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeClientProfileRow);
}

export async function getClientProfile(userId: string, clientId: string): Promise<ClientProfileRecord | null> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.client_profiles WHERE id = $1::uuid AND user_id = $2::uuid`,
      [clientId, userId],
    );
    return res.rows[0] ? normalizeClientProfileRow(res.rows[0]) : null;
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('id', clientId)
    .eq('user_id', userId)
    .maybeSingle();
  return data ? normalizeClientProfileRow(data as Record<string, unknown>) : null;
}

export async function createClientProfile(
  userId: string,
  input: CreateClientProfileInput,
): Promise<ClientProfileRecord> {
  const cash = toIntCentavos(input.cash_on_hand_centavos, 0);
  const bank = toIntCentavos(input.bank_balance_centavos, 0);
  const ewallet = toIntCentavos(input.ewallet_balance_centavos, 0);
  const ar = toIntCentavos(input.ar_balance_centavos, 0);
  const ap = toIntCentavos(input.ap_balance_centavos, 0);

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `INSERT INTO public.client_profiles (
        user_id, business_name, tin, industry, tax_regime,
        cash_on_hand_centavos, bank_balance_centavos, ewallet_balance_centavos,
        ar_balance_centavos, ap_balance_centavos, updated_at
      ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
      RETURNING *`,
      [
        userId,
        input.business_name.trim(),
        input.tin,
        input.industry ?? 'other',
        input.tax_regime,
        cash,
        bank,
        ewallet,
        ar,
        ap,
      ],
    );
    return normalizeClientProfileRow(res.rows[0]);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('client_profiles')
    .insert({
      user_id: userId,
      business_name: input.business_name.trim(),
      tin: input.tin,
      industry: input.industry ?? 'other',
      tax_regime: input.tax_regime,
      cash_on_hand_centavos: cash,
      bank_balance_centavos: bank,
      ewallet_balance_centavos: ewallet,
      ar_balance_centavos: ar,
      ap_balance_centavos: ap,
      updated_at: new Date().toISOString(),
    })
    .select('*')
    .single();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return normalizeClientProfileRow(data as Record<string, unknown>);
}

export async function deleteClientProfile(userId: string, clientId: string): Promise<boolean> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{ id: string }>(
      `DELETE FROM public.client_profiles WHERE id = $1::uuid AND user_id = $2::uuid RETURNING id`,
      [clientId, userId],
    );
    return res.rows.length > 0;
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('client_profiles')
    .delete()
    .eq('id', clientId)
    .eq('user_id', userId)
    .select('id');
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return (data?.length ?? 0) > 0;
}

export async function applyClientProfileRollforward(params: {
  userId: string;
  clientProfileId: string;
  runId: string;
  periodLabel: string;
  periodEnd?: string;
  profileDelta: BookkeepingProfileDelta;
  carriedForwardBalances: CarriedForwardBalances;
}): Promise<{ applied: boolean; idempotent_replay: boolean; client_profile: ClientProfileRecord }> {
  const sanitizedDelta = sanitizeProfileDelta(params.profileDelta);
  const normalizedCarried = normalizeCarriedForwardBalances(params.carriedForwardBalances);
  const carriedForward: CarriedForwardBalances =
    params.periodEnd && normalizedCarried.last_period_end === undefined
      ? { ...normalizedCarried, last_period_end: normalizePgDate(params.periodEnd) }
      : normalizedCarried;

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      res: {
        applied: boolean;
        idempotent_replay: boolean;
        client_profile: Record<string, unknown>;
      };
    }>(
      `SELECT public.apply_client_profile_rollforward($1::uuid, $2::uuid, $3::uuid, $4, $5::jsonb, $6::jsonb) AS res`,
      [
        params.userId,
        params.clientProfileId,
        params.runId,
        params.periodLabel,
        JSON.stringify(sanitizedDelta),
        JSON.stringify(carriedForward),
      ],
    );
    const payload = res.rows[0].res;
    return {
      applied: Boolean(payload.applied),
      idempotent_replay: Boolean(payload.idempotent_replay),
      client_profile: normalizeClientProfileRow(payload.client_profile),
    };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('apply_client_profile_rollforward', {
    p_user_id: params.userId,
    p_client_profile_id: params.clientProfileId,
    p_run_id: params.runId,
    p_period_label: params.periodLabel,
    p_profile_delta: sanitizedDelta,
    p_carried_forward_balances: carriedForward,
  });
  if (error) throw new Error(error.message);
  const payload = data as {
    applied: boolean;
    idempotent_replay: boolean;
    client_profile: Record<string, unknown>;
  };
  return {
    applied: Boolean(payload.applied),
    idempotent_replay: Boolean(payload.idempotent_replay),
    client_profile: normalizeClientProfileRow(payload.client_profile),
  };
}

export async function updateClientBookkeepingRunDeliverables<TDeliverables = Record<string, unknown>>(params: {
  userId: string;
  clientProfileId: string;
  workspaceId: string;
  runId: string;
  deliverables: TDeliverables;
  profileDelta?: BookkeepingProfileDelta;
  carriedForwardBalances?: CarriedForwardBalances;
}): Promise<{ run: BookkeepingRunRecord<TDeliverables>; client_profile: ClientProfileRecord | null }> {
  const sanitizedDelta = params.profileDelta ? sanitizeProfileDelta(params.profileDelta) : null;
  const normalizedCarried =
    params.carriedForwardBalances !== undefined
      ? normalizeCarriedForwardBalances(params.carriedForwardBalances)
      : null;

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<{
      res: {
        run: Record<string, unknown>;
        client_profile: Record<string, unknown> | null;
      };
    }>(
      `SELECT public.update_client_bookkeeping_run_deliverables(
        $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::jsonb, $6::jsonb, $7::jsonb
      ) AS res`,
      [
        params.userId,
        params.clientProfileId,
        params.workspaceId,
        params.runId,
        JSON.stringify(params.deliverables),
        sanitizedDelta ? JSON.stringify(sanitizedDelta) : null,
        normalizedCarried ? JSON.stringify(normalizedCarried) : null,
      ],
    );
    const payload = res.rows[0].res;
    return {
      run: normalizeBookkeepingRunRow<TDeliverables>(payload.run),
      client_profile: payload.client_profile ? normalizeClientProfileRow(payload.client_profile) : null,
    };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('update_client_bookkeeping_run_deliverables', {
    p_user_id: params.userId,
    p_client_profile_id: params.clientProfileId,
    p_workspace_id: params.workspaceId,
    p_run_id: params.runId,
    p_deliverables: params.deliverables,
    p_profile_delta: sanitizedDelta,
    p_carried_forward_balances: normalizedCarried,
  });
  if (error) throw new Error(error.message);
  const payload = data as {
    run: Record<string, unknown>;
    client_profile: Record<string, unknown> | null;
  };
  return {
    run: normalizeBookkeepingRunRow<TDeliverables>(payload.run),
    client_profile: payload.client_profile ? normalizeClientProfileRow(payload.client_profile) : null,
  };
}

export interface Ra10173DeletionCertificate {
  certificate_code: string;
  purged_at_manila: string;
  purged_files_count: number;
  sha256_hashes: string[];
}

export async function purgeWorkspaceRawArtifacts(
  userId: string,
  workspaceId: string,
): Promise<Ra10173DeletionCertificate> {
  const certificateCode = `RA10173-${workspaceId.slice(0, 8).toUpperCase()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const purgedAtManila = formatManilaDateTime(new Date());

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const wsRes = await db.query<{ user_id: string; metadata: unknown }>(
      `SELECT user_id, metadata FROM public.workspace_sessions WHERE id = $1::uuid`,
      [workspaceId],
    );
    const ws = wsRes.rows[0];
    if (!ws || ws.user_id !== userId) {
      throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
    }

    const artRes = await db.query<{
      id: string;
      storage_path: string;
      sha256_hash: string;
      purged_at: string | null;
    }>(
      `SELECT id, storage_path, sha256_hash, purged_at::text
       FROM public.uploaded_artifacts
       WHERE workspace_id = $1::uuid AND user_id = $2::uuid`,
      [workspaceId, userId],
    );

    const hashes: string[] = [];
    for (const art of artRes.rows) {
      hashes.push(art.sha256_hash);
      const localPath = path.join(getSandboxStorageDir(), art.storage_path);
      if (fs.existsSync(localPath)) {
        fs.rmSync(localPath, { force: true });
      }
    }

    await db.query(
      `UPDATE public.uploaded_artifacts
       SET purged_at = NOW(), purge_certificate_code = $1
       WHERE workspace_id = $2::uuid AND user_id = $3::uuid`,
      [certificateCode, workspaceId, userId],
    );

    const existingMeta = normalizeJsonValue<Record<string, unknown>>(ws.metadata, {});
    const cert: Ra10173DeletionCertificate = {
      certificate_code: certificateCode,
      purged_at_manila: purgedAtManila,
      purged_files_count: artRes.rows.length,
      sha256_hashes: hashes,
    };
    await db.query(
      `UPDATE public.workspace_sessions
       SET metadata = $1::jsonb, updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $3::uuid`,
      [JSON.stringify({ ...existingMeta, ra10173_deletion_certificate: cert }), workspaceId, userId],
    );

    return cert;
  }

  const supabase = await createSupabaseServerClient();
  const { data: ws } = await supabase
    .from('workspace_sessions')
    .select('id, user_id, metadata')
    .eq('id', workspaceId)
    .maybeSingle();
  if (!ws || ws.user_id !== userId) {
    throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
  }

  const admin = createSupabaseAdminClient();
  const { data: arts } = await admin
    .from('uploaded_artifacts')
    .select('id, storage_path, sha256_hash')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId);

  const storagePaths = ((arts ?? []) as Array<{ storage_path: string }>).map((a) => a.storage_path);
  if (storagePaths.length > 0) {
    await admin.storage.from('tingi-uploads').remove(storagePaths);
  }

  await admin
    .from('uploaded_artifacts')
    .update({ purged_at: new Date().toISOString(), purge_certificate_code: certificateCode })
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId);

  const cert: Ra10173DeletionCertificate = {
    certificate_code: certificateCode,
    purged_at_manila: purgedAtManila,
    purged_files_count: storagePaths.length,
    sha256_hashes: ((arts ?? []) as Array<{ sha256_hash: string }>).map((a) => a.sha256_hash),
  };
  const existingMeta = normalizeJsonValue<Record<string, unknown>>(ws.metadata, {});
  await supabase
    .from('workspace_sessions')
    .update({
      metadata: { ...existingMeta, ra10173_deletion_certificate: cert },
      updated_at: new Date().toISOString(),
    })
    .eq('id', workspaceId)
    .eq('user_id', userId);

  return cert;
}
