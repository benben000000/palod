import { addDaysToManilaDate, toManilaDateString } from '@/lib/time';
import type { BirShieldItemInput } from '@/lib/engines/bir-shield';
import type { LegalShieldInputItem } from '@/lib/engines/legal-shield';
import type { PayrollProDtrDay, PayrollProEmployeeInput } from '@/lib/engines/ph-payroll';
import type { PresyoBomInputItem } from '@/lib/engines/presyo-costing';

export function buildBirShieldSampleItems(refDate = toManilaDateString()): BirShieldItemInput[] {
  const qStart = addDaysToManilaDate(refDate, -90);
  const oldCaseDate = addDaysToManilaDate(refDate, -120);
  return [
    {
      item_kind: 'FORM_2307',
      counterparty_or_agency: 'Shopee Philippines Inc.',
      tin: '008-941-220-000',
      atc_code: 'WI640',
      form_code: '2307',
      period_start: qStart,
      period_end: refDate,
      income_payment_centavos: 54_000_000, // PHP 540,000 -> 0.5% effective = PHP 2,700
      tax_withheld_centavos: 270_000,
      basic_tax_due_centavos: 0,
      notes: 'Q4 Shopee Marketplace 1% CWT on 1/2 gross remittance.',
    },
    {
      item_kind: 'FORM_2307',
      counterparty_or_agency: 'TikTok Shop Philippines',
      tin: '009-712-450-000',
      atc_code: 'WI640',
      form_code: '2307',
      period_start: qStart,
      period_end: refDate,
      income_payment_centavos: 32_000_000, // PHP 320,000 -> expected PHP 1,600 (variance flagged)
      tax_withheld_centavos: 120_000,
      basic_tax_due_centavos: 0,
      notes: 'TikTok 2307 PDF — withheld amount slightly short vs 0.5% base.',
    },
    {
      item_kind: 'EBIR_PROOF',
      counterparty_or_agency: 'BIR eBIRForms Receipt Confirmation',
      tin: '000-000-000-000',
      atc_code: null,
      form_code: '2551Q',
      period_start: addDaysToManilaDate(oldCaseDate, -90),
      period_end: oldCaseDate,
      income_payment_centavos: 0,
      tax_withheld_centavos: 0,
      basic_tax_due_centavos: 0,
      notes: 'Filed online — clears matching CMS false positive.',
    },
    {
      item_kind: 'CMS_OPEN_CASE',
      counterparty_or_agency: 'BIR RDO Open-Case Printout (2551Q)',
      tin: '000-000-000-000',
      atc_code: null,
      form_code: '2551Q',
      period_start: addDaysToManilaDate(oldCaseDate, -90),
      period_end: oldCaseDate,
      income_payment_centavos: 0,
      tax_withheld_centavos: 0,
      basic_tax_due_centavos: 150_000,
      notes: 'Cleared automatically by uploaded eBIRForms confirmation.',
    },
    {
      item_kind: 'CMS_OPEN_CASE',
      counterparty_or_agency: 'BIR RDO Open-Case (Late 1701Q)',
      tin: '000-000-000-000',
      atc_code: null,
      form_code: '1701Q',
      period_start: addDaysToManilaDate(oldCaseDate, -90),
      period_end: oldCaseDate,
      income_payment_centavos: 0,
      tax_withheld_centavos: 0,
      basic_tax_due_centavos: 400_000, // PHP 4,000 basic -> EOPT 10% surcharge + 6% int
      notes: 'Unfiled return subject to RR 6-2024 Micro/Small reduced penalties.',
    },
    {
      item_kind: 'LGU_RENEWAL',
      counterparty_or_agency: 'City Hall January Mayor Permit BPLS Billing',
      tin: null,
      atc_code: null,
      form_code: 'BPLS-LBT',
      period_start: qStart,
      period_end: refDate,
      income_payment_centavos: 140_000_000, // PHP 1,400,000 annual gross
      tax_withheld_centavos: 0,
      basic_tax_due_centavos: 0,
      billed_lgu_assessment_centavos: 2_850_000, // Billed PHP 28,500 vs PHP 18,000 expected
      notes: 'Q1 LBT assessment comparison.',
    },
  ];
}

export function buildPayrollProSamplePayload(refDate = toManilaDateString()): {
  period_start: string;
  period_end: string;
  cutoff_label: string;
  include_thirteenth_month: boolean;
  employees: PayrollProEmployeeInput[];
  dtr_rows: PayrollProDtrDay[];
} {
  const periodStart = addDaysToManilaDate(refDate, -14);
  const d1 = addDaysToManilaDate(refDate, -3);
  const d2 = addDaysToManilaDate(refDate, -2);
  const d3 = addDaysToManilaDate(refDate, -1);

  return {
    period_start: periodStart,
    period_end: refDate,
    cutoff_label: `Cutoff ${periodStart} to ${refDate}`,
    include_thirteenth_month: true,
    employees: [
      {
        employee_name: 'Maria Santos (Store Supervisor)',
        tin: '234-567-890-000',
        sss_no: '34-1234567-8',
        philhealth_no: '12-098765432-1',
        pagibig_no: '1210-9988-7766',
        pay_type: 'MONTHLY',
        base_rate_centavos: 2_800_000, // PHP 28,000/mo -> triggers SSS Reg + MPF split
        is_minimum_wage_earner: false,
        apply_statutory_deductions: true,
        payout_account: 'GCash 0917-555-0101',
        rice_subsidy_centavos: 100_000, // PHP 1,000/cutoff
        uniform_annual_centavos: 700_000, // PHP 7,000/yr RR 4-2025 exempt
        ytd_basic_earned_centavos: 30_800_000,
      },
      {
        employee_name: 'Juan Dela Cruz (Senior Mechanic)',
        tin: '312-908-112-000',
        pay_type: 'PIECE_COMMISSION',
        base_rate_centavos: 85_000, // PHP 850/day
        commission_centavos: 450_000, // PHP 4,500 job commissions
        is_minimum_wage_earner: false,
        apply_statutory_deductions: true,
        payout_account: 'BPI 1099-2211-00',
        cash_advance_centavos: 100_000, // PHP 1,000 vale
        ytd_basic_earned_centavos: 18_500_000,
      },
      {
        employee_name: 'Benito Reyes (Night Packer)',
        pay_type: 'DAILY',
        base_rate_centavos: 64_500, // NCR MWE PHP 645/day
        is_minimum_wage_earner: true,
        apply_statutory_deductions: true,
        payout_account: 'GCash 0918-222-0909',
        ytd_basic_earned_centavos: 14_200_000,
      },
      {
        employee_name: 'Carla Mendoza (Resigning Cashier)',
        pay_type: 'DAILY',
        base_rate_centavos: 64_500,
        is_minimum_wage_earner: true,
        apply_statutory_deductions: true,
        payout_account: 'Maya 0919-888-4321',
        is_separating: true,
        unused_sil_days: 4,
        ytd_basic_earned_centavos: 11_610_000,
      },
    ],
    dtr_rows: [
      { employee_name_raw: 'Juan Dela Cruz (Senior Mechanic)', work_date: d1, day_type: 'REGULAR', worked_minutes: 480, night_diff_minutes: 0, overtime_minutes: 120, late_minutes: 0, needs_review: false },
      { employee_name_raw: 'Juan Dela Cruz (Senior Mechanic)', work_date: d2, day_type: 'REGULAR_HOLIDAY', worked_minutes: 480, night_diff_minutes: 0, overtime_minutes: 0, late_minutes: 0, needs_review: false },
      { employee_name_raw: 'Benito Reyes (Night Packer)', work_date: d1, day_type: 'REGULAR', worked_minutes: 480, night_diff_minutes: 420, overtime_minutes: 60, late_minutes: 0, needs_review: false },
      { employee_name_raw: 'Benito Reyes (Night Packer)', work_date: d2, day_type: 'SPECIAL_HOLIDAY_REST_DAY', worked_minutes: 480, night_diff_minutes: 0, overtime_minutes: 0, late_minutes: 0, needs_review: false },
      { employee_name_raw: 'Carla Mendoza (Resigning Cashier)', work_date: d3, day_type: 'REGULAR', worked_minutes: 480, night_diff_minutes: 0, overtime_minutes: 0, late_minutes: 0, needs_review: false },
    ],
  };
}

export function buildLegalShieldSampleItems(refDate = toManilaDateString()): LegalShieldInputItem[] {
  const sixtyDaysAgo = addDaysToManilaDate(refDate, -60);
  const ninetyDaysAgo = addDaysToManilaDate(refDate, -90);
  return [
    {
      workflow_mode: 'SINGIL_COLLECTION',
      counterparty_name: 'Kardo Construction & Hardware',
      counterparty_address: 'Brgy. Santo Nino, Marikina City',
      complainant_city: 'Quezon City',
      respondent_city: 'Marikina City',
      same_city_barangay: false,
      is_corporate_counterparty: false,
      document_ref: 'PDC-BPI-04412 (DAIF Bounced Check)',
      issue_date: ninetyDaysAgo,
      due_or_dishonor_date: refDate,
      principal_centavos: 12_500_000, // PHP 125,000
      partial_paid_centavos: 2_500_000, // PHP 25,000 paid -> PHP 100k balance
      stipulated_interest_bps: 600,
      clause_or_charge_summary: 'Returned DAIF Post-Dated Check for rebar & cement delivery.',
    },
    {
      workflow_mode: 'SINGIL_COLLECTION',
      counterparty_name: 'Mario Reseller Trading',
      counterparty_address: 'Brgy. Holy Spirit, Quezon City',
      complainant_city: 'Quezon City',
      respondent_city: 'Quezon City',
      same_city_barangay: true,
      is_corporate_counterparty: false,
      document_ref: 'DR-8821 (60-Day Overdue Invoice)',
      issue_date: ninetyDaysAgo,
      due_or_dishonor_date: sixtyDaysAgo,
      principal_centavos: 4_800_000, // PHP 48,000
      partial_paid_centavos: 0,
      stipulated_interest_bps: 600,
      clause_or_charge_summary: 'Overdue wholesale invoice eligible for Barangay KP Form 7 + Small Claims 1-SCC.',
    },
    {
      workflow_mode: 'DOLE_HR_SHIELD',
      counterparty_name: 'Leo Navarro (Warehouse Packer)',
      counterparty_address: 'Caloocan City',
      document_ref: 'NTE-2026-014',
      issue_date: refDate,
      principal_centavos: 0,
      clause_or_charge_summary: 'Three consecutive unexcused AWOL days and unrecorded inventory shortage (D.O. 147-15 NTE-1).',
    },
    {
      workflow_mode: 'KONTRATA_SCAN',
      counterparty_name: 'Gateway Commercial Arcade Corp.',
      counterparty_address: 'Cubao, Quezon City',
      document_ref: 'STALL-LEASE-2026',
      issue_date: refDate,
      principal_centavos: 3_500_000, // PHP 35,000/mo
      annual_escalation_bps: 800,
      lease_years: 3,
      cusa_monthly_centavos: 450_000,
      clause_or_charge_summary: 'PRE-TERM DEPOSIT FORFEITURE + 8% annual compounding escalation clause.',
    },
  ];
}

export function buildPresyoSampleItems(): PresyoBomInputItem[] {
  return [
    {
      sku_or_dish_name: 'Crispy Pork Sisig Bilao (GrabFood / Walk-In)',
      ingredient_summary: '1kg Pork Mask AP (72% yield), Liver, Onion, Calamansi, Egg, Foil Bilao + Box',
      ap_raw_cost_centavos: 18_500, // PHP 185 raw
      yield_pct: 72, // EP cost becomes ~PHP 256.94!
      packaging_centavos: 2_800,
      q_factor_centavos: 900,
      current_selling_price_centavos: 34_900, // PHP 349 current -> BLEEDS cash on 28% GrabFood!
      target_net_margin_pct: 25,
      previous_ap_cost_centavos: 15_500,
    },
    {
      sku_or_dish_name: 'Niacinamide Glow Serum 2-Pack (Shopee/TikTok)',
      ingredient_summary: '2x 30ml Bottle Serum, Corrugated Mailer, Bubble Wrap, Thank-You Card',
      ap_raw_cost_centavos: 9_800,
      yield_pct: 98,
      packaging_centavos: 1_200,
      q_factor_centavos: 300,
      current_selling_price_centavos: 24_900, // PHP 249 current
      target_net_margin_pct: 25,
      previous_ap_cost_centavos: 9_500,
    },
    {
      sku_or_dish_name: 'Cold Brew Concentrate 500ml Bottle',
      ingredient_summary: '180g Arabica Beans (85% yield), Glass Bottle, Seal Cap, Kraft Label',
      ap_raw_cost_centavos: 7_200,
      yield_pct: 85,
      packaging_centavos: 1_800,
      q_factor_centavos: 400,
      current_selling_price_centavos: 19_900, // PHP 199
      target_net_margin_pct: 28,
      previous_ap_cost_centavos: 7_000,
    },
  ];
}
