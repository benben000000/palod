import 'server-only';
import { isSandboxMode } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { BirShieldComputedItem, BirShieldItemKind } from '@/lib/engines/bir-shield';
import type { LegalRiskSeverity, LegalShieldComputedItem, LegalWorkflowMode } from '@/lib/engines/legal-shield';
import type { ComputedPayrollProItem, PayrollPayType } from '@/lib/engines/ph-payroll';
import type { PresyoComputedBomItem } from '@/lib/engines/presyo-costing';
import { toManilaDateString } from '@/lib/time';
import { getSandboxDb, type PayrollRunItemRecord, type PayrollRunRecord } from './data-adapter';
import { TingiApiError } from './errors';

export interface EmployeeRosterProfileRecord {
  id: string;
  user_id: string;
  employee_name: string;
  tin: string | null;
  sss_no: string | null;
  philhealth_no: string | null;
  pagibig_no: string | null;
  pay_type: PayrollPayType;
  base_rate_centavos: number;
  is_minimum_wage_earner: boolean;
  rice_subsidy_centavos: number;
  uniform_annual_centavos: number;
  laundry_centavos: number;
  medical_cash_centavos: number;
  other_deminimis_centavos: number;
  loan_deduction_centavos: number;
  payout_account: string | null;
  hire_date: string | null;
  is_active: boolean;
}

export interface BirShieldItemDbRecord extends BirShieldComputedItem {
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  is_user_edited: boolean;
}

export interface LegalShieldItemDbRecord extends LegalShieldComputedItem {
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  is_user_edited: boolean;
}

export interface PresyoBomItemDbRecord extends PresyoComputedBomItem {
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  is_user_edited: boolean;
}

function normDate(val: unknown): string {
  if (!val) return toManilaDateString();
  if (val instanceof Date) return toManilaDateString(val);
  const s = String(val);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : toManilaDateString(s);
}

function normOptDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  return normDate(val);
}

export function normalizeBirShieldRow(r: Record<string, unknown>): BirShieldItemDbRecord {
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    workspace_id: String(r.workspace_id),
    job_id: r.job_id ? String(r.job_id) : null,
    item_kind: String(r.item_kind) as BirShieldItemKind,
    counterparty_or_agency: String(r.counterparty_or_agency),
    tin: r.tin ? String(r.tin) : null,
    branch_code: String(r.branch_code ?? '0000'),
    atc_code: r.atc_code ? String(r.atc_code) : null,
    form_code: r.form_code ? String(r.form_code) : null,
    period_start: normDate(r.period_start),
    period_end: normDate(r.period_end),
    income_payment_centavos: Number(r.income_payment_centavos ?? 0),
    tax_withheld_centavos: Number(r.tax_withheld_centavos ?? 0),
    expected_withheld_centavos: Number(r.expected_withheld_centavos ?? 0),
    basic_tax_due_centavos: Number(r.basic_tax_due_centavos ?? 0),
    surcharge_centavos: Number(r.surcharge_centavos ?? 0),
    interest_centavos: Number(r.interest_centavos ?? 0),
    compromise_centavos: Number(r.compromise_centavos ?? 0),
    total_exposure_centavos: Number(r.total_exposure_centavos ?? 0),
    status_code: String(r.status_code ?? 'VALIDATED'),
    eafs_filename: r.eafs_filename ? String(r.eafs_filename) : null,
    requires_cpa_handoff: Boolean(r.requires_cpa_handoff),
    needs_review: Boolean(r.needs_review),
    math_mismatch: Boolean(r.math_mismatch),
    duplicate_suspect: Boolean(r.duplicate_suspect),
    include_in_run: Boolean(r.include_in_run ?? true),
    is_user_edited: Boolean(r.is_user_edited),
    notes: r.notes ? String(r.notes) : null,
  };
}

export function normalizeLegalShieldRow(r: Record<string, unknown>): LegalShieldItemDbRecord {
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    workspace_id: String(r.workspace_id),
    job_id: r.job_id ? String(r.job_id) : null,
    workflow_mode: String(r.workflow_mode) as LegalWorkflowMode,
    counterparty_name: String(r.counterparty_name),
    counterparty_tin_or_id: r.counterparty_tin_or_id ? String(r.counterparty_tin_or_id) : null,
    counterparty_address: r.counterparty_address ? String(r.counterparty_address) : null,
    complainant_city: r.complainant_city ? String(r.complainant_city) : null,
    respondent_city: r.respondent_city ? String(r.respondent_city) : null,
    same_city_barangay: Boolean(r.same_city_barangay),
    is_corporate_counterparty: Boolean(r.is_corporate_counterparty),
    document_ref: r.document_ref ? String(r.document_ref) : null,
    issue_date: normOptDate(r.issue_date),
    due_or_dishonor_date: normOptDate(r.due_or_dishonor_date),
    principal_centavos: Number(r.principal_centavos ?? 0),
    partial_paid_centavos: Number(r.partial_paid_centavos ?? 0),
    stipulated_interest_bps: Number(r.stipulated_interest_bps ?? 600),
    accrued_interest_centavos: Number(r.accrued_interest_centavos ?? 0),
    total_collectible_centavos: Number(r.total_collectible_centavos ?? 0),
    bp22_five_day_deadline: normOptDate(r.bp22_five_day_deadline),
    small_claims_eligible: Boolean(r.small_claims_eligible),
    barangay_kp_required: Boolean(r.barangay_kp_required),
    nte_five_day_deadline: normOptDate(r.nte_five_day_deadline),
    probationary_end_date: normOptDate(r.probationary_end_date),
    risk_severity: String(r.risk_severity ?? 'MEDIUM') as LegalRiskSeverity,
    clause_or_charge_summary: String(r.clause_or_charge_summary ?? ''),
    recommended_action_text: String(r.recommended_action_text ?? ''),
    needs_review: Boolean(r.needs_review),
    include_in_pack: Boolean(r.include_in_pack ?? true),
    is_user_edited: Boolean(r.is_user_edited),
  };
}

export function normalizePresyoBomRow(r: Record<string, unknown>): PresyoBomItemDbRecord {
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    workspace_id: String(r.workspace_id),
    job_id: r.job_id ? String(r.job_id) : null,
    sku_or_dish_name: String(r.sku_or_dish_name),
    ingredient_summary: String(r.ingredient_summary),
    ap_raw_cost_centavos: Number(r.ap_raw_cost_centavos ?? 0),
    yield_pct: Number(r.yield_pct ?? 100),
    ep_true_cost_centavos: Number(r.ep_true_cost_centavos ?? 0),
    packaging_centavos: Number(r.packaging_centavos ?? 0),
    q_factor_centavos: Number(r.q_factor_centavos ?? 0),
    total_unit_bom_centavos: Number(r.total_unit_bom_centavos ?? 0),
    current_selling_price_centavos: Number(r.current_selling_price_centavos ?? 0),
    target_net_margin_pct: Number(r.target_net_margin_pct ?? 25),
    walkin_srp_centavos: Number(r.walkin_srp_centavos ?? 0),
    shopee_srp_centavos: Number(r.shopee_srp_centavos ?? 0),
    tiktok_srp_centavos: Number(r.tiktok_srp_centavos ?? 0),
    grabfood_srp_centavos: Number(r.grabfood_srp_centavos ?? 0),
    net_profit_at_current_centavos: Number(r.net_profit_at_current_centavos ?? 0),
    max_safe_voucher_centavos: Number(r.max_safe_voucher_centavos ?? 0),
    live_floor_price_centavos: Number(r.live_floor_price_centavos ?? 0),
    margin_bleed_alert: Boolean(r.margin_bleed_alert),
    price_spike_alert: Boolean(r.price_spike_alert),
    promo_bundle_copy: String(r.promo_bundle_copy ?? ''),
    live_host_cue: String(r.live_host_cue ?? ''),
    needs_review: Boolean(r.needs_review),
    include_in_menu: Boolean(r.include_in_menu ?? true),
    is_user_edited: Boolean(r.is_user_edited),
  };
}

export async function saveBirShieldItems(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  items: readonly BirShieldComputedItem[];
}): Promise<BirShieldItemDbRecord[]> {
  if (params.items.length === 0) return [];
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(`DELETE FROM public.bir_shield_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid`, [
      params.workspaceId,
      params.userId,
    ]);
    const inserted: BirShieldItemDbRecord[] = [];
    for (const it of params.items) {
      const res = await db.query<Record<string, unknown>>(
        `INSERT INTO public.bir_shield_items (
          user_id, workspace_id, job_id, item_kind, counterparty_or_agency, tin, branch_code,
          atc_code, form_code, period_start, period_end, income_payment_centavos, tax_withheld_centavos,
          expected_withheld_centavos, basic_tax_due_centavos, surcharge_centavos, interest_centavos,
          compromise_centavos, total_exposure_centavos, status_code, eafs_filename,
          requires_cpa_handoff, needs_review, math_mismatch, duplicate_suspect, include_in_run, notes
        ) VALUES (
          $1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::date,$11::date,$12::bigint,$13::bigint,
          $14::bigint,$15::bigint,$16::bigint,$17::bigint,$18::bigint,$19::bigint,$20,$21,
          $22::boolean,$23::boolean,$24::boolean,$25::boolean,$26::boolean,$27
        ) RETURNING *`,
        [
          params.userId, params.workspaceId, params.jobId, it.item_kind, it.counterparty_or_agency,
          it.tin, it.branch_code, it.atc_code, it.form_code, it.period_start, it.period_end,
          it.income_payment_centavos, it.tax_withheld_centavos, it.expected_withheld_centavos,
          it.basic_tax_due_centavos, it.surcharge_centavos, it.interest_centavos, it.compromise_centavos,
          it.total_exposure_centavos, it.status_code, it.eafs_filename, it.requires_cpa_handoff,
          it.needs_review, it.math_mismatch, it.duplicate_suspect, it.include_in_run, it.notes,
        ],
      );
      inserted.push(normalizeBirShieldRow(res.rows[0]));
    }
    return inserted;
  }

  const supabase = await createSupabaseServerClient();
  await supabase.from('bir_shield_items').delete().eq('workspace_id', params.workspaceId).eq('user_id', params.userId);
  const { data, error } = await supabase
    .from('bir_shield_items')
    .insert(
      params.items.map((it) => ({
        user_id: params.userId,
        workspace_id: params.workspaceId,
        job_id: params.jobId,
        item_kind: it.item_kind,
        counterparty_or_agency: it.counterparty_or_agency,
        tin: it.tin,
        branch_code: it.branch_code,
        atc_code: it.atc_code,
        form_code: it.form_code,
        period_start: it.period_start,
        period_end: it.period_end,
        income_payment_centavos: it.income_payment_centavos,
        tax_withheld_centavos: it.tax_withheld_centavos,
        expected_withheld_centavos: it.expected_withheld_centavos,
        basic_tax_due_centavos: it.basic_tax_due_centavos,
        surcharge_centavos: it.surcharge_centavos,
        interest_centavos: it.interest_centavos,
        compromise_centavos: it.compromise_centavos,
        total_exposure_centavos: it.total_exposure_centavos,
        status_code: it.status_code,
        eafs_filename: it.eafs_filename,
        requires_cpa_handoff: it.requires_cpa_handoff,
        needs_review: it.needs_review,
        math_mismatch: it.math_mismatch,
        duplicate_suspect: it.duplicate_suspect,
        include_in_run: it.include_in_run,
        notes: it.notes,
      })),
    )
    .select('*');
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeBirShieldRow);
}

export async function listEmployeeRoster(userId: string): Promise<EmployeeRosterProfileRecord[]> {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM public.employee_roster_profiles WHERE user_id = $1::uuid AND is_active = TRUE ORDER BY created_at ASC`,
      [userId],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      employee_name: String(r.employee_name),
      tin: r.tin ? String(r.tin) : null,
      sss_no: r.sss_no ? String(r.sss_no) : null,
      philhealth_no: r.philhealth_no ? String(r.philhealth_no) : null,
      pagibig_no: r.pagibig_no ? String(r.pagibig_no) : null,
      pay_type: String(r.pay_type) as PayrollPayType,
      base_rate_centavos: Number(r.base_rate_centavos),
      is_minimum_wage_earner: Boolean(r.is_minimum_wage_earner),
      rice_subsidy_centavos: Number(r.rice_subsidy_centavos),
      uniform_annual_centavos: Number(r.uniform_annual_centavos),
      laundry_centavos: Number(r.laundry_centavos),
      medical_cash_centavos: Number(r.medical_cash_centavos),
      other_deminimis_centavos: Number(r.other_deminimis_centavos),
      loan_deduction_centavos: Number(r.loan_deduction_centavos),
      payout_account: r.payout_account ? String(r.payout_account) : null,
      hire_date: normOptDate(r.hire_date),
      is_active: Boolean(r.is_active),
    }));
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from('employee_roster_profiles')
    .select('*')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('created_at', { ascending: true });
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    employee_name: String(r.employee_name),
    tin: r.tin ? String(r.tin) : null,
    sss_no: r.sss_no ? String(r.sss_no) : null,
    philhealth_no: r.philhealth_no ? String(r.philhealth_no) : null,
    pagibig_no: r.pagibig_no ? String(r.pagibig_no) : null,
    pay_type: String(r.pay_type) as PayrollPayType,
    base_rate_centavos: Number(r.base_rate_centavos),
    is_minimum_wage_earner: Boolean(r.is_minimum_wage_earner),
    rice_subsidy_centavos: Number(r.rice_subsidy_centavos),
    uniform_annual_centavos: Number(r.uniform_annual_centavos),
    laundry_centavos: Number(r.laundry_centavos),
    medical_cash_centavos: Number(r.medical_cash_centavos),
    other_deminimis_centavos: Number(r.other_deminimis_centavos),
    loan_deduction_centavos: Number(r.loan_deduction_centavos),
    payout_account: r.payout_account ? String(r.payout_account) : null,
    hire_date: normOptDate(r.hire_date),
    is_active: Boolean(r.is_active),
  }));
}

export async function upsertEmployeeRosterBatch(
  userId: string,
  staff: Array<{
    employee_name: string;
    tin?: string | null;
    sss_no?: string | null;
    philhealth_no?: string | null;
    pagibig_no?: string | null;
    pay_type: PayrollPayType;
    base_rate_centavos: number;
    is_minimum_wage_earner: boolean;
    rice_subsidy_centavos?: number;
    uniform_annual_centavos?: number;
    laundry_centavos?: number;
    medical_cash_centavos?: number;
    other_deminimis_centavos?: number;
    loan_deduction_centavos?: number;
    payout_account?: string | null;
  }>,
): Promise<void> {
  if (staff.length === 0) return;
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(`DELETE FROM public.employee_roster_profiles WHERE user_id = $1::uuid`, [userId]);
    for (const s of staff) {
      await db.query(
        `INSERT INTO public.employee_roster_profiles (
          user_id, employee_name, tin, sss_no, philhealth_no, pagibig_no, pay_type,
          base_rate_centavos, is_minimum_wage_earner, rice_subsidy_centavos,
          uniform_annual_centavos, laundry_centavos, medical_cash_centavos,
          other_deminimis_centavos, loan_deduction_centavos, payout_account
        ) VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8::bigint,$9::boolean,$10::bigint,$11::bigint,$12::bigint,$13::bigint,$14::bigint,$15::bigint,$16)`,
        [
          userId, s.employee_name, s.tin ?? null, s.sss_no ?? null, s.philhealth_no ?? null, s.pagibig_no ?? null,
          s.pay_type, Math.trunc(s.base_rate_centavos), s.is_minimum_wage_earner,
          Math.trunc(s.rice_subsidy_centavos ?? 0), Math.trunc(s.uniform_annual_centavos ?? 0),
          Math.trunc(s.laundry_centavos ?? 0), Math.trunc(s.medical_cash_centavos ?? 0),
          Math.trunc(s.other_deminimis_centavos ?? 0), Math.trunc(s.loan_deduction_centavos ?? 0),
          s.payout_account ?? null,
        ],
      );
    }
    return;
  }

  const supabase = await createSupabaseServerClient();
  await supabase.from('employee_roster_profiles').delete().eq('user_id', userId);
  await supabase.from('employee_roster_profiles').insert(
    staff.map((s) => ({
      user_id: userId,
      employee_name: s.employee_name,
      tin: s.tin ?? null,
      sss_no: s.sss_no ?? null,
      philhealth_no: s.philhealth_no ?? null,
      pagibig_no: s.pagibig_no ?? null,
      pay_type: s.pay_type,
      base_rate_centavos: Math.trunc(s.base_rate_centavos),
      is_minimum_wage_earner: s.is_minimum_wage_earner,
      rice_subsidy_centavos: Math.trunc(s.rice_subsidy_centavos ?? 0),
      uniform_annual_centavos: Math.trunc(s.uniform_annual_centavos ?? 0),
      laundry_centavos: Math.trunc(s.laundry_centavos ?? 0),
      medical_cash_centavos: Math.trunc(s.medical_cash_centavos ?? 0),
      other_deminimis_centavos: Math.trunc(s.other_deminimis_centavos ?? 0),
      loan_deduction_centavos: Math.trunc(s.loan_deduction_centavos ?? 0),
      payout_account: s.payout_account ?? null,
    })),
  );
}

export async function savePayrollProRun(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  periodStart: string;
  periodEnd: string;
  cutoffLabel: string;
  items: readonly ComputedPayrollProItem[];
}): Promise<{ run: PayrollRunRecord; items: PayrollRunItemRecord[] }> {
  const totalGross = params.items.reduce((s, i) => s + i.gross_pay_centavos, 0);
  const totalDed = params.items.reduce(
    (s, i) =>
      s +
      i.sss_ee_centavos +
      i.philhealth_ee_centavos +
      i.pagibig_ee_centavos +
      i.withholding_tax_centavos +
      i.cash_advance_centavos +
      i.loan_deduction_centavos,
    0,
  );
  const totalNet = params.items.reduce(
    (s, i) => s + i.net_pay_centavos + i.thirteenth_month_centavos + i.sil_payout_centavos,
    0,
  );

  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const runRes = await db.query<PayrollRunRecord>(
      `INSERT INTO public.payroll_runs (
        user_id, workspace_id, job_id, period_start, period_end, cutoff_label,
        total_gross_centavos, total_deductions_centavos, total_net_centavos, payslips_generated_at
      ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::date,$5::date,$6,$7::bigint,$8::bigint,$9::bigint,NOW())
      RETURNING *`,
      [
        params.userId,
        params.workspaceId,
        params.jobId,
        params.periodStart,
        params.periodEnd,
        params.cutoffLabel,
        totalGross,
        totalDed,
        totalNet,
      ],
    );
    const run = runRes.rows[0];
    const outItems: PayrollRunItemRecord[] = [];
    for (const emp of params.items) {
      const itRes = await db.query<PayrollRunItemRecord>(
        `INSERT INTO public.payroll_run_items (
          user_id, payroll_run_id, employee_name, payout_account, daily_rate_centavos, is_minimum_wage_earner,
          regular_pay_centavos, overtime_pay_centavos, night_diff_centavos, holiday_pay_centavos,
          late_deduction_centavos, gross_pay_centavos, sss_ee_centavos, sss_er_centavos,
          philhealth_ee_centavos, philhealth_er_centavos, pagibig_ee_centavos, pagibig_er_centavos,
          withholding_tax_centavos, cash_advance_centavos, pay_type, tin, commission_centavos,
          deminimis_exempt_centavos, sss_mpf_ee_centavos, sss_mpf_er_centavos, sss_ec_er_centavos,
          loan_deduction_centavos, thirteenth_month_centavos, sil_payout_centavos,
          final_backpay_net_centavos, is_separating, unused_sil_days, ytd_basic_earned_centavos,
          net_pay_centavos, taglish_summary
        ) VALUES (
          $1::uuid,$2::uuid,$3,$4,$5::bigint,$6::boolean,
          $7::bigint,$8::bigint,$9::bigint,$10::bigint,
          $11::bigint,$12::bigint,$13::bigint,$14::bigint,
          $15::bigint,$16::bigint,$17::bigint,$18::bigint,
          $19::bigint,$20::bigint,$21,$22,$23::bigint,
          $24::bigint,$25::bigint,$26::bigint,$27::bigint,
          $28::bigint,$29::bigint,$30::bigint,
          $31::bigint,$32::boolean,$33::numeric,$34::bigint,
          $35::bigint,$36
        ) RETURNING *`,
        [
          params.userId, run.id, emp.employee_name, emp.payout_account, emp.daily_rate_centavos, emp.is_minimum_wage_earner,
          emp.regular_pay_centavos, emp.overtime_pay_centavos, emp.night_diff_centavos, emp.holiday_pay_centavos,
          emp.late_deduction_centavos, emp.gross_pay_centavos, emp.sss_ee_centavos, emp.sss_er_centavos,
          emp.philhealth_ee_centavos, emp.philhealth_er_centavos, emp.pagibig_ee_centavos, emp.pagibig_er_centavos,
          emp.withholding_tax_centavos, emp.cash_advance_centavos, emp.pay_type, emp.tin, emp.commission_centavos,
          emp.deminimis_exempt_centavos, emp.sss_mpf_ee_centavos, emp.sss_mpf_er_centavos, emp.sss_ec_er_centavos,
          emp.loan_deduction_centavos, emp.thirteenth_month_centavos, emp.sil_payout_centavos,
          emp.final_backpay_net_centavos, emp.is_separating, emp.unused_sil_days, emp.ytd_basic_earned_centavos,
          emp.net_pay_centavos, emp.taglish_summary,
        ],
      );
      outItems.push(itRes.rows[0]);
    }
    return { run, items: outItems };
  }

  const supabase = await createSupabaseServerClient();
  const { data: runRow, error: runErr } = await supabase
    .from('payroll_runs')
    .insert({
      user_id: params.userId,
      workspace_id: params.workspaceId,
      job_id: params.jobId,
      period_start: params.periodStart,
      period_end: params.periodEnd,
      cutoff_label: params.cutoffLabel,
      total_gross_centavos: totalGross,
      total_deductions_centavos: totalDed,
      total_net_centavos: totalNet,
      payslips_generated_at: new Date().toISOString(),
    })
    .select('*')
    .single();
  if (runErr || !runRow) throw new TingiApiError('BAD_REQUEST', runErr?.message ?? 'Payroll run save failed.');
  const run = runRow as PayrollRunRecord;

  const { data: itemRows, error: itemErr } = await supabase
    .from('payroll_run_items')
    .insert(
      params.items.map((emp) => ({
        user_id: params.userId,
        payroll_run_id: run.id,
        employee_name: emp.employee_name,
        payout_account: emp.payout_account,
        daily_rate_centavos: emp.daily_rate_centavos,
        is_minimum_wage_earner: emp.is_minimum_wage_earner,
        regular_pay_centavos: emp.regular_pay_centavos,
        overtime_pay_centavos: emp.overtime_pay_centavos,
        night_diff_centavos: emp.night_diff_centavos,
        holiday_pay_centavos: emp.holiday_pay_centavos,
        late_deduction_centavos: emp.late_deduction_centavos,
        gross_pay_centavos: emp.gross_pay_centavos,
        sss_ee_centavos: emp.sss_ee_centavos,
        sss_er_centavos: emp.sss_er_centavos,
        philhealth_ee_centavos: emp.philhealth_ee_centavos,
        philhealth_er_centavos: emp.philhealth_er_centavos,
        pagibig_ee_centavos: emp.pagibig_ee_centavos,
        pagibig_er_centavos: emp.pagibig_er_centavos,
        withholding_tax_centavos: emp.withholding_tax_centavos,
        cash_advance_centavos: emp.cash_advance_centavos,
        pay_type: emp.pay_type,
        tin: emp.tin,
        commission_centavos: emp.commission_centavos,
        deminimis_exempt_centavos: emp.deminimis_exempt_centavos,
        sss_mpf_ee_centavos: emp.sss_mpf_ee_centavos,
        sss_mpf_er_centavos: emp.sss_mpf_er_centavos,
        sss_ec_er_centavos: emp.sss_ec_er_centavos,
        loan_deduction_centavos: emp.loan_deduction_centavos,
        thirteenth_month_centavos: emp.thirteenth_month_centavos,
        sil_payout_centavos: emp.sil_payout_centavos,
        final_backpay_net_centavos: emp.final_backpay_net_centavos,
        is_separating: emp.is_separating,
        unused_sil_days: emp.unused_sil_days,
        ytd_basic_earned_centavos: emp.ytd_basic_earned_centavos,
        net_pay_centavos: emp.net_pay_centavos,
        taglish_summary: emp.taglish_summary,
      })),
    )
    .select('*');
  if (itemErr) throw new TingiApiError('BAD_REQUEST', itemErr.message);
  return { run, items: (itemRows ?? []) as PayrollRunItemRecord[] };
}

export async function saveLegalShieldItems(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  items: readonly LegalShieldComputedItem[];
}): Promise<LegalShieldItemDbRecord[]> {
  if (params.items.length === 0) return [];
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(`DELETE FROM public.legal_shield_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid`, [
      params.workspaceId,
      params.userId,
    ]);
    const inserted: LegalShieldItemDbRecord[] = [];
    for (const it of params.items) {
      const res = await db.query<Record<string, unknown>>(
        `INSERT INTO public.legal_shield_items (
          user_id, workspace_id, job_id, workflow_mode, counterparty_name, counterparty_tin_or_id,
          counterparty_address, complainant_city, respondent_city, same_city_barangay,
          is_corporate_counterparty, document_ref, issue_date, due_or_dishonor_date,
          principal_centavos, partial_paid_centavos, stipulated_interest_bps, accrued_interest_centavos,
          total_collectible_centavos, bp22_five_day_deadline, small_claims_eligible, barangay_kp_required,
          nte_five_day_deadline, probationary_end_date, risk_severity, clause_or_charge_summary,
          recommended_action_text, needs_review, include_in_pack
        ) VALUES (
          $1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::boolean,$11::boolean,$12,
          $13::date,$14::date,$15::bigint,$16::bigint,$17::int,$18::bigint,$19::bigint,
          $20::date,$21::boolean,$22::boolean,$23::date,$24::date,$25,$26,$27,$28::boolean,$29::boolean
        ) RETURNING *`,
        [
          params.userId, params.workspaceId, params.jobId, it.workflow_mode, it.counterparty_name,
          it.counterparty_tin_or_id, it.counterparty_address, it.complainant_city, it.respondent_city,
          it.same_city_barangay, it.is_corporate_counterparty, it.document_ref, it.issue_date,
          it.due_or_dishonor_date, it.principal_centavos, it.partial_paid_centavos,
          it.stipulated_interest_bps, it.accrued_interest_centavos, it.total_collectible_centavos,
          it.bp22_five_day_deadline, it.small_claims_eligible, it.barangay_kp_required,
          it.nte_five_day_deadline, it.probationary_end_date, it.risk_severity,
          it.clause_or_charge_summary, it.recommended_action_text, it.needs_review, it.include_in_pack,
        ],
      );
      inserted.push(normalizeLegalShieldRow(res.rows[0]));
    }
    return inserted;
  }

  const supabase = await createSupabaseServerClient();
  await supabase.from('legal_shield_items').delete().eq('workspace_id', params.workspaceId).eq('user_id', params.userId);
  const { data, error } = await supabase
    .from('legal_shield_items')
    .insert(
      params.items.map((it) => ({
        user_id: params.userId,
        workspace_id: params.workspaceId,
        job_id: params.jobId,
        workflow_mode: it.workflow_mode,
        counterparty_name: it.counterparty_name,
        counterparty_tin_or_id: it.counterparty_tin_or_id,
        counterparty_address: it.counterparty_address,
        complainant_city: it.complainant_city,
        respondent_city: it.respondent_city,
        same_city_barangay: it.same_city_barangay,
        is_corporate_counterparty: it.is_corporate_counterparty,
        document_ref: it.document_ref,
        issue_date: it.issue_date,
        due_or_dishonor_date: it.due_or_dishonor_date,
        principal_centavos: it.principal_centavos,
        partial_paid_centavos: it.partial_paid_centavos,
        stipulated_interest_bps: it.stipulated_interest_bps,
        accrued_interest_centavos: it.accrued_interest_centavos,
        total_collectible_centavos: it.total_collectible_centavos,
        bp22_five_day_deadline: it.bp22_five_day_deadline,
        small_claims_eligible: it.small_claims_eligible,
        barangay_kp_required: it.barangay_kp_required,
        nte_five_day_deadline: it.nte_five_day_deadline,
        probationary_end_date: it.probationary_end_date,
        risk_severity: it.risk_severity,
        clause_or_charge_summary: it.clause_or_charge_summary,
        recommended_action_text: it.recommended_action_text,
        needs_review: it.needs_review,
        include_in_pack: it.include_in_pack,
      })),
    )
    .select('*');
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeLegalShieldRow);
}

export async function savePresyoBomItems(params: {
  userId: string;
  workspaceId: string;
  jobId: string | null;
  items: readonly PresyoComputedBomItem[];
}): Promise<PresyoBomItemDbRecord[]> {
  if (params.items.length === 0) return [];
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    await db.query(`DELETE FROM public.presyo_bom_items WHERE workspace_id = $1::uuid AND user_id = $2::uuid`, [
      params.workspaceId,
      params.userId,
    ]);
    const inserted: PresyoBomItemDbRecord[] = [];
    for (const it of params.items) {
      const res = await db.query<Record<string, unknown>>(
        `INSERT INTO public.presyo_bom_items (
          user_id, workspace_id, job_id, sku_or_dish_name, ingredient_summary,
          ap_raw_cost_centavos, yield_pct, ep_true_cost_centavos, packaging_centavos,
          q_factor_centavos, total_unit_bom_centavos, current_selling_price_centavos,
          target_net_margin_pct, walkin_srp_centavos, shopee_srp_centavos, tiktok_srp_centavos,
          grabfood_srp_centavos, net_profit_at_current_centavos, max_safe_voucher_centavos,
          live_floor_price_centavos, margin_bleed_alert, price_spike_alert,
          promo_bundle_copy, live_host_cue, needs_review, include_in_menu
        ) VALUES (
          $1::uuid,$2::uuid,$3::uuid,$4,$5,$6::bigint,$7::int,$8::bigint,$9::bigint,
          $10::bigint,$11::bigint,$12::bigint,$13::int,$14::bigint,$15::bigint,$16::bigint,
          $17::bigint,$18::bigint,$19::bigint,$20::bigint,$21::boolean,$22::boolean,
          $23,$24,$25::boolean,$26::boolean
        ) RETURNING *`,
        [
          params.userId, params.workspaceId, params.jobId, it.sku_or_dish_name, it.ingredient_summary,
          it.ap_raw_cost_centavos, it.yield_pct, it.ep_true_cost_centavos, it.packaging_centavos,
          it.q_factor_centavos, it.total_unit_bom_centavos, it.current_selling_price_centavos,
          it.target_net_margin_pct, it.walkin_srp_centavos, it.shopee_srp_centavos, it.tiktok_srp_centavos,
          it.grabfood_srp_centavos, it.net_profit_at_current_centavos, it.max_safe_voucher_centavos,
          it.live_floor_price_centavos, it.margin_bleed_alert, it.price_spike_alert,
          it.promo_bundle_copy, it.live_host_cue, it.needs_review, it.include_in_menu,
        ],
      );
      inserted.push(normalizePresyoBomRow(res.rows[0]));
    }
    return inserted;
  }

  const supabase = await createSupabaseServerClient();
  await supabase.from('presyo_bom_items').delete().eq('workspace_id', params.workspaceId).eq('user_id', params.userId);
  const { data, error } = await supabase
    .from('presyo_bom_items')
    .insert(
      params.items.map((it) => ({
        user_id: params.userId,
        workspace_id: params.workspaceId,
        job_id: params.jobId,
        sku_or_dish_name: it.sku_or_dish_name,
        ingredient_summary: it.ingredient_summary,
        ap_raw_cost_centavos: it.ap_raw_cost_centavos,
        yield_pct: it.yield_pct,
        ep_true_cost_centavos: it.ep_true_cost_centavos,
        packaging_centavos: it.packaging_centavos,
        q_factor_centavos: it.q_factor_centavos,
        total_unit_bom_centavos: it.total_unit_bom_centavos,
        current_selling_price_centavos: it.current_selling_price_centavos,
        target_net_margin_pct: it.target_net_margin_pct,
        walkin_srp_centavos: it.walkin_srp_centavos,
        shopee_srp_centavos: it.shopee_srp_centavos,
        tiktok_srp_centavos: it.tiktok_srp_centavos,
        grabfood_srp_centavos: it.grabfood_srp_centavos,
        net_profit_at_current_centavos: it.net_profit_at_current_centavos,
        max_safe_voucher_centavos: it.max_safe_voucher_centavos,
        live_floor_price_centavos: it.live_floor_price_centavos,
        margin_bleed_alert: it.margin_bleed_alert,
        price_spike_alert: it.price_spike_alert,
        promo_bundle_copy: it.promo_bundle_copy,
        live_host_cue: it.live_host_cue,
        needs_review: it.needs_review,
        include_in_menu: it.include_in_menu,
      })),
    )
    .select('*');
  if (error) throw new TingiApiError('BAD_REQUEST', error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizePresyoBomRow);
}
