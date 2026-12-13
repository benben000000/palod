import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isSandboxMode } from '@/lib/supabase/admin';
import {
  type AgentCode,
  type BankTransactionRecord,
  type BookkeepingEntryRecord as AdapterBookkeepingEntryRecord,
  type DtrRowRecord,
  type PayrollRunItemRecord,
  type PayrollRunRecord,
  type ReceiptRowRecord,
  type SocmedOutputRecord,
  type UpdateBookkeepingEntryPatch,
  getSandboxDb,
  normalizeBookkeepingEntryRow,
  normalizeBookkeepingRunRow,
  updateBookkeepingEntryRow,
} from './data-adapter';
import { TingiApiError } from './errors';
import {
  type BirShieldItemDbRecord,
  type LegalShieldItemDbRecord,
  type PresyoBomItemDbRecord,
  normalizeBirShieldRow,
  normalizeLegalShieldRow,
  normalizePresyoBomRow,
} from './four-desk-adapter';
import { computeLegalShieldDeliverables } from '@/lib/engines/legal-shield';
import { computeChannelNetProfitCentavos, computeTrueEpCostCentavos, DEFAULT_PH_CHANNEL_PROFILES, solveRecommendedChannelSrpCentavos } from '@/lib/engines/presyo-costing';
import { formatPhpAscii } from '@/lib/engines/centavos';
import { validateBookkeepingEntryMath } from '@/lib/engines/bookkeeping';
import type {
  BookkeepingDeliverables,
  BookkeepingEntryRecord,
  BookkeepingRunRecord,
  CoaCode,
  DocumentCategoryCode,
  FlowDirection,
  PaymentChannel,
  Ra11976DocClass,
} from '@/lib/engines/bookkeeping-types';
import { parseShiftMinutes } from '@/lib/engines/ph-payroll';
import { splitInclusiveVat, validateReceiptMath, type VatClassification } from '@/lib/engines/vat-pnl';
import { toManilaDateString } from '@/lib/time';

function normalizePgDate(val: unknown): string {
  if (val instanceof Date) return toManilaDateString(val);
  const s = String(val ?? '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? s.slice(0, 10) : toManilaDateString(parsed);
}

function normalizePgTime(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val);
  return s.length >= 5 ? s.slice(0, 5) : s;
}

function normalizePaymentChannel(channel: string): PaymentChannel {
  switch (channel) {
    case 'CASH':
    case 'BANK':
    case 'EWALLET':
    case 'AR':
    case 'AP':
    case 'NON_CASH':
      return channel;
    case 'ACCOUNTS_RECEABLE':
      return 'AR';
    case 'ACCOUNTS_PAYABLE':
      return 'AP';
    case 'CREDIT_AP_AR':
    case 'OTHER':
    default:
      return 'NON_CASH';
  }
}

function inferVatClassification(row: Pick<AdapterBookkeepingEntryRecord, 'vat_amount_centavos' | 'vatable_sales_centavos' | 'zero_rated_centavos'>): VatClassification {
  if (row.vat_amount_centavos > 0 || row.vatable_sales_centavos > 0) return 'VATABLE';
  if (row.zero_rated_centavos > 0) return 'ZERO_RATED';
  return 'VAT_EXEMPT';
}

function parseIntMapField(metadata: unknown, field: string): Record<string, number> {
  let metaObj: unknown = metadata;
  if (typeof metaObj === 'string') {
    try {
      metaObj = JSON.parse(metaObj);
    } catch {
      return {};
    }
  }
  if (!metaObj || typeof metaObj !== 'object' || Array.isArray(metaObj)) {
    return {};
  }
  const raw = (metaObj as Record<string, unknown>)[field];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [entryId, val] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) {
      out[entryId] = Math.trunc(n);
    }
  }
  return out;
}

export function parseMarketplaceFeesMap(metadata: unknown): Record<string, number> {
  return parseIntMapField(metadata, 'marketplace_fees_by_entry_id');
}

export function parseShippingClawbacksMap(metadata: unknown): Record<string, number> {
  return parseIntMapField(metadata, 'shipping_clawbacks_by_entry_id');
}

export function toEngineBookkeepingEntry(
  row: AdapterBookkeepingEntryRecord,
  marketplaceFeeCentavos = 0,
  shippingClawbackCentavos = 0,
): BookkeepingEntryRecord {
  const flowDirection: FlowDirection =
    row.flow_direction === 'PRIOR_BALANCE' ? 'PRIOR' : (row.flow_direction as FlowDirection);
  return {
    id: row.id,
    user_id: row.user_id,
    workspace_id: row.workspace_id,
    job_id: row.job_id,
    source_artifact_id: row.source_artifact_id,
    document_category: row.document_category as DocumentCategoryCode,
    flow_direction: flowDirection,
    ra11976_doc_class: row.ra11976_doc_class as Ra11976DocClass,
    merchant_or_counterparty: row.merchant_or_counterparty,
    tin: row.tin,
    document_number: row.document_number,
    transaction_date: row.transaction_date,
    coa_code: row.coa_code as CoaCode,
    payment_channel: normalizePaymentChannel(String(row.payment_channel)),
    vat_classification: inferVatClassification(row),
    gross_centavos: row.gross_centavos,
    vatable_sales_centavos: row.vatable_sales_centavos,
    vat_amount_centavos: row.vat_amount_centavos,
    vat_exempt_centavos: row.vat_exempt_centavos,
    zero_rated_centavos: row.zero_rated_centavos,
    withholding_tax_centavos: row.withholding_tax_centavos,
    marketplace_fee_centavos: marketplaceFeeCentavos,
    shipping_clawback_centavos: shippingClawbackCentavos,
    provenance: row.provenance,
    is_informal_cash: row.is_informal_cash,
    confidence_score: row.confidence_score,
    math_mismatch: row.math_mismatch,
    duplicate_suspect: row.duplicate_suspect,
    needs_review: row.needs_review,
    include_in_books: row.include_in_books,
    is_user_edited: row.is_user_edited,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface WorkspaceDetail {
  workspace: {
    id: string;
    user_id: string;
    agent_code: AgentCode;
    client_profile_id?: string | null;
    title: string;
    metadata: Record<string, unknown>;
    created_at: string;
    updated_at: string;
  };
  receipt_rows: ReceiptRowRecord[];
  bank_transactions: BankTransactionRecord[];
  socmed_outputs: SocmedOutputRecord[];
  dtr_rows: DtrRowRecord[];
  payroll_runs: PayrollRunRecord[];
  payroll_run_items: PayrollRunItemRecord[];
  bookkeeping_entries: BookkeepingEntryRecord[];
  bookkeeping_runs: BookkeepingRunRecord[];
  bir_shield_items?: BirShieldItemDbRecord[];
  legal_shield_items?: LegalShieldItemDbRecord[];
  presyo_bom_items?: PresyoBomItemDbRecord[];
}

export async function listWorkspacesForUser(
  userId: string,
  agentCode?: AgentCode,
  clientProfileId?: string | null,
) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    if (agentCode && clientProfileId === '__primary__') {
      const res = await db.query(
        `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid AND agent_code = $2 AND client_profile_id IS NULL ORDER BY updated_at DESC LIMIT 20`,
        [userId, agentCode],
      );
      return res.rows;
    }
    if (agentCode && clientProfileId) {
      const res = await db.query(
        `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid AND agent_code = $2 AND client_profile_id = $3::uuid ORDER BY updated_at DESC LIMIT 20`,
        [userId, agentCode, clientProfileId],
      );
      return res.rows;
    }
    if (clientProfileId === '__primary__') {
      const res = await db.query(
        `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid AND client_profile_id IS NULL ORDER BY updated_at DESC LIMIT 20`,
        [userId],
      );
      return res.rows;
    }
    if (clientProfileId) {
      const res = await db.query(
        `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid AND client_profile_id = $2::uuid ORDER BY updated_at DESC LIMIT 20`,
        [userId, clientProfileId],
      );
      return res.rows;
    }
    const res = agentCode
      ? await db.query(
          `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid AND agent_code = $2 ORDER BY updated_at DESC LIMIT 20`,
          [userId, agentCode],
        )
      : await db.query(
          `SELECT * FROM public.workspace_sessions WHERE user_id = $1::uuid ORDER BY updated_at DESC LIMIT 20`,
          [userId],
        );
    return res.rows;
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase.from('workspace_sessions').select('*').eq('user_id', userId).order('updated_at', { ascending: false }).limit(20);
  if (agentCode) query = query.eq('agent_code', agentCode);
  if (clientProfileId === '__primary__') {
    query = query.is('client_profile_id', null);
  } else if (clientProfileId) {
    query = query.eq('client_profile_id', clientProfileId);
  }
  const { data } = await query;
  return data ?? [];
}

export async function getWorkspaceDetail(userId: string, workspaceId: string): Promise<WorkspaceDetail> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const wsRes = await db.query<WorkspaceDetail['workspace']>(
      `SELECT id, user_id, agent_code, client_profile_id, title, metadata, created_at::text, updated_at::text
       FROM public.workspace_sessions WHERE id = $1::uuid`,
      [workspaceId],
    );
    const ws = wsRes.rows[0];
    if (!ws || ws.user_id !== userId) {
      throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
    }

    const [receipts, bankTx, socmed, dtrs, runs, bkEntries, bkRuns, birItems, legalItems, presyoItems] = await Promise.all([
      db.query<ReceiptRowRecord>(`SELECT * FROM public.receipt_rows WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY transaction_date DESC, created_at ASC`, [workspaceId, userId]),
      db.query<BankTransactionRecord>(`SELECT * FROM public.bank_transactions WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY transaction_date DESC, created_at ASC`, [workspaceId, userId]),
      db.query<SocmedOutputRecord>(`SELECT * FROM public.socmed_outputs WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY day_index ASC, created_at ASC`, [workspaceId, userId]),
      db.query<DtrRowRecord>(`SELECT * FROM public.dtr_rows WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY work_date ASC, employee_name_raw ASC`, [workspaceId, userId]),
      db.query<PayrollRunRecord>(`SELECT * FROM public.payroll_runs WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY created_at DESC`, [workspaceId, userId]),
      db.query<Record<string, unknown>>(`SELECT * FROM public.bookkeeping_entries WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY transaction_date DESC, entry_index ASC, created_at ASC`, [workspaceId, userId]),
      db.query<Record<string, unknown>>(`SELECT * FROM public.bookkeeping_runs WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY created_at DESC`, [workspaceId, userId]),
      db.query<Record<string, unknown>>(`SELECT * FROM public.bir_shield_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY created_at ASC`, [workspaceId, userId]),
      db.query<Record<string, unknown>>(`SELECT * FROM public.legal_shield_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY created_at ASC`, [workspaceId, userId]),
      db.query<Record<string, unknown>>(`SELECT * FROM public.presyo_bom_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid ORDER BY created_at ASC`, [workspaceId, userId]),
    ]);

    const latestRunId = runs.rows[0]?.id;
    const runItems = latestRunId
      ? await db.query<PayrollRunItemRecord>(`SELECT * FROM public.payroll_run_items WHERE payroll_run_id = $1::uuid AND user_id = $2::uuid ORDER BY employee_name ASC`, [latestRunId, userId])
      : { rows: [] as PayrollRunItemRecord[] };

    const marketplaceFeesMap = parseMarketplaceFeesMap(ws.metadata);
    const shippingClawbacksMap = parseShippingClawbacksMap(ws.metadata);

    return {
      workspace: {
        ...ws,
        client_profile_id: ws.client_profile_id ?? null,
      },
      receipt_rows: receipts.rows.map((r) => ({
        ...r,
        transaction_date: normalizePgDate(r.transaction_date),
        gross_centavos: Number(r.gross_centavos),
        vatable_sales_centavos: Number(r.vatable_sales_centavos),
        vat_amount_centavos: Number(r.vat_amount_centavos),
        vat_exempt_centavos: Number(r.vat_exempt_centavos),
        zero_rated_centavos: Number(r.zero_rated_centavos),
        confidence_score: Number(r.confidence_score),
      })),
      bank_transactions: bankTx.rows.map((b) => ({
        ...b,
        transaction_date: normalizePgDate(b.transaction_date),
        debit_centavos: Number(b.debit_centavos),
        credit_centavos: Number(b.credit_centavos),
        running_balance_centavos: b.running_balance_centavos === null ? null : Number(b.running_balance_centavos),
      })),
      socmed_outputs: socmed.rows.map((s) => ({
        ...s,
        scheduled_date: s.scheduled_date ? normalizePgDate(s.scheduled_date) : null,
      })),
      dtr_rows: dtrs.rows.map((d) => ({
        ...d,
        work_date: normalizePgDate(d.work_date),
        time_in: normalizePgTime(d.time_in),
        time_out: normalizePgTime(d.time_out),
        confidence_score: Number(d.confidence_score),
      })),
      payroll_runs: runs.rows.map((r) => ({
        ...r,
        period_start: normalizePgDate(r.period_start),
        period_end: normalizePgDate(r.period_end),
        total_gross_centavos: Number(r.total_gross_centavos),
        total_deductions_centavos: Number(r.total_deductions_centavos),
        total_net_centavos: Number(r.total_net_centavos),
      })),
      payroll_run_items: runItems.rows.map((item) => ({
        ...item,
        daily_rate_centavos: Number(item.daily_rate_centavos),
        regular_pay_centavos: Number(item.regular_pay_centavos),
        overtime_pay_centavos: Number(item.overtime_pay_centavos),
        night_diff_centavos: Number(item.night_diff_centavos),
        holiday_pay_centavos: Number(item.holiday_pay_centavos),
        late_deduction_centavos: Number(item.late_deduction_centavos),
        gross_pay_centavos: Number(item.gross_pay_centavos),
        sss_ee_centavos: Number(item.sss_ee_centavos),
        sss_er_centavos: Number(item.sss_er_centavos),
        philhealth_ee_centavos: Number(item.philhealth_ee_centavos),
        philhealth_er_centavos: Number(item.philhealth_er_centavos),
        pagibig_ee_centavos: Number(item.pagibig_ee_centavos),
        pagibig_er_centavos: Number(item.pagibig_er_centavos),
        withholding_tax_centavos: Number(item.withholding_tax_centavos),
        cash_advance_centavos: Number(item.cash_advance_centavos ?? 0),
        commission_centavos: Number(item.commission_centavos ?? 0),
        deminimis_exempt_centavos: Number(item.deminimis_exempt_centavos ?? 0),
        sss_mpf_ee_centavos: Number(item.sss_mpf_ee_centavos ?? 0),
        sss_mpf_er_centavos: Number(item.sss_mpf_er_centavos ?? 0),
        sss_ec_er_centavos: Number(item.sss_ec_er_centavos ?? 0),
        loan_deduction_centavos: Number(item.loan_deduction_centavos ?? 0),
        thirteenth_month_centavos: Number(item.thirteenth_month_centavos ?? 0),
        sil_payout_centavos: Number(item.sil_payout_centavos ?? 0),
        final_backpay_net_centavos: Number(item.final_backpay_net_centavos ?? 0),
        is_separating: Boolean(item.is_separating),
        unused_sil_days: Number(item.unused_sil_days ?? 0),
        ytd_basic_earned_centavos: Number(item.ytd_basic_earned_centavos ?? 0),
        net_pay_centavos: Number(item.net_pay_centavos),
      })),
      bookkeeping_entries: bkEntries.rows.map((r) => {
        const normalized = normalizeBookkeepingEntryRow(r);
        return toEngineBookkeepingEntry(
          normalized,
          marketplaceFeesMap[normalized.id] ?? 0,
          shippingClawbacksMap[normalized.id] ?? 0,
        );
      }),
      bookkeeping_runs: bkRuns.rows.map((r) =>
        normalizeBookkeepingRunRow<BookkeepingDeliverables>(r) as unknown as BookkeepingRunRecord,
      ),
      bir_shield_items: birItems.rows.map(normalizeBirShieldRow),
      legal_shield_items: legalItems.rows.map(normalizeLegalShieldRow),
      presyo_bom_items: presyoItems.rows.map(normalizePresyoBomRow),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: ws } = await supabase
    .from('workspace_sessions')
    .select('*')
    .eq('id', workspaceId)
    .maybeSingle();
  if (!ws || ws.user_id !== userId) {
    throw new TingiApiError('FORBIDDEN', 'Workspace not found or access denied.');
  }

  const [receipts, bankTx, socmed, dtrs, runs, bkEntries, bkRuns, birItems, legalItems, presyoItems] = await Promise.all([
    supabase.from('receipt_rows').select('*').eq('workspace_id', workspaceId).order('transaction_date', { ascending: false }),
    supabase.from('bank_transactions').select('*').eq('workspace_id', workspaceId).order('transaction_date', { ascending: false }),
    supabase.from('socmed_outputs').select('*').eq('workspace_id', workspaceId).order('day_index', { ascending: true }),
    supabase.from('dtr_rows').select('*').eq('workspace_id', workspaceId).order('work_date', { ascending: true }),
    supabase.from('payroll_runs').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: false }),
    supabase
      .from('bookkeeping_entries')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('transaction_date', { ascending: false })
      .order('entry_index', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('bookkeeping_runs')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false }),
    supabase.from('bir_shield_items').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: true }),
    supabase.from('legal_shield_items').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: true }),
    supabase.from('presyo_bom_items').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: true }),
  ]);

  const latestRunId = runs.data?.[0]?.id;
  const runItems = latestRunId
    ? await supabase.from('payroll_run_items').select('*').eq('payroll_run_id', latestRunId).order('employee_name', { ascending: true })
    : { data: [] };

  const marketplaceFeesMap = parseMarketplaceFeesMap((ws as WorkspaceDetail['workspace']).metadata);
  const shippingClawbacksMap = parseShippingClawbacksMap((ws as WorkspaceDetail['workspace']).metadata);

  return {
    workspace: {
      ...(ws as WorkspaceDetail['workspace']),
      client_profile_id: (ws as WorkspaceDetail['workspace']).client_profile_id ?? null,
    },
    receipt_rows: (receipts.data ?? []) as ReceiptRowRecord[],
    bank_transactions: (bankTx.data ?? []) as BankTransactionRecord[],
    socmed_outputs: (socmed.data ?? []) as SocmedOutputRecord[],
    dtr_rows: (dtrs.data ?? []) as DtrRowRecord[],
    payroll_runs: (runs.data ?? []) as PayrollRunRecord[],
    payroll_run_items: ((runItems.data ?? []) as PayrollRunItemRecord[]).map((item) => ({
      ...item,
      cash_advance_centavos: Number(item.cash_advance_centavos ?? 0),
    })),
    bookkeeping_entries: ((bkEntries.data ?? []) as Record<string, unknown>[]).map((r) => {
      const normalized = normalizeBookkeepingEntryRow(r);
      return toEngineBookkeepingEntry(
        normalized,
        marketplaceFeesMap[normalized.id] ?? 0,
        shippingClawbacksMap[normalized.id] ?? 0,
      );
    }),
    bookkeeping_runs: ((bkRuns.data ?? []) as Record<string, unknown>[]).map(
      (r) => normalizeBookkeepingRunRow<BookkeepingDeliverables>(r) as unknown as BookkeepingRunRecord,
    ),
    bir_shield_items: ((birItems.data ?? []) as Record<string, unknown>[]).map(normalizeBirShieldRow),
    legal_shield_items: ((legalItems.data ?? []) as Record<string, unknown>[]).map(normalizeLegalShieldRow),
    presyo_bom_items: ((presyoItems.data ?? []) as Record<string, unknown>[]).map(normalizePresyoBomRow),
  };
}

const MASKED_LABEL = '[WATERMARKED KALIWAAN PREVIEW - UNLOCK FULL LEDGER]';

export function maskWorkspaceDetailIfWatermarked(detail: WorkspaceDetail): WorkspaceDetail {
  const locked = Boolean((detail.workspace.metadata as { watermark_locked?: boolean })?.watermark_locked);
  if (!locked) return detail;

  return {
    ...detail,
    bookkeeping_entries: detail.bookkeeping_entries.map((e, i) => ({
      ...e,
      merchant_or_counterparty: `Sample Row #${i + 1} ${MASKED_LABEL}`,
      tin: e.tin ? '***-***-***' : null,
      document_number: e.document_number ? 'MASKED-DOC' : null,
      notes: 'Unlock full ledger to reveal counterparty details & unwatermarked exports.',
    })),
    bank_transactions: detail.bank_transactions.map((b, i) => ({
      ...b,
      description: `Bank Line #${i + 1} ${MASKED_LABEL}`,
      reference_no: b.reference_no ? 'MASKED-REF' : null,
    })),
    bookkeeping_runs: detail.bookkeeping_runs.map((run) => ({
      ...run,
      deliverables: {
        ...run.deliverables,
        journals: {
          CASH_RECEIPTS: [],
          CASH_DISBURSEMENTS: [],
          SALES: [],
          PURCHASES: [],
          GENERAL: [],
        },
        bank_reconciliation: {
          ...run.deliverables.bank_reconciliation,
          lines: run.deliverables.bank_reconciliation.lines.map((l, i) => ({
            ...l,
            description: `Bank Line #${i + 1} ${MASKED_LABEL}`,
            reference_no: l.reference_no ? 'MASKED-REF' : null,
            matched_counterparty: l.matched_counterparty ? MASKED_LABEL : null,
          })),
        },
      },
    })),
  };
}

export async function updateWorkspaceMetadata(
  userId: string,
  workspaceId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(
      `UPDATE public.workspace_sessions
       SET metadata = $1::jsonb, updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $3::uuid`,
      [JSON.stringify(metadata), workspaceId, userId],
    );
    return;
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from('workspace_sessions')
    .update({ metadata, updated_at: new Date().toISOString() })
    .eq('id', workspaceId)
    .eq('user_id', userId);
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
}

function toSafeNonNegInt(val: unknown, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) throw new TingiApiError('BAD_REQUEST', 'Invalid numeric centavo value.');
  return Math.max(0, Math.trunc(n));
}

export async function updateWorkspaceRowZeroCredit(params: {
  userId: string;
  workspaceId: string;
  table:
    | 'bookkeeping_entries'
    | 'receipt_rows'
    | 'bank_transactions'
    | 'socmed_outputs'
    | 'dtr_rows'
    | 'bir_shield_items'
    | 'legal_shield_items'
    | 'presyo_bom_items';
  rowId: string;
  patch: Record<string, unknown>;
}) {
  const detail = await getWorkspaceDetail(params.userId, params.workspaceId);

  if (params.table === 'bir_shield_items') {
    const current = (detail.bir_shield_items ?? []).find((b) => b.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'BIR Shield item not found.');
    const income = toSafeNonNegInt(params.patch.income_payment_centavos, current.income_payment_centavos);
    const withheld = toSafeNonNegInt(params.patch.tax_withheld_centavos, current.tax_withheld_centavos);
    const include = params.patch.include_in_run !== undefined ? Boolean(params.patch.include_in_run) : current.include_in_run;
    const tin = params.patch.tin === undefined ? current.tin : (params.patch.tin as string | null);
    const needsReview = params.patch.needs_review !== undefined ? Boolean(params.patch.needs_review) : false;
    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query<Record<string, unknown>>(
        `UPDATE public.bir_shield_items
         SET income_payment_centavos = $1::bigint, tax_withheld_centavos = $2::bigint,
             tin = $3, include_in_run = $4::boolean, needs_review = $5::boolean,
             is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $6::uuid AND user_id = $7::uuid AND workspace_id = $8::uuid
         RETURNING *`,
        [income, withheld, tin, include, needsReview, params.rowId, params.userId, params.workspaceId],
      );
      return normalizeBirShieldRow(res.rows[0]);
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('bir_shield_items')
      .update({
        income_payment_centavos: income,
        tax_withheld_centavos: withheld,
        tin,
        include_in_run: include,
        needs_review: needsReview,
        is_user_edited: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.rowId)
      .eq('user_id', params.userId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return normalizeBirShieldRow(data as Record<string, unknown>);
  }

  if (params.table === 'legal_shield_items') {
    const current = (detail.legal_shield_items ?? []).find((l) => l.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'Legal Shield item not found.');
    const principal = toSafeNonNegInt(params.patch.principal_centavos, current.principal_centavos);
    const partial = toSafeNonNegInt(params.patch.partial_paid_centavos, current.partial_paid_centavos);
    const counterpartyName = String(params.patch.counterparty_name ?? current.counterparty_name);
    const address =
      params.patch.counterparty_address === undefined
        ? current.counterparty_address
        : (params.patch.counterparty_address as string | null);
    const recomp = computeLegalShieldDeliverables({
      complainantName: 'Palod Merchant',
      referenceDate: toManilaDateString(),
      items: [
        {
          id: current.id,
          workflow_mode: current.workflow_mode,
          counterparty_name: counterpartyName,
          counterparty_tin_or_id: current.counterparty_tin_or_id,
          counterparty_address: address,
          complainant_city: current.complainant_city,
          respondent_city: current.respondent_city,
          same_city_barangay: current.same_city_barangay,
          is_corporate_counterparty: current.is_corporate_counterparty,
          document_ref: current.document_ref,
          issue_date: current.issue_date,
          due_or_dishonor_date: current.due_or_dishonor_date,
          principal_centavos: principal,
          partial_paid_centavos: partial,
          stipulated_interest_bps: current.stipulated_interest_bps,
          clause_or_charge_summary: String(params.patch.clause_or_charge_summary ?? current.clause_or_charge_summary),
        },
      ],
    }).items[0];
    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query<Record<string, unknown>>(
        `UPDATE public.legal_shield_items
         SET counterparty_name = $1, counterparty_address = $2, principal_centavos = $3::bigint,
             partial_paid_centavos = $4::bigint, accrued_interest_centavos = $5::bigint,
             total_collectible_centavos = $6::bigint, recommended_action_text = $7,
             needs_review = FALSE, is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $8::uuid AND user_id = $9::uuid AND workspace_id = $10::uuid
         RETURNING *`,
        [
          recomp.counterparty_name, recomp.counterparty_address, recomp.principal_centavos,
          recomp.partial_paid_centavos, recomp.accrued_interest_centavos, recomp.total_collectible_centavos,
          recomp.recommended_action_text, params.rowId, params.userId, params.workspaceId,
        ],
      );
      return normalizeLegalShieldRow(res.rows[0]);
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('legal_shield_items')
      .update({
        counterparty_name: recomp.counterparty_name,
        counterparty_address: recomp.counterparty_address,
        principal_centavos: recomp.principal_centavos,
        partial_paid_centavos: recomp.partial_paid_centavos,
        accrued_interest_centavos: recomp.accrued_interest_centavos,
        total_collectible_centavos: recomp.total_collectible_centavos,
        recommended_action_text: recomp.recommended_action_text,
        needs_review: false,
        is_user_edited: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.rowId)
      .eq('user_id', params.userId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return normalizeLegalShieldRow(data as Record<string, unknown>);
  }

  if (params.table === 'presyo_bom_items') {
    const current = (detail.presyo_bom_items ?? []).find((p) => p.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'Presyo BOM row not found.');
    const apCost = toSafeNonNegInt(params.patch.ap_raw_cost_centavos, current.ap_raw_cost_centavos);
    const yieldPct = Math.max(1, Math.min(100, Math.trunc(Number(params.patch.yield_pct ?? current.yield_pct))));
    const packaging = toSafeNonNegInt(params.patch.packaging_centavos, current.packaging_centavos);
    const curPrice = toSafeNonNegInt(params.patch.current_selling_price_centavos, current.current_selling_price_centavos);
    const targetMargin = Math.max(5, Math.min(60, Math.trunc(Number(params.patch.target_net_margin_pct ?? current.target_net_margin_pct))));
    const epCost = computeTrueEpCostCentavos(apCost, yieldPct);
    const totalBom = epCost + packaging + current.q_factor_centavos;
    const taxRegime = ((detail.workspace.metadata as { tax_regime?: 'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE' })?.tax_regime) ?? 'NON_VAT_8';
    const walkinSrp = solveRecommendedChannelSrpCentavos({ unitBomCentavos: totalBom, targetNetMarginPct: targetMargin, profile: DEFAULT_PH_CHANNEL_PROFILES.WALK_IN, taxRegime });
    const shopeeSrp = solveRecommendedChannelSrpCentavos({ unitBomCentavos: totalBom, targetNetMarginPct: targetMargin, profile: DEFAULT_PH_CHANNEL_PROFILES.SHOPEE, taxRegime });
    const tiktokSrp = solveRecommendedChannelSrpCentavos({ unitBomCentavos: totalBom, targetNetMarginPct: targetMargin, profile: DEFAULT_PH_CHANNEL_PROFILES.TIKTOK, taxRegime });
    const grabSrp = solveRecommendedChannelSrpCentavos({ unitBomCentavos: totalBom, targetNetMarginPct: targetMargin, profile: DEFAULT_PH_CHANNEL_PROFILES.GRABFOOD, taxRegime });
    const profitCheck = computeChannelNetProfitCentavos({ sellingPriceCentavos: curPrice, unitBomCentavos: totalBom, profile: DEFAULT_PH_CHANNEL_PROFILES.SHOPEE, taxRegime, ytdMarketplaceGrossCentavos: 60_000_000 });
    const floorPrice = solveRecommendedChannelSrpCentavos({ unitBomCentavos: totalBom, targetNetMarginPct: 5, profile: DEFAULT_PH_CHANNEL_PROFILES.SHOPEE, taxRegime });
    const maxVoucher = Math.max(0, curPrice - floorPrice);
    const isBleed = profitCheck.netProfitCentavos <= 0;
    const liveCue = `SKU: ${current.sku_or_dish_name} | FLOOR PRICE: ${formatPhpAscii(floorPrice)} | TARGET SRP (${targetMargin}%): ${formatPhpAscii(shopeeSrp)} | MAX DISCOUNT: ${formatPhpAscii(maxVoucher)}`;

    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query<Record<string, unknown>>(
        `UPDATE public.presyo_bom_items
         SET ap_raw_cost_centavos = $1::bigint, yield_pct = $2::int, ep_true_cost_centavos = $3::bigint,
             packaging_centavos = $4::bigint, total_unit_bom_centavos = $5::bigint,
             current_selling_price_centavos = $6::bigint, target_net_margin_pct = $7::int,
             walkin_srp_centavos = $8::bigint, shopee_srp_centavos = $9::bigint,
             tiktok_srp_centavos = $10::bigint, grabfood_srp_centavos = $11::bigint,
             net_profit_at_current_centavos = $12::bigint, max_safe_voucher_centavos = $13::bigint,
             live_floor_price_centavos = $14::bigint, margin_bleed_alert = $15::boolean,
             live_host_cue = $16, needs_review = FALSE, is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $17::uuid AND user_id = $18::uuid AND workspace_id = $19::uuid
         RETURNING *`,
        [
          apCost, yieldPct, epCost, packaging, totalBom, curPrice, targetMargin,
          walkinSrp, shopeeSrp, tiktokSrp, grabSrp, profitCheck.netProfitCentavos,
          maxVoucher, floorPrice, isBleed, liveCue, params.rowId, params.userId, params.workspaceId,
        ],
      );
      return normalizePresyoBomRow(res.rows[0]);
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('presyo_bom_items')
      .update({
        ap_raw_cost_centavos: apCost,
        yield_pct: yieldPct,
        ep_true_cost_centavos: epCost,
        packaging_centavos: packaging,
        total_unit_bom_centavos: totalBom,
        current_selling_price_centavos: curPrice,
        target_net_margin_pct: targetMargin,
        walkin_srp_centavos: walkinSrp,
        shopee_srp_centavos: shopeeSrp,
        tiktok_srp_centavos: tiktokSrp,
        grabfood_srp_centavos: grabSrp,
        net_profit_at_current_centavos: profitCheck.netProfitCentavos,
        max_safe_voucher_centavos: maxVoucher,
        live_floor_price_centavos: floorPrice,
        margin_bleed_alert: isBleed,
        live_host_cue: liveCue,
        needs_review: false,
        is_user_edited: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.rowId)
      .eq('user_id', params.userId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return normalizePresyoBomRow(data as Record<string, unknown>);
  }

  if (params.table === 'bookkeeping_entries') {
    const current = detail.bookkeeping_entries.find((e) => e.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'Bookkeeping entry not found.');

    const p = params.patch;
    const markInformalCash = p.is_informal_cash === true;
    const hasGrossPatch = p.gross_centavos !== undefined;
    const hasSplitPatch =
      p.vatable_sales_centavos !== undefined ||
      p.vat_amount_centavos !== undefined ||
      p.vat_exempt_centavos !== undefined ||
      p.zero_rated_centavos !== undefined;

    const nextGross = toSafeNonNegInt(p.gross_centavos, current.gross_centavos);
    let nextVatable = toSafeNonNegInt(p.vatable_sales_centavos, current.vatable_sales_centavos);
    let nextVat = toSafeNonNegInt(p.vat_amount_centavos, current.vat_amount_centavos);
    let nextExempt = toSafeNonNegInt(p.vat_exempt_centavos, current.vat_exempt_centavos);
    let nextZero = toSafeNonNegInt(p.zero_rated_centavos, current.zero_rated_centavos);

    if (markInformalCash) {
      nextVatable = 0;
      nextVat = 0;
      nextExempt = nextGross;
      nextZero = 0;
    } else if (hasGrossPatch && !hasSplitPatch) {
      if (current.vat_amount_centavos > 0 || current.vatable_sales_centavos > 0) {
        const split = splitInclusiveVat(nextGross);
        nextVatable = split.vatable_sales_centavos;
        nextVat = split.vat_amount_centavos;
        nextExempt = 0;
        nextZero = 0;
      } else if (current.zero_rated_centavos > 0) {
        nextVatable = 0;
        nextVat = 0;
        nextExempt = 0;
        nextZero = nextGross;
      } else {
        nextVatable = 0;
        nextVat = 0;
        nextExempt = nextGross;
        nextZero = 0;
      }
    }

    const nextDuplicateSuspect =
      p.duplicate_suspect === undefined ? current.duplicate_suspect : Boolean(p.duplicate_suspect);
    const nextIncludeInBooks =
      p.include_in_books !== undefined
        ? Boolean(p.include_in_books)
        : p.duplicate_suspect === false && current.duplicate_suspect === true
          ? true
          : current.include_in_books;

    const { math_mismatch } = validateBookkeepingEntryMath({
      gross_centavos: nextGross,
      vatable_sales_centavos: nextVatable,
      vat_amount_centavos: nextVat,
      vat_exempt_centavos: nextExempt,
      zero_rated_centavos: nextZero,
    });

    const nextNeedsReview = markInformalCash
      ? false
      : p.needs_review !== undefined
        ? Boolean(p.needs_review)
        : math_mismatch;

    const updatePatch: UpdateBookkeepingEntryPatch = {
      merchant_or_counterparty:
        p.merchant_or_counterparty !== undefined
          ? String(p.merchant_or_counterparty)
          : current.merchant_or_counterparty,
      tin: markInformalCash ? null : p.tin === undefined ? current.tin : (p.tin as string | null),
      document_number:
        p.document_number === undefined
          ? current.document_number
          : (p.document_number as string | null),
      transaction_date:
        p.transaction_date !== undefined
          ? normalizePgDate(p.transaction_date)
          : current.transaction_date,
      document_category:
        markInformalCash && current.flow_direction === 'OUTGOING'
          ? 'EXPENSE_RECEIPT'
          : p.document_category !== undefined
            ? String(p.document_category)
            : current.document_category,
      flow_direction:
        p.flow_direction !== undefined
          ? (String(p.flow_direction) as UpdateBookkeepingEntryPatch['flow_direction'])
          : current.flow_direction,
      ra11976_doc_class: markInformalCash
        ? 'SUPPLEMENTARY_RECEIPT'
        : p.ra11976_doc_class !== undefined
          ? String(p.ra11976_doc_class)
          : current.ra11976_doc_class,
      coa_code: markInformalCash
        ? '5010'
        : p.coa_code !== undefined
          ? String(p.coa_code)
          : current.coa_code,
      payment_channel: markInformalCash
        ? 'CASH'
        : p.payment_channel !== undefined
          ? String(p.payment_channel)
          : current.payment_channel,
      gross_centavos: nextGross,
      vatable_sales_centavos: nextVatable,
      vat_amount_centavos: nextVat,
      vat_exempt_centavos: nextExempt,
      zero_rated_centavos: nextZero,
      withholding_tax_centavos: toSafeNonNegInt(
        p.withholding_tax_centavos,
        current.withholding_tax_centavos,
      ),
      provenance: markInformalCash
        ? 'INFORMAL_PALENGKE_CASH'
        : p.provenance !== undefined
          ? (String(p.provenance) as UpdateBookkeepingEntryPatch['provenance'])
          : 'USER_EDITED',
      is_informal_cash:
        p.is_informal_cash !== undefined ? Boolean(p.is_informal_cash) : current.is_informal_cash,
      math_mismatch,
      duplicate_suspect: nextDuplicateSuspect,
      needs_review: nextNeedsReview,
      include_in_books: nextIncludeInBooks,
      notes: markInformalCash
        ? 'Palengke / Informal Cash purchase tagged (Non-VAT COGS 5010).'
        : p.notes === undefined
          ? current.notes
          : (p.notes as string | null),
    };

    const nextMarketplaceFee =
      p.marketplace_fee_centavos !== undefined
        ? toSafeNonNegInt(p.marketplace_fee_centavos, current.marketplace_fee_centavos ?? 0)
        : (current.marketplace_fee_centavos ?? 0);

    const updated = await updateBookkeepingEntryRow({
      userId: params.userId,
      workspaceId: params.workspaceId,
      rowId: params.rowId,
      patch: updatePatch,
    });

    const shippingClawbacksMap = parseShippingClawbacksMap(detail.workspace.metadata);
    const nextShippingClawback = shippingClawbacksMap[params.rowId] ?? 0;

    if (p.marketplace_fee_centavos !== undefined) {
      const nextFeesMap = { ...parseMarketplaceFeesMap(detail.workspace.metadata) };
      if (nextMarketplaceFee > 0) {
        nextFeesMap[params.rowId] = nextMarketplaceFee;
      } else {
        delete nextFeesMap[params.rowId];
      }
      await updateWorkspaceMetadata(params.userId, params.workspaceId, {
        ...detail.workspace.metadata,
        marketplace_fees_by_entry_id: nextFeesMap,
      });
    }

    return toEngineBookkeepingEntry(updated, nextMarketplaceFee, nextShippingClawback);
  }

  if (params.table === 'receipt_rows') {
    const current = detail.receipt_rows.find((r) => r.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'Receipt row not found.');
    const merged = {
      merchant_name: String(params.patch.merchant_name ?? current.merchant_name),
      tin: params.patch.tin === undefined ? current.tin : (params.patch.tin as string | null),
      or_si_number: params.patch.or_si_number === undefined ? current.or_si_number : (params.patch.or_si_number as string | null),
      transaction_date: String(params.patch.transaction_date ?? current.transaction_date),
      bir_category: String(params.patch.bir_category ?? current.bir_category),
      vat_classification: String(params.patch.vat_classification ?? current.vat_classification),
      gross_centavos: Number(params.patch.gross_centavos ?? current.gross_centavos),
      vatable_sales_centavos: Number(params.patch.vatable_sales_centavos ?? current.vatable_sales_centavos),
      vat_amount_centavos: Number(params.patch.vat_amount_centavos ?? current.vat_amount_centavos),
      vat_exempt_centavos: Number(params.patch.vat_exempt_centavos ?? current.vat_exempt_centavos),
      zero_rated_centavos: Number(params.patch.zero_rated_centavos ?? current.zero_rated_centavos),
      include_in_pnl: params.patch.include_in_pnl === undefined ? current.include_in_pnl : Boolean(params.patch.include_in_pnl),
      duplicate_suspect: params.patch.duplicate_suspect === undefined ? current.duplicate_suspect : Boolean(params.patch.duplicate_suspect),
    };
    const { math_mismatch } = validateReceiptMath(merged);

    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query<ReceiptRowRecord>(
        `UPDATE public.receipt_rows
         SET merchant_name = $1, tin = $2, or_si_number = $3, transaction_date = $4::date,
             bir_category = $5, vat_classification = $6, gross_centavos = $7,
             vatable_sales_centavos = $8, vat_amount_centavos = $9, vat_exempt_centavos = $10,
             zero_rated_centavos = $11, include_in_pnl = $12, duplicate_suspect = $13,
             math_mismatch = $14, needs_review = FALSE, is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $15::uuid AND user_id = $16::uuid AND workspace_id = $17::uuid
         RETURNING *`,
        [
          merged.merchant_name, merged.tin, merged.or_si_number, merged.transaction_date,
          merged.bir_category, merged.vat_classification, merged.gross_centavos,
          merged.vatable_sales_centavos, merged.vat_amount_centavos, merged.vat_exempt_centavos,
          merged.zero_rated_centavos, merged.include_in_pnl, merged.duplicate_suspect,
          math_mismatch, params.rowId, params.userId, params.workspaceId,
        ],
      );
      return res.rows[0];
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('receipt_rows')
      .update({ ...merged, math_mismatch, needs_review: false, is_user_edited: true, updated_at: new Date().toISOString() })
      .eq('id', params.rowId)
      .eq('workspace_id', params.workspaceId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return data;
  }

  if (params.table === 'dtr_rows') {
    const current = detail.dtr_rows.find((d) => d.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'DTR row not found.');
    const timeIn = params.patch.time_in === undefined ? current.time_in : (params.patch.time_in as string | null);
    const timeOut = params.patch.time_out === undefined ? current.time_out : (params.patch.time_out as string | null);
    const breakMins = Number(params.patch.break_minutes ?? current.break_minutes);
    const dayType = String(params.patch.day_type ?? current.day_type);
    const empName = String(params.patch.employee_name_raw ?? current.employee_name_raw);
    const parsed = parseShiftMinutes(timeIn, timeOut, breakMins);

    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query<DtrRowRecord>(
        `UPDATE public.dtr_rows
         SET employee_name_raw = $1, time_in = $2::time, time_out = $3::time, break_minutes = $4,
             day_type = $5, worked_minutes = $6, night_diff_minutes = $7, overtime_minutes = $8,
             late_minutes = $9, needs_review = $10, review_reason = $11, is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $12::uuid AND user_id = $13::uuid AND workspace_id = $14::uuid
         RETURNING *`,
        [
          empName, timeIn, timeOut, breakMins, dayType,
          parsed.worked_minutes, parsed.night_diff_minutes, parsed.overtime_minutes,
          parsed.late_minutes, parsed.needs_review, parsed.review_reason,
          params.rowId, params.userId, params.workspaceId,
        ],
      );
      const updated = res.rows[0];
      return {
        ...updated,
        work_date: normalizePgDate(updated.work_date),
        time_in: normalizePgTime(updated.time_in),
        time_out: normalizePgTime(updated.time_out),
      };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('dtr_rows')
      .update({
        employee_name_raw: empName,
        time_in: timeIn,
        time_out: timeOut,
        break_minutes: breakMins,
        day_type: dayType,
        ...parsed,
        is_user_edited: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.rowId)
      .eq('workspace_id', params.workspaceId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return data;
  }

  if (params.table === 'socmed_outputs') {
    const current = detail.socmed_outputs.find((s) => s.id === params.rowId);
    if (!current) throw new TingiApiError('FORBIDDEN', 'SocMed row not found.');
    const merged = {
      platform: String(params.patch.platform ?? current.platform),
      headline_or_hook: String(params.patch.headline_or_hook ?? current.headline_or_hook),
      taglish_caption: String(params.patch.taglish_caption ?? current.taglish_caption),
      english_caption: String(params.patch.english_caption ?? current.english_caption),
      cta_text: String(params.patch.cta_text ?? current.cta_text),
    };
    if (isSandboxMode()) {
      const db = await getSandboxDb();
      const res = await db.query(
        `UPDATE public.socmed_outputs
         SET platform = $1, headline_or_hook = $2, taglish_caption = $3, english_caption = $4,
             cta_text = $5, is_user_edited = TRUE, updated_at = NOW()
         WHERE id = $6::uuid AND user_id = $7::uuid AND workspace_id = $8::uuid
         RETURNING *`,
        [
          merged.platform, merged.headline_or_hook, merged.taglish_caption,
          merged.english_caption, merged.cta_text, params.rowId, params.userId, params.workspaceId,
        ],
      );
      return res.rows[0];
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from('socmed_outputs')
      .update({ ...merged, is_user_edited: true, updated_at: new Date().toISOString() })
      .eq('id', params.rowId)
      .eq('workspace_id', params.workspaceId)
      .select('*')
      .single();
    if (error) throw new TingiApiError('BAD_REQUEST', error.message);
    return data;
  }

  // bank_transactions
  const currentTx = detail.bank_transactions.find((b) => b.id === params.rowId);
  if (!currentTx) throw new TingiApiError('FORBIDDEN', 'Bank transaction not found.');
  const matchStatus = String(params.patch.match_status ?? currentTx.match_status);
  const description = String(params.patch.description ?? currentTx.description);
  const transactionDate =
    params.patch.transaction_date !== undefined
      ? normalizePgDate(params.patch.transaction_date)
      : currentTx.transaction_date;
  const referenceNo =
    params.patch.reference_no === undefined
      ? currentTx.reference_no
      : (params.patch.reference_no as string | null);
  const debitCentavos = toSafeNonNegInt(params.patch.debit_centavos, currentTx.debit_centavos);
  const creditCentavos = toSafeNonNegInt(params.patch.credit_centavos, currentTx.credit_centavos);

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<BankTransactionRecord>(
      `UPDATE public.bank_transactions
       SET match_status = $1, description = $2, transaction_date = $3::date,
           reference_no = $4, debit_centavos = $5::bigint, credit_centavos = $6::bigint,
           is_user_edited = TRUE, updated_at = NOW()
       WHERE id = $7::uuid AND user_id = $8::uuid AND workspace_id = $9::uuid
       RETURNING *`,
      [
        matchStatus,
        description,
        transactionDate,
        referenceNo,
        debitCentavos,
        creditCentavos,
        params.rowId,
        params.userId,
        params.workspaceId,
      ],
    );
    const updated = res.rows[0];
    return {
      ...updated,
      transaction_date: normalizePgDate(updated.transaction_date),
      debit_centavos: Number(updated.debit_centavos),
      credit_centavos: Number(updated.credit_centavos),
      running_balance_centavos:
        updated.running_balance_centavos === null ? null : Number(updated.running_balance_centavos),
    };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('bank_transactions')
    .update({
      match_status: matchStatus,
      description,
      transaction_date: transactionDate,
      reference_no: referenceNo,
      debit_centavos: debitCentavos,
      credit_centavos: creditCentavos,
      is_user_edited: true,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.rowId)
    .eq('workspace_id', params.workspaceId)
    .select('*')
    .single();
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return data;
}
