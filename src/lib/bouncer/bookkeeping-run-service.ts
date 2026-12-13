import 'server-only';
import {
  type BookkeepingProfileDelta,
  type BusinessProfileRecord,
  type CarriedForwardBalances,
  type ClientProfileRecord,
  applyBookkeepingProfileRollforward,
  applyClientProfileRollforward,
  getClientProfile,
  getSandboxDb,
  requireBusinessProfile,
  updateBookkeepingRunDeliverables,
} from './data-adapter';
import { TingiApiError } from './errors';
import { type WorkspaceDetail, updateWorkspaceMetadata } from './workspace-repo';
import {
  type BookkeepingDeliverables,
  type BookkeepingEntryRecord,
  type OpeningBalancesInput,
} from '@/lib/engines/bookkeeping-types';
import type { TaxRegime } from '@/lib/engines/vat-pnl';
import { createSupabaseAdminClient, isSandboxMode } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { toManilaDateString } from '@/lib/time';

export interface ResolvedBookkeepingTarget {
  clientProfileId: string | null;
  business_name: string;
  tin: string | null;
  tax_regime: TaxRegime;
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
  last_bookkeeping_run_id: string | null;
}

export function profileToTarget(p: BusinessProfileRecord): ResolvedBookkeepingTarget {
  return {
    clientProfileId: null,
    business_name: p.business_name,
    tin: p.tin,
    tax_regime: p.tax_regime,
    ytd_gross_sales_centavos: p.ytd_gross_sales_centavos,
    ytd_expenses_centavos: p.ytd_expenses_centavos,
    ytd_net_income_centavos: p.ytd_net_income_centavos,
    cash_on_hand_centavos: p.cash_on_hand_centavos,
    bank_balance_centavos: p.bank_balance_centavos,
    ewallet_balance_centavos: p.ewallet_balance_centavos,
    ar_balance_centavos: p.ar_balance_centavos,
    ap_balance_centavos: p.ap_balance_centavos,
    last_closed_period: p.last_closed_period,
    carried_forward_balances: p.carried_forward_balances,
    last_bookkeeping_run_id: p.last_bookkeeping_run_id,
  };
}

export function clientToTarget(c: ClientProfileRecord): ResolvedBookkeepingTarget {
  return {
    clientProfileId: c.id,
    business_name: c.business_name,
    tin: c.tin,
    tax_regime: c.tax_regime,
    ytd_gross_sales_centavos: c.ytd_gross_sales_centavos,
    ytd_expenses_centavos: c.ytd_expenses_centavos,
    ytd_net_income_centavos: c.ytd_net_income_centavos,
    cash_on_hand_centavos: c.cash_on_hand_centavos,
    bank_balance_centavos: c.bank_balance_centavos,
    ewallet_balance_centavos: c.ewallet_balance_centavos,
    ar_balance_centavos: c.ar_balance_centavos,
    ap_balance_centavos: c.ap_balance_centavos,
    last_closed_period: c.last_closed_period,
    carried_forward_balances: c.carried_forward_balances,
    last_bookkeeping_run_id: c.last_bookkeeping_run_id,
  };
}

export async function resolveBookkeepingTarget(
  userId: string,
  clientProfileId?: string | null,
): Promise<ResolvedBookkeepingTarget> {
  if (clientProfileId) {
    const client = await getClientProfile(userId, clientProfileId);
    if (!client) {
      throw new TingiApiError('FORBIDDEN', 'Client TIN folder not found or access denied.');
    }
    return clientToTarget(client);
  }
  const profile = await requireBusinessProfile(userId);
  return profileToTarget(profile);
}

export function computeMergedOpeningBalances(params: {
  detailBefore: WorkspaceDetail;
  target: ResolvedBookkeepingTarget;
  reqOb?: OpeningBalancesInput;
}): OpeningBalancesInput {
  const { detailBefore, target, reqOb = {} } = params;
  const isRepeatRunInWorkspace = detailBefore.bookkeeping_runs.length > 0;
  const earliestRun = isRepeatRunInWorkspace
    ? detailBefore.bookkeeping_runs[detailBefore.bookkeeping_runs.length - 1]
    : null;
  const earliestOb = (earliestRun?.opening_balances ?? {}) as OpeningBalancesInput & {
    fixed_assets_centavos?: number;
    owner_equity_centavos?: number;
  };
  const priorAppliedSales = detailBefore.bookkeeping_runs.reduce((sum, r) => {
    if (!r.applied_to_profile) return sum;
    const d = (r.profile_delta ?? {}) as Partial<BookkeepingProfileDelta>;
    return sum + Math.max(0, Math.trunc(Number(d.period_gross_sales_centavos ?? 0)));
  }, 0);
  const priorAppliedExpenses = detailBefore.bookkeeping_runs.reduce((sum, r) => {
    if (!r.applied_to_profile) return sum;
    const d = (r.profile_delta ?? {}) as Partial<BookkeepingProfileDelta>;
    return sum + Math.max(0, Math.trunc(Number(d.period_expenses_centavos ?? 0)));
  }, 0);
  const preWorkspaceYtdSales = Math.max(0, target.ytd_gross_sales_centavos - priorAppliedSales);
  const preWorkspaceYtdExpenses = Math.max(0, target.ytd_expenses_centavos - priorAppliedExpenses);
  const cf = target.carried_forward_balances ?? {};

  if (isRepeatRunInWorkspace) {
    return {
      cash_on_hand_centavos: reqOb.cash_on_hand_centavos ?? earliestOb.cash_on_hand_centavos ?? 0,
      bank_balance_centavos: reqOb.bank_balance_centavos ?? earliestOb.bank_balance_centavos ?? 0,
      ewallet_balance_centavos: reqOb.ewallet_balance_centavos ?? earliestOb.ewallet_balance_centavos ?? 0,
      ar_balance_centavos: reqOb.ar_balance_centavos ?? earliestOb.ar_balance_centavos ?? 0,
      ap_balance_centavos: reqOb.ap_balance_centavos ?? earliestOb.ap_balance_centavos ?? 0,
      inventory_centavos: reqOb.inventory_centavos ?? earliestOb.inventory_centavos ?? 0,
      property_equipment_centavos:
        reqOb.property_equipment_centavos ??
        earliestOb.property_equipment_centavos ??
        earliestOb.fixed_assets_centavos ??
        0,
      accumulated_depreciation_centavos:
        reqOb.accumulated_depreciation_centavos ?? earliestOb.accumulated_depreciation_centavos ?? 0,
      owners_capital_centavos:
        reqOb.owners_capital_centavos ??
        earliestOb.owners_capital_centavos ??
        earliestOb.owner_equity_centavos ??
        0,
      retained_earnings_centavos:
        reqOb.retained_earnings_centavos ?? earliestOb.retained_earnings_centavos ?? 0,
      prior_ytd_gross_sales_centavos: reqOb.prior_ytd_gross_sales_centavos ?? preWorkspaceYtdSales,
      prior_ytd_expenses_centavos: reqOb.prior_ytd_expenses_centavos ?? preWorkspaceYtdExpenses,
      prior_ytd_net_income_centavos:
        reqOb.prior_ytd_net_income_centavos ??
        (reqOb.prior_ytd_gross_sales_centavos ?? preWorkspaceYtdSales) -
          (reqOb.prior_ytd_expenses_centavos ?? preWorkspaceYtdExpenses),
    };
  }

  return {
    cash_on_hand_centavos:
      reqOb.cash_on_hand_centavos ?? cf.cash_on_hand_centavos ?? target.cash_on_hand_centavos ?? 0,
    bank_balance_centavos:
      reqOb.bank_balance_centavos ?? cf.bank_balance_centavos ?? target.bank_balance_centavos ?? 0,
    ewallet_balance_centavos:
      reqOb.ewallet_balance_centavos ?? cf.ewallet_balance_centavos ?? target.ewallet_balance_centavos ?? 0,
    ar_balance_centavos:
      reqOb.ar_balance_centavos ?? cf.ar_balance_centavos ?? target.ar_balance_centavos ?? 0,
    ap_balance_centavos:
      reqOb.ap_balance_centavos ?? cf.ap_balance_centavos ?? target.ap_balance_centavos ?? 0,
    inventory_centavos: reqOb.inventory_centavos ?? cf.inventory_centavos ?? 0,
    property_equipment_centavos:
      reqOb.property_equipment_centavos ?? cf.property_equipment_centavos ?? cf.fixed_assets_centavos ?? 0,
    accumulated_depreciation_centavos:
      reqOb.accumulated_depreciation_centavos ?? cf.accumulated_depreciation_centavos ?? 0,
    owners_capital_centavos:
      reqOb.owners_capital_centavos ?? cf.owners_capital_centavos ?? cf.owner_equity_centavos ?? 0,
    retained_earnings_centavos: reqOb.retained_earnings_centavos ?? cf.retained_earnings_centavos ?? 0,
    prior_ytd_gross_sales_centavos:
      reqOb.prior_ytd_gross_sales_centavos ??
      cf.ytd_gross_sales_centavos ??
      target.ytd_gross_sales_centavos ??
      0,
    prior_ytd_expenses_centavos:
      reqOb.prior_ytd_expenses_centavos ??
      cf.ytd_expenses_centavos ??
      target.ytd_expenses_centavos ??
      0,
    prior_ytd_net_income_centavos:
      reqOb.prior_ytd_net_income_centavos ??
      cf.ytd_net_income_centavos ??
      target.ytd_net_income_centavos ??
      0,
  };
}

export async function applyRollforwardToTarget(params: {
  userId: string;
  workspaceId: string;
  runId: string;
  target: ResolvedBookkeepingTarget;
  detailBefore: WorkspaceDetail;
  deliverables: BookkeepingDeliverables;
}): Promise<void> {
  const { userId, workspaceId, runId, target, detailBefore, deliverables } = params;
  const profileDelta: BookkeepingProfileDelta = {
    period_gross_sales_centavos:
      deliverables.bir_tax_compliance.income_tax_summary.period_gross_sales_centavos,
    period_expenses_centavos: deliverables.executive_report.headline_metrics.total_expenses_centavos,
    period_net_income_centavos: deliverables.financial_statements.income_statement.net_income_centavos,
    ending_cash_on_hand_centavos: deliverables.profile_rollforward.cash_on_hand_centavos,
    ending_bank_balance_centavos: deliverables.profile_rollforward.bank_balance_centavos,
    ending_ewallet_balance_centavos: deliverables.profile_rollforward.ewallet_balance_centavos,
    ending_ar_balance_centavos: deliverables.profile_rollforward.ar_balance_centavos,
    ending_ap_balance_centavos: deliverables.profile_rollforward.ap_balance_centavos,
  };

  const cf = target.carried_forward_balances ?? {};
  const isRepeatRunInWorkspace = detailBefore.bookkeeping_runs.length > 0;
  const priorLatestInWs = isRepeatRunInWorkspace
    ? (detailBefore.bookkeeping_runs.find((r) => r.applied_to_profile) ?? detailBefore.bookkeeping_runs[0])
    : undefined;
  const priorWsRf = priorLatestInWs?.deliverables?.profile_rollforward;
  const priorWsCf = priorWsRf?.carried_forward_balances;
  const priorWsDelta = priorLatestInWs?.profile_delta as unknown as Partial<BookkeepingProfileDelta> | undefined;

  const hasPriorWsOffset =
    Boolean(priorLatestInWs && priorWsRf && priorWsDelta) &&
    (Math.trunc(Number(priorWsDelta?.ending_cash_on_hand_centavos ?? 0)) !==
      Math.trunc(Number(priorWsRf?.cash_on_hand_centavos ?? 0)) ||
      Math.trunc(Number(priorWsDelta?.ending_bank_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsRf?.bank_balance_centavos ?? 0)) ||
      Math.trunc(Number(priorWsDelta?.ending_ewallet_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsRf?.ewallet_balance_centavos ?? 0)) ||
      Math.trunc(Number(priorWsDelta?.ending_ar_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsRf?.ar_balance_centavos ?? 0)) ||
      Math.trunc(Number(priorWsDelta?.ending_ap_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsRf?.ap_balance_centavos ?? 0)));

  const hasPriorWsBsOffset =
    Boolean(priorLatestInWs && priorWsRf && priorWsCf) &&
    (Math.trunc(Number(cf.cash_on_hand_centavos ?? target.cash_on_hand_centavos ?? 0)) !==
      Math.trunc(Number(priorWsCf?.cash_on_hand_centavos ?? 0)) ||
      Math.trunc(Number(cf.bank_balance_centavos ?? target.bank_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.bank_balance_centavos ?? 0)) ||
      Math.trunc(Number(cf.ewallet_balance_centavos ?? target.ewallet_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.ewallet_balance_centavos ?? 0)) ||
      Math.trunc(Number(cf.ar_balance_centavos ?? target.ar_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.ar_balance_centavos ?? 0)) ||
      Math.trunc(Number(cf.ap_balance_centavos ?? target.ap_balance_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.ap_balance_centavos ?? 0)) ||
      Math.trunc(Number(cf.inventory_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.inventory_centavos ?? 0)) ||
      Math.trunc(Number(cf.property_equipment_centavos ?? cf.fixed_assets_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.property_equipment_centavos ?? 0)) ||
      Math.trunc(Number(cf.accumulated_depreciation_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.accumulated_depreciation_centavos ?? 0)) ||
      Math.trunc(Number(cf.owners_capital_centavos ?? cf.owner_equity_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.owners_capital_centavos ?? 0)) ||
      Math.trunc(Number(cf.retained_earnings_centavos ?? 0)) !==
        Math.trunc(Number(priorWsCf?.retained_earnings_centavos ?? 0)) ||
      target.cash_on_hand_centavos !== Math.trunc(Number(priorWsRf?.cash_on_hand_centavos ?? 0)) ||
      target.bank_balance_centavos !== Math.trunc(Number(priorWsRf?.bank_balance_centavos ?? 0)) ||
      target.ewallet_balance_centavos !== Math.trunc(Number(priorWsRf?.ewallet_balance_centavos ?? 0)));

  const profileLastPeriod = target.last_closed_period ?? '';
  const runPeriodEnd = deliverables.profile_rollforward.last_closed_period;

  const isInterleavedRepeat =
    isRepeatRunInWorkspace &&
    ((target.last_bookkeeping_run_id !== null &&
      !detailBefore.bookkeeping_runs.some((r) => r.id === target.last_bookkeeping_run_id)) ||
      hasPriorWsOffset ||
      hasPriorWsBsOffset ||
      profileLastPeriod > runPeriodEnd);

  let rollforwardDelta: BookkeepingProfileDelta = profileDelta;
  let rollforwardPeriodLabel = runPeriodEnd;
  let rollforwardCf: CarriedForwardBalances = {
    ...deliverables.profile_rollforward.carried_forward_balances,
    last_period_end: deliverables.executive_report.period_end,
  };

  if (isInterleavedRepeat) {
    const diffCash =
      deliverables.profile_rollforward.cash_on_hand_centavos -
      Math.trunc(Number(priorWsRf?.cash_on_hand_centavos ?? 0));
    const diffBank =
      deliverables.profile_rollforward.bank_balance_centavos -
      Math.trunc(Number(priorWsRf?.bank_balance_centavos ?? 0));
    const diffEwallet =
      deliverables.profile_rollforward.ewallet_balance_centavos -
      Math.trunc(Number(priorWsRf?.ewallet_balance_centavos ?? 0));
    const diffAr =
      deliverables.profile_rollforward.ar_balance_centavos -
      Math.trunc(Number(priorWsRf?.ar_balance_centavos ?? 0));
    const diffAp =
      deliverables.profile_rollforward.ap_balance_centavos -
      Math.trunc(Number(priorWsRf?.ap_balance_centavos ?? 0));

    rollforwardDelta = {
      ...profileDelta,
      ending_cash_on_hand_centavos: target.cash_on_hand_centavos + diffCash,
      ending_bank_balance_centavos: target.bank_balance_centavos + diffBank,
      ending_ewallet_balance_centavos: target.ewallet_balance_centavos + diffEwallet,
      ending_ar_balance_centavos: target.ar_balance_centavos + diffAr,
      ending_ap_balance_centavos: target.ap_balance_centavos + diffAp,
    };

    const compositePeriodLabel = profileLastPeriod > runPeriodEnd ? profileLastPeriod : runPeriodEnd;
    rollforwardPeriodLabel = compositePeriodLabel;

    const existingCf = target.carried_forward_balances ?? {};
    const newCf = deliverables.profile_rollforward.carried_forward_balances;

    rollforwardCf = {
      cash_on_hand_centavos:
        Math.trunc(Number(existingCf.cash_on_hand_centavos ?? target.cash_on_hand_centavos ?? 0)) +
        (newCf.cash_on_hand_centavos - Math.trunc(Number(priorWsCf?.cash_on_hand_centavos ?? 0))),
      bank_balance_centavos:
        Math.trunc(Number(existingCf.bank_balance_centavos ?? target.bank_balance_centavos ?? 0)) +
        (newCf.bank_balance_centavos - Math.trunc(Number(priorWsCf?.bank_balance_centavos ?? 0))),
      ewallet_balance_centavos:
        Math.trunc(Number(existingCf.ewallet_balance_centavos ?? target.ewallet_balance_centavos ?? 0)) +
        (newCf.ewallet_balance_centavos - Math.trunc(Number(priorWsCf?.ewallet_balance_centavos ?? 0))),
      ar_balance_centavos:
        Math.trunc(Number(existingCf.ar_balance_centavos ?? target.ar_balance_centavos ?? 0)) +
        (newCf.ar_balance_centavos - Math.trunc(Number(priorWsCf?.ar_balance_centavos ?? 0))),
      ap_balance_centavos:
        Math.trunc(Number(existingCf.ap_balance_centavos ?? target.ap_balance_centavos ?? 0)) +
        (newCf.ap_balance_centavos - Math.trunc(Number(priorWsCf?.ap_balance_centavos ?? 0))),
      inventory_centavos:
        Math.trunc(Number(existingCf.inventory_centavos ?? 0)) +
        (newCf.inventory_centavos - Math.trunc(Number(priorWsCf?.inventory_centavos ?? 0))),
      property_equipment_centavos:
        Math.trunc(Number(existingCf.property_equipment_centavos ?? existingCf.fixed_assets_centavos ?? 0)) +
        (newCf.property_equipment_centavos - Math.trunc(Number(priorWsCf?.property_equipment_centavos ?? 0))),
      accumulated_depreciation_centavos:
        Math.trunc(Number(existingCf.accumulated_depreciation_centavos ?? 0)) +
        (newCf.accumulated_depreciation_centavos -
          Math.trunc(Number(priorWsCf?.accumulated_depreciation_centavos ?? 0))),
      owners_capital_centavos:
        Math.trunc(Number(existingCf.owners_capital_centavos ?? existingCf.owner_equity_centavos ?? 0)) +
        (newCf.owners_capital_centavos - Math.trunc(Number(priorWsCf?.owners_capital_centavos ?? 0))),
      retained_earnings_centavos:
        Math.trunc(Number(existingCf.retained_earnings_centavos ?? 0)) +
        (newCf.retained_earnings_centavos - Math.trunc(Number(priorWsCf?.retained_earnings_centavos ?? 0))),
      ytd_gross_sales_centavos: deliverables.profile_rollforward.ytd_gross_sales_centavos,
      ytd_expenses_centavos: deliverables.profile_rollforward.ytd_expenses_centavos,
      ytd_net_income_centavos: deliverables.profile_rollforward.ytd_net_income_centavos,
      last_period_end: compositePeriodLabel,
    };
  }

  for (const priorRun of detailBefore.bookkeeping_runs) {
    if (!priorRun.applied_to_profile || priorRun.id === runId) continue;
    const priorDelta = (priorRun.profile_delta ?? {}) as Partial<BookkeepingProfileDelta>;
    const prevSales = Math.trunc(Number(priorDelta.period_gross_sales_centavos ?? 0));
    const prevExpenses = Math.trunc(Number(priorDelta.period_expenses_centavos ?? 0));
    if (prevSales > 0 || prevExpenses > 0) {
      await updateBookkeepingRunDeliverables({
        userId,
        workspaceId,
        runId: priorRun.id,
        deliverables: priorRun.deliverables,
        profileDelta: {
          period_gross_sales_centavos: 0,
          period_expenses_centavos: 0,
          period_net_income_centavos: 0,
          ending_cash_on_hand_centavos: Math.trunc(Number(priorDelta.ending_cash_on_hand_centavos ?? 0)),
          ending_bank_balance_centavos: Math.trunc(Number(priorDelta.ending_bank_balance_centavos ?? 0)),
          ending_ewallet_balance_centavos: Math.trunc(Number(priorDelta.ending_ewallet_balance_centavos ?? 0)),
          ending_ar_balance_centavos: Math.trunc(Number(priorDelta.ending_ar_balance_centavos ?? 0)),
          ending_ap_balance_centavos: Math.trunc(Number(priorDelta.ending_ap_balance_centavos ?? 0)),
        },
      });
    }
  }

  if (target.clientProfileId) {
    await applyClientProfileRollforward({
      userId,
      clientProfileId: target.clientProfileId,
      runId,
      periodLabel: rollforwardPeriodLabel,
      periodEnd: rollforwardPeriodLabel,
      profileDelta: rollforwardDelta,
      carriedForwardBalances: rollforwardCf,
    });
  } else {
    await applyBookkeepingProfileRollforward({
      userId,
      runId,
      periodLabel: rollforwardPeriodLabel,
      periodEnd: rollforwardPeriodLabel,
      profileDelta: rollforwardDelta,
      carriedForwardBalances: rollforwardCf,
    });
  }
}

export async function persistBankTransactionsBatch(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  matchedBankLines: Array<{
    transaction_date: string;
    description: string;
    reference_no: string | null;
    debit_centavos: number;
    credit_centavos: number;
    running_balance_centavos: number | null;
    match_status: 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT';
  }>;
}) {
  const { userId, workspaceId, jobId, matchedBankLines } = params;
  if (matchedBankLines.length === 0) return [];

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const out = [];
    for (const tx of matchedBankLines) {
      const res = await db.query(
        `INSERT INTO public.bank_transactions (
          user_id, workspace_id, job_id, transaction_date, description, reference_no,
          debit_centavos, credit_centavos, running_balance_centavos, match_status, matched_receipt_id
        ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::date,$5,$6,$7,$8,$9,$10,$11::uuid) RETURNING *`,
        [
          userId,
          workspaceId,
          jobId,
          tx.transaction_date,
          tx.description,
          tx.reference_no,
          tx.debit_centavos,
          tx.credit_centavos,
          tx.running_balance_centavos,
          tx.match_status,
          null,
        ],
      );
      const row = res.rows[0] as Record<string, unknown>;
      out.push({
        id: String(row.id),
        user_id: String(row.user_id),
        workspace_id: String(row.workspace_id),
        job_id: row.job_id ? String(row.job_id) : null,
        transaction_date:
          row.transaction_date instanceof Date
            ? toManilaDateString(row.transaction_date)
            : String(row.transaction_date).slice(0, 10),
        description: String(row.description),
        reference_no: row.reference_no ? String(row.reference_no) : null,
        debit_centavos: Number(row.debit_centavos),
        credit_centavos: Number(row.credit_centavos),
        running_balance_centavos:
          row.running_balance_centavos === null ? null : Number(row.running_balance_centavos),
        match_status: row.match_status as 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT',
        matched_receipt_id: null,
        is_user_edited: Boolean(row.is_user_edited),
      });
    }
    return out;
  }

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from('bank_transactions')
    .insert(
      matchedBankLines.map((tx) => ({
        user_id: userId,
        workspace_id: workspaceId,
        job_id: jobId,
        transaction_date: tx.transaction_date,
        description: tx.description,
        reference_no: tx.reference_no,
        debit_centavos: tx.debit_centavos,
        credit_centavos: tx.credit_centavos,
        running_balance_centavos: tx.running_balance_centavos,
        match_status: tx.match_status,
        matched_receipt_id: null,
      })),
    )
    .select('*');
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    user_id: String(row.user_id),
    workspace_id: String(row.workspace_id),
    job_id: row.job_id ? String(row.job_id) : null,
    transaction_date: String(row.transaction_date).slice(0, 10),
    description: String(row.description),
    reference_no: row.reference_no ? String(row.reference_no) : null,
    debit_centavos: Number(row.debit_centavos),
    credit_centavos: Number(row.credit_centavos),
    running_balance_centavos:
      row.running_balance_centavos === null ? null : Number(row.running_balance_centavos),
    match_status: row.match_status as 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT',
    matched_receipt_id: null,
    is_user_edited: Boolean(row.is_user_edited),
  }));
}

export async function finalizeBookkeepingWorkspaceState(params: {
  userId: string;
  workspaceId: string;
  target: ResolvedBookkeepingTarget;
  detailBefore: WorkspaceDetail;
  savedRunId: string;
  checkedCategories: string[];
  mergedOpeningBalances: OpeningBalancesInput;
  deliverables: BookkeepingDeliverables;
  newFeesByEntryId: Record<string, number>;
  newClawbacksByEntryId: Record<string, number>;
  extraMetadata?: Record<string, unknown>;
  applyRollforward?: boolean;
}) {
  const {
    userId,
    workspaceId,
    target,
    detailBefore,
    savedRunId,
    checkedCategories,
    mergedOpeningBalances,
    deliverables,
    newFeesByEntryId,
    newClawbacksByEntryId,
    extraMetadata = {},
    applyRollforward = true,
  } = params;

  if (applyRollforward) {
    await applyRollforwardToTarget({
      userId,
      workspaceId,
      runId: savedRunId,
      target,
      detailBefore,
      deliverables,
    });
  }

  const readIntMap = (field: string): Record<string, number> => {
    const raw = (detailBefore.workspace.metadata as Record<string, unknown>)?.[field];
    const out: Record<string, number> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [entryId, val] of Object.entries(raw as Record<string, unknown>)) {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) out[entryId] = Math.trunc(n);
      }
    }
    return out;
  };

  const mergedMarketplaceFees = { ...readIntMap('marketplace_fees_by_entry_id'), ...newFeesByEntryId };
  const mergedClawbacks = { ...readIntMap('shipping_clawbacks_by_entry_id'), ...newClawbacksByEntryId };

  const existingObByRunRaw = (detailBefore.workspace.metadata as Record<string, unknown>)
    ?.opening_balances_by_run_id;
  const existingObByRun: Record<string, OpeningBalancesInput> =
    existingObByRunRaw && typeof existingObByRunRaw === 'object' && !Array.isArray(existingObByRunRaw)
      ? { ...(existingObByRunRaw as Record<string, OpeningBalancesInput>) }
      : {};

  await updateWorkspaceMetadata(userId, workspaceId, {
    ...detailBefore.workspace.metadata,
    checked_categories: checkedCategories,
    tax_regime: target.tax_regime,
    client_profile_id: target.clientProfileId,
    bookkeeping_run_id: savedRunId,
    bookkeeping_deliverables: deliverables,
    marketplace_fees_by_entry_id: mergedMarketplaceFees,
    shipping_clawbacks_by_entry_id: mergedClawbacks,
    opening_balances_by_run_id: {
      ...existingObByRun,
      [savedRunId]: mergedOpeningBalances,
    },
    ...extraMetadata,
  });
}

export function attachMetadataFeesToEntries(
  savedEntriesRaw: Array<Parameters<typeof toEngineBookkeepingEntryLocal>[0]>,
  dupTagged: Array<{
    source_artifact_id: string | null;
    document_number: string | null;
    gross_centavos: number;
    coa_code: string;
    marketplace_fee_centavos?: number;
    shipping_clawback_centavos?: number;
  }>,
  idByEntryIndex: Map<number, string>,
  toEngine: (row: never, mktFee: number, clawback: number) => BookkeepingEntryRecord,
) {
  const marketplaceFeesByEntryId: Record<string, number> = {};
  const clawbacksByEntryId: Record<string, number> = {};
  const fallbackFeeMap = new Map<string, number>();
  const fallbackClawbackMap = new Map<string, number>();

  for (let idx = 0; idx < dupTagged.length; idx += 1) {
    const d = dupTagged[idx];
    const entryId = idByEntryIndex.get(idx) ?? (savedEntriesRaw[idx] as { id?: string } | undefined)?.id;
    const key = `${d.source_artifact_id ?? ''}|${d.document_number ?? ''}|${d.gross_centavos}|${d.coa_code}`;
    if (d.marketplace_fee_centavos && d.marketplace_fee_centavos > 0) {
      if (entryId) marketplaceFeesByEntryId[entryId] = d.marketplace_fee_centavos;
      fallbackFeeMap.set(key, d.marketplace_fee_centavos);
    }
    if (d.shipping_clawback_centavos && d.shipping_clawback_centavos > 0) {
      if (entryId) clawbacksByEntryId[entryId] = d.shipping_clawback_centavos;
      fallbackClawbackMap.set(key, d.shipping_clawback_centavos);
    }
  }

  const savedEntriesEngine = savedEntriesRaw.map((row) => {
    const rId = String((row as { id: string }).id);
    const base = toEngine(row as never, 0, 0);
    const key = `${base.source_artifact_id ?? ''}|${base.document_number ?? ''}|${base.gross_centavos}|${base.coa_code}`;
    const mktFee = marketplaceFeesByEntryId[rId] ?? fallbackFeeMap.get(key) ?? 0;
    const clawback = clawbacksByEntryId[rId] ?? fallbackClawbackMap.get(key) ?? 0;
    return {
      ...base,
      ...(mktFee > 0 ? { marketplace_fee_centavos: mktFee } : {}),
      ...(clawback > 0 ? { shipping_clawback_centavos: clawback } : {}),
    };
  });

  return { marketplaceFeesByEntryId, clawbacksByEntryId, savedEntriesEngine };
}

function toEngineBookkeepingEntryLocal(row: { id: string }) {
  return row;
}
