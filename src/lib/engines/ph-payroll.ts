export type DayType = 'REGULAR' | 'REST_DAY' | 'SPECIAL_HOLIDAY' | 'REGULAR_HOLIDAY';
export type StatutorySplitMode = 'HALF_ON_15TH_30TH' | 'FULL_ON_30TH';

export interface ParsedDtrResult {
  worked_minutes: number;
  night_diff_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  needs_review: boolean;
  review_reason: string | null;
}

export interface DtrDayInput {
  employee_name_raw: string;
  work_date: string;
  day_type: DayType;
  worked_minutes: number;
  night_diff_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  needs_review: boolean;
}

export interface EmployeePayrollConfig {
  employee_name: string;
  daily_rate_centavos: number;
  is_minimum_wage_earner: boolean;
  apply_statutory_deductions: boolean;
  payout_account?: string | null;
  cash_advance_centavos?: number;
}

export interface ComputedEmployeePayroll {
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
  cash_advance_centavos: number;
  net_pay_centavos: number;
  taglish_summary: string;
}

function hhmmToMinutes(hhmm: string): number {
  const [hh, mm] = hhmm.split(':').map(Number);
  return hh * 60 + mm;
}

function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

export function parseShiftMinutes(
  timeIn: string | null,
  timeOut: string | null,
  breakMinutes = 60,
): ParsedDtrResult {
  if (!timeIn || !timeOut) {
    return {
      worked_minutes: 0,
      night_diff_minutes: 0,
      overtime_minutes: 0,
      late_minutes: 0,
      needs_review: true,
      review_reason: !timeIn ? 'Missing time-in punch' : 'Missing time-out punch',
    };
  }

  const start = hhmmToMinutes(timeIn);
  let end = hhmmToMinutes(timeOut);
  if (end < start) {
    end += 1440; // Overnight shift crossing midnight
  }

  const rawSpan = end - start;
  if (rawSpan > 960) {
    return {
      worked_minutes: Math.max(0, rawSpan - breakMinutes),
      night_diff_minutes: 0,
      overtime_minutes: 0,
      late_minutes: 0,
      needs_review: true,
      review_reason: 'Shift exceeds 16 hours — verify forgotten punch',
    };
  }

  const netWorked = Math.max(0, rawSpan - Math.max(0, breakMinutes));

  // Night Differential covers 22:00..24:00 (1320..1440) and 00:00..06:00 next day (1440..1800) + early morning 00:00..06:00 (0..360)
  const rawNd =
    overlapMinutes(start, end, 0, 360) +
    overlapMinutes(start, end, 1320, 1440) +
    overlapMinutes(start, end, 1440, 1800);
  const nightDiff = Math.min(netWorked, rawNd);

  const overtime = Math.max(0, netWorked - 480);
  const late = netWorked < 480 ? 480 - netWorked : 0;

  return {
    worked_minutes: netWorked,
    night_diff_minutes: nightDiff,
    overtime_minutes: overtime,
    late_minutes: late,
    needs_review: false,
    review_reason: null,
  };
}

/**
 * 2025/2026 SSS 15% Contribution Table (5% EE / 10% ER) on MSC ₱5,000 .. ₱35,000
 */
export function computeMonthlySss(monthlyGrossCentavos: number): { ee_centavos: number; er_centavos: number } {
  const mscFloor = 500_000; // ₱5,000
  const mscCeiling = 3_500_000; // ₱35,000
  const roundedStep = Math.round(monthlyGrossCentavos / 50_000) * 50_000; // ₱500 MSC brackets
  const msc = Math.max(mscFloor, Math.min(mscCeiling, roundedStep));
  const ee = Math.round(msc * 0.05);
  const ec = msc >= 1_500_000 ? 3_000 : 1_000; // ₱30 or ₱10 EC
  const er = Math.round(msc * 0.10) + ec;
  return { ee_centavos: ee, er_centavos: er };
}

/**
 * PhilHealth 5% Premium (2.5% EE / 2.5% ER), ₱10,000 floor .. ₱100,000 ceiling
 */
export function computeMonthlyPhilHealth(monthlyBasicCentavos: number): { ee_centavos: number; er_centavos: number } {
  const base = Math.max(1_000_000, Math.min(10_000_000, Math.trunc(monthlyBasicCentavos)));
  const totalPremium = Math.round(base * 0.05);
  const ee = Math.floor(totalPremium / 2);
  const er = totalPremium - ee;
  return { ee_centavos: ee, er_centavos: er };
}

/**
 * Pag-IBIG / HDMF (2% EE / 2% ER capped at ₱10,000 monthly base -> max ₱200/mo each)
 */
export function computeMonthlyPagIbig(monthlyBasicCentavos: number): { ee_centavos: number; er_centavos: number } {
  const capped = Math.min(1_000_000, Math.max(0, Math.trunc(monthlyBasicCentavos)));
  const eeRate = monthlyBasicCentavos <= 150_000 ? 0.01 : 0.02;
  return {
    ee_centavos: Math.round(capped * eeRate),
    er_centavos: Math.round(capped * 0.02),
  };
}

/**
 * BIR TRAIN Law Semi-Monthly Withholding Tax (0 for MWE or taxable <= ₱10,417/cutoff)
 */
export function computeSemiMonthlyWithholdingTax(taxableCutoffCentavos: number, isMwe: boolean): number {
  if (isMwe || taxableCutoffCentavos <= 1_041_700) return 0;
  if (taxableCutoffCentavos <= 1_666_600) {
    return Math.round((taxableCutoffCentavos - 1_041_700) * 0.15);
  }
  if (taxableCutoffCentavos <= 3_333_200) {
    return 93_750 + Math.round((taxableCutoffCentavos - 1_666_700) * 0.20);
  }
  if (taxableCutoffCentavos <= 8_333_200) {
    return 427_080 + Math.round((taxableCutoffCentavos - 3_333_300) * 0.25);
  }
  if (taxableCutoffCentavos <= 33_333_200) {
    return 1_677_080 + Math.round((taxableCutoffCentavos - 8_333_300) * 0.30);
  }
  return 9_177_080 + Math.round((taxableCutoffCentavos - 33_333_300) * 0.35);
}

export function computePhilippinesPayroll(
  employees: readonly EmployeePayrollConfig[],
  dtrRows: readonly DtrDayInput[],
  splitMode: StatutorySplitMode,
  isSecondCutoff = true,
): ComputedEmployeePayroll[] {
  const unresolved = dtrRows.filter((d) => d.needs_review);
  if (unresolved.length > 0) {
    throw new Error('UNRESOLVED_DTR_FLAGS');
  }

  return employees.map((emp) => {
    const rate = Math.trunc(emp.daily_rate_centavos);
    const empRows = dtrRows.filter(
      (r) => r.employee_name_raw.trim().toLowerCase() === emp.employee_name.trim().toLowerCase(),
    );

    let regularPay = 0;
    let overtimePay = 0;
    let nightDiffPay = 0;
    let holidayPay = 0;
    let lateDeduction = 0;

    for (const row of empRows) {
      const regMins = Math.min(480, row.worked_minutes);
      const baseDayPay = Math.round((rate * regMins) / 480);

      if (row.day_type === 'REGULAR') {
        regularPay += baseDayPay;
        if (row.overtime_minutes > 0) {
          overtimePay += Math.round((rate * row.overtime_minutes * 1.25) / 480);
        }
      } else if (row.day_type === 'REST_DAY' || row.day_type === 'SPECIAL_HOLIDAY') {
        holidayPay += Math.round(baseDayPay * 1.30);
        if (row.overtime_minutes > 0) {
          overtimePay += Math.round((rate * row.overtime_minutes * 1.69) / 480);
        }
      } else {
        holidayPay += Math.round(baseDayPay * 2.00);
        if (row.overtime_minutes > 0) {
          overtimePay += Math.round((rate * row.overtime_minutes * 2.60) / 480);
        }
      }

      if (row.night_diff_minutes > 0) {
        nightDiffPay += Math.round((rate * row.night_diff_minutes * 0.10) / 480);
      }
      if (row.late_minutes > 0) {
        lateDeduction += Math.round((rate * row.late_minutes) / 480);
      }
    }

    const grossPay = regularPay + overtimePay + nightDiffPay + holidayPay;
    const monthlyEquiv = rate * 26;

    let sssEe = 0;
    let sssEr = 0;
    let phEe = 0;
    let phEr = 0;
    let piEe = 0;
    let piEr = 0;

    if (emp.apply_statutory_deductions && (splitMode === 'HALF_ON_15TH_30TH' || isSecondCutoff)) {
      const divisor = splitMode === 'HALF_ON_15TH_30TH' ? 2 : 1;
      const sss = computeMonthlySss(monthlyEquiv);
      const ph = computeMonthlyPhilHealth(monthlyEquiv);
      const pi = computeMonthlyPagIbig(monthlyEquiv);
      sssEe = Math.round(sss.ee_centavos / divisor);
      sssEr = Math.round(sss.er_centavos / divisor);
      phEe = Math.round(ph.ee_centavos / divisor);
      phEr = Math.round(ph.er_centavos / divisor);
      piEe = Math.round(pi.ee_centavos / divisor);
      piEr = Math.round(pi.er_centavos / divisor);
    }

    const taxableCutoff = Math.max(0, grossPay - (sssEe + phEe + piEe));
    const wht = computeSemiMonthlyWithholdingTax(taxableCutoff, emp.is_minimum_wage_earner);
    const cashAdvance = Math.max(0, Math.trunc(emp.cash_advance_centavos ?? 0));
    const totalDeductions = sssEe + phEe + piEe + wht + cashAdvance;
    const netPay = Math.max(0, grossPay - totalDeductions);

    const netPhp = `₱${(netPay / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const grossPhp = `₱${(grossPay / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const dedPhp = `₱${(totalDeductions / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const valeNote =
      cashAdvance > 0
        ? ` (kasama Vale ₱${(cashAdvance / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
        : '';

    return {
      employee_name: emp.employee_name,
      payout_account: emp.payout_account ?? null,
      daily_rate_centavos: rate,
      is_minimum_wage_earner: emp.is_minimum_wage_earner,
      regular_pay_centavos: regularPay,
      overtime_pay_centavos: overtimePay,
      night_diff_centavos: nightDiffPay,
      holiday_pay_centavos: holidayPay,
      late_deduction_centavos: lateDeduction,
      gross_pay_centavos: grossPay,
      sss_ee_centavos: sssEe,
      sss_er_centavos: sssEr,
      philhealth_ee_centavos: phEe,
      philhealth_er_centavos: phEr,
      pagibig_ee_centavos: piEe,
      pagibig_er_centavos: piEr,
      withholding_tax_centavos: wht,
      cash_advance_centavos: cashAdvance,
      net_pay_centavos: netPay,
      taglish_summary: `Hi ${emp.employee_name}! Sweldo breakdown: Gross ${grossPhp}, bawas SSS/PhilHealth/Pag-IBIG/Tax ${dedPhp}${valeNote}. Net take-home pay: ${netPhp}. Salamat sa sipag!`,
    };
  });
}

// ==============================================================================
// M9 Upgrade: Sweldo & DOLE HR Pro (Multi-Rate, 2025 SSS MPF, RR 4-2025 De Minimis,
// PD 851 13th-Month, DOLE 06-20 Final Backpay, BIR 2316 & 1601-C Working Data)
// ==============================================================================

export type PayrollPayType = 'DAILY' | 'MONTHLY' | 'PIECE_COMMISSION';
export type ExtendedDayType =
  | DayType
  | 'SPECIAL_HOLIDAY_REST_DAY'
  | 'REGULAR_HOLIDAY_UNWORKED'
  | 'REGULAR_HOLIDAY_REST_DAY'
  | 'DOUBLE_REGULAR_HOLIDAY';

export interface PayrollProEmployeeInput {
  employee_name: string;
  tin?: string | null;
  sss_no?: string | null;
  philhealth_no?: string | null;
  pagibig_no?: string | null;
  pay_type: PayrollPayType;
  base_rate_centavos: number; // Daily rate for DAILY, Monthly salary for MONTHLY, Base allowance for PIECE_COMMISSION
  is_minimum_wage_earner: boolean;
  apply_statutory_deductions: boolean;
  payout_account?: string | null;
  cash_advance_centavos?: number;
  commission_centavos?: number;
  loan_deduction_centavos?: number;
  rice_subsidy_centavos?: number;
  uniform_annual_centavos?: number;
  laundry_centavos?: number;
  medical_cash_centavos?: number;
  other_deminimis_centavos?: number;
  ytd_basic_earned_centavos?: number;
  is_separating?: boolean;
  unused_sil_days?: number;
  hire_date?: string | null;
}

export interface PayrollProDtrDay {
  employee_name_raw: string;
  work_date: string;
  day_type: ExtendedDayType;
  worked_minutes: number;
  night_diff_minutes: number;
  overtime_minutes: number;
  late_minutes: number;
  needs_review: boolean;
}

export interface ComputedPayrollProItem extends ComputedEmployeePayroll {
  pay_type: PayrollPayType;
  tin: string | null;
  sss_no: string | null;
  philhealth_no: string | null;
  pagibig_no: string | null;
  commission_centavos: number;
  deminimis_exempt_centavos: number;
  sss_mpf_ee_centavos: number;
  sss_mpf_er_centavos: number;
  sss_ec_er_centavos: number;
  loan_deduction_centavos: number;
  thirteenth_month_centavos: number;
  sil_payout_centavos: number;
  final_backpay_net_centavos: number;
  is_separating: boolean;
  unused_sil_days: number;
  ytd_basic_earned_centavos: number;
  form_2316_summary: {
    gross_compensation_annual_est_centavos: number;
    non_taxable_deminimis_and_13th_centavos: number;
    non_taxable_statutory_centavos: number;
    taxable_compensation_centavos: number;
  };
}

export interface PayrollProSummary {
  total_gross_centavos: number;
  total_deminimis_exempt_centavos: number;
  total_sss_ee_centavos: number;
  total_sss_er_centavos: number;
  total_sss_mpf_centavos: number;
  total_sss_ec_centavos: number;
  total_philhealth_centavos: number;
  total_pagibig_centavos: number;
  total_withholding_tax_1601c_centavos: number;
  total_thirteenth_month_centavos: number;
  total_final_backpay_centavos: number;
  total_net_payout_centavos: number;
  items: ComputedPayrollProItem[];
}

/**
 * Detailed 2025 SSS 15% breakdown splitting Regular SS (up to ₱20k MSC) & MPF (₱20.5k..₱35k MSC).
 */
export function computeMonthlySss2025Detailed(monthlyGrossCentavos: number): {
  msc_centavos: number;
  regular_ee_centavos: number;
  regular_er_centavos: number;
  mpf_ee_centavos: number;
  mpf_er_centavos: number;
  ec_er_centavos: number;
  total_ee_centavos: number;
  total_er_centavos: number;
} {
  const roundedStep = Math.round(Math.max(0, monthlyGrossCentavos) / 50_000) * 50_000;
  const msc = Math.max(500_000, Math.min(3_500_000, roundedStep));
  const regularMsc = Math.min(2_000_000, msc);
  const mpfMsc = Math.max(0, msc - 2_000_000);
  const regEe = Math.round(regularMsc * 0.05);
  const regEr = Math.round(regularMsc * 0.10);
  const mpfEe = Math.round(mpfMsc * 0.05);
  const mpfEr = Math.round(mpfMsc * 0.10);
  const ecEr = msc >= 1_500_000 ? 3_000 : 1_000;
  return {
    msc_centavos: msc,
    regular_ee_centavos: regEe,
    regular_er_centavos: regEr,
    mpf_ee_centavos: mpfEe,
    mpf_er_centavos: mpfEr,
    ec_er_centavos: ecEr,
    total_ee_centavos: regEe + mpfEe,
    total_er_centavos: regEr + mpfEr + ecEr,
  };
}

/**
 * BIR RR No. 4-2025 De Minimis Tax-Exempt Caps (semi-monthly cutoff basis):
 * Rice ≤ ₱2,000/mo, Uniform ≤ ₱7,000/yr (per RR 4-2025), Laundry ≤ ₱300/mo,
 * Medical Cash ≤ ₱250/mo, Achievement Award ≤ ₱10,000/yr.
 */
export function computeDeMinimisCutoffSplit(
  emp: Pick<
    PayrollProEmployeeInput,
    | 'rice_subsidy_centavos'
    | 'uniform_annual_centavos'
    | 'laundry_centavos'
    | 'medical_cash_centavos'
    | 'other_deminimis_centavos'
  >,
  perCutoffDivisor = 2,
): { exempt_centavos: number; excess_taxable_centavos: number } {
  const div = Math.max(1, perCutoffDivisor);
  const riceCap = Math.round(200_000 / div);
  const uniformCap = Math.round(700_000 / (12 * div)); // RR 4-2025 increased cap from ₱6k -> ₱7k/yr
  const laundryCap = Math.round(30_000 / div);
  const medicalCap = Math.round(25_000 / div);
  const achievementCap = Math.round(1_000_000 / (12 * div)); // RR 4-2025 ₱10k/yr

  const riceGiven = Math.max(0, Math.trunc(emp.rice_subsidy_centavos ?? 0));
  const uniformPerCutoff = Math.round(Math.max(0, Math.trunc(emp.uniform_annual_centavos ?? 0)) / (12 * div));
  const laundryGiven = Math.max(0, Math.trunc(emp.laundry_centavos ?? 0));
  const medicalGiven = Math.max(0, Math.trunc(emp.medical_cash_centavos ?? 0));
  const otherGiven = Math.max(0, Math.trunc(emp.other_deminimis_centavos ?? 0));

  const exempt =
    Math.min(riceGiven, riceCap) +
    Math.min(uniformPerCutoff, uniformCap) +
    Math.min(laundryGiven, laundryCap) +
    Math.min(medicalGiven, medicalCap) +
    Math.min(otherGiven, achievementCap);
  const totalGiven = riceGiven + uniformPerCutoff + laundryGiven + medicalGiven + otherGiven;
  return {
    exempt_centavos: exempt,
    excess_taxable_centavos: Math.max(0, totalGiven - exempt),
  };
}

function getDoleDayMultiplier(dayType: ExtendedDayType): { first8: number; ot: number } {
  switch (dayType) {
    case 'REGULAR_HOLIDAY_UNWORKED':
      return { first8: 1.0, ot: 1.3 };
    case 'REST_DAY':
    case 'SPECIAL_HOLIDAY':
      return { first8: 1.3, ot: 1.69 };
    case 'SPECIAL_HOLIDAY_REST_DAY':
      return { first8: 1.5, ot: 1.95 };
    case 'REGULAR_HOLIDAY':
      return { first8: 2.0, ot: 2.6 };
    case 'REGULAR_HOLIDAY_REST_DAY':
      return { first8: 2.6, ot: 3.38 };
    case 'DOUBLE_REGULAR_HOLIDAY':
      return { first8: 3.0, ot: 3.9 };
    case 'REGULAR':
    default:
      return { first8: 1.0, ot: 1.25 };
  }
}

export function computePayrollProRun(params: {
  employees: readonly PayrollProEmployeeInput[];
  dtrRows: readonly PayrollProDtrDay[];
  splitMode: StatutorySplitMode;
  isSecondCutoff?: boolean;
  includeThirteenthMonth?: boolean;
}): PayrollProSummary {
  const unresolved = params.dtrRows.filter((d) => d.needs_review);
  if (unresolved.length > 0) {
    throw new Error('UNRESOLVED_DTR_FLAGS');
  }

  const div = params.splitMode === 'HALF_ON_15TH_30TH' ? 2 : 1;
  const applyStatNow = params.splitMode === 'HALF_ON_15TH_30TH' || Boolean(params.isSecondCutoff ?? true);

  const items: ComputedPayrollProItem[] = params.employees.map((emp) => {
    const dailyEquivRate =
      emp.pay_type === 'MONTHLY'
        ? Math.round((emp.base_rate_centavos * 12) / 313)
        : Math.trunc(emp.base_rate_centavos);
    const empRows = params.dtrRows.filter(
      (r) => r.employee_name_raw.trim().toLowerCase() === emp.employee_name.trim().toLowerCase(),
    );

    let regularPay = 0;
    let overtimePay = 0;
    let nightDiffPay = 0;
    let holidayPay = 0;
    let lateDeduction = 0;

    if (emp.pay_type === 'MONTHLY' && empRows.length === 0) {
      regularPay = Math.round(emp.base_rate_centavos / 2);
    } else {
      for (const row of empRows) {
        const mult = getDoleDayMultiplier(row.day_type);
        const regMins = row.day_type === 'REGULAR_HOLIDAY_UNWORKED' ? 480 : Math.min(480, row.worked_minutes);
        const baseDay = Math.round((dailyEquivRate * regMins) / 480);

        if (row.day_type === 'REGULAR') {
          regularPay += baseDay;
        } else {
          holidayPay += Math.round(baseDay * mult.first8);
        }
        if (row.overtime_minutes > 0) {
          overtimePay += Math.round((dailyEquivRate * row.overtime_minutes * mult.ot) / 480);
        }
        if (row.night_diff_minutes > 0) {
          // Sequential DOLE NSD 10% on top of day's multiplier
          nightDiffPay += Math.round((dailyEquivRate * row.night_diff_minutes * mult.first8 * 0.1) / 480);
        }
        if (row.late_minutes > 0 && row.day_type === 'REGULAR') {
          lateDeduction += Math.round((dailyEquivRate * row.late_minutes) / 480);
        }
      }
    }

    const commission = Math.max(0, Math.trunc(emp.commission_centavos ?? 0));
    const deMinimis = computeDeMinimisCutoffSplit(emp, div);
    const grossCashCompensation =
      regularPay + overtimePay + nightDiffPay + holidayPay + commission + deMinimis.exempt_centavos + deMinimis.excess_taxable_centavos;

    const monthlyEquiv =
      emp.pay_type === 'MONTHLY'
        ? Math.trunc(emp.base_rate_centavos)
        : dailyEquivRate * 26 + commission;

    let sssEe = 0;
    let sssEr = 0;
    let sssMpfEe = 0;
    let sssMpfEr = 0;
    let sssEcEr = 0;
    let phEe = 0;
    let phEr = 0;
    let piEe = 0;
    let piEr = 0;

    if (emp.apply_statutory_deductions && applyStatNow) {
      const sss = computeMonthlySss2025Detailed(monthlyEquiv);
      const ph = computeMonthlyPhilHealth(monthlyEquiv);
      const pi = computeMonthlyPagIbig(monthlyEquiv);
      sssEe = Math.round(sss.regular_ee_centavos / div);
      sssEr = Math.round(sss.regular_er_centavos / div);
      sssMpfEe = Math.round(sss.mpf_ee_centavos / div);
      sssMpfEr = Math.round(sss.mpf_er_centavos / div);
      sssEcEr = Math.round(sss.ec_er_centavos / div);
      phEe = Math.round(ph.ee_centavos / div);
      phEr = Math.round(ph.er_centavos / div);
      piEe = Math.round(pi.ee_centavos / div);
      piEr = Math.round(pi.er_centavos / div);
    }

    const totalSssEe = sssEe + sssMpfEe;
    const totalSssEr = sssEr + sssMpfEr + sssEcEr;
    const taxableCutoff = Math.max(
      0,
      grossCashCompensation - deMinimis.exempt_centavos - (totalSssEe + phEe + piEe),
    );
    const wht = computeSemiMonthlyWithholdingTax(taxableCutoff, emp.is_minimum_wage_earner);
    const cashAdvance = Math.max(0, Math.trunc(emp.cash_advance_centavos ?? 0));
    const loanDed = Math.max(0, Math.trunc(emp.loan_deduction_centavos ?? 0));
    const totalDeductions = totalSssEe + phEe + piEe + wht + cashAdvance + loanDed;
    const netCutoffPay = Math.max(0, grossCashCompensation - totalDeductions);

    // PD 851 Prorated 13th-Month Pay (YTD Basic Earned / 12, ₱90k tax-exempt ceiling)
    const ytdBasic = Math.max(regularPay, Math.trunc(emp.ytd_basic_earned_centavos ?? regularPay * 2));
    const thirteenthMonth =
      params.includeThirteenthMonth || emp.is_separating ? Math.round(ytdBasic / 12) : 0;
    const silPayout =
      emp.is_separating && (emp.unused_sil_days ?? 0) > 0
        ? Math.round(dailyEquivRate * (emp.unused_sil_days ?? 0))
        : 0;
    const finalBackpayNet = emp.is_separating
      ? Math.max(0, netCutoffPay + thirteenthMonth + silPayout)
      : 0;

    const totalNetToEmployee = emp.is_separating
      ? finalBackpayNet
      : netCutoffPay + (params.includeThirteenthMonth ? thirteenthMonth : 0);

    const netPhp = `₱${(totalNetToEmployee / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const grossPhp = `₱${(grossCashCompensation / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const dedPhp = `₱${(totalDeductions / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    return {
      employee_name: emp.employee_name,
      payout_account: emp.payout_account ?? null,
      daily_rate_centavos: dailyEquivRate,
      is_minimum_wage_earner: emp.is_minimum_wage_earner,
      pay_type: emp.pay_type,
      tin: emp.tin ?? null,
      sss_no: emp.sss_no ?? null,
      philhealth_no: emp.philhealth_no ?? null,
      pagibig_no: emp.pagibig_no ?? null,
      regular_pay_centavos: regularPay,
      overtime_pay_centavos: overtimePay,
      night_diff_centavos: nightDiffPay,
      holiday_pay_centavos: holidayPay,
      late_deduction_centavos: lateDeduction,
      commission_centavos: commission,
      deminimis_exempt_centavos: deMinimis.exempt_centavos,
      gross_pay_centavos: grossCashCompensation,
      sss_ee_centavos: totalSssEe,
      sss_er_centavos: totalSssEr,
      sss_mpf_ee_centavos: sssMpfEe,
      sss_mpf_er_centavos: sssMpfEr,
      sss_ec_er_centavos: sssEcEr,
      philhealth_ee_centavos: phEe,
      philhealth_er_centavos: phEr,
      pagibig_ee_centavos: piEe,
      pagibig_er_centavos: piEr,
      withholding_tax_centavos: wht,
      cash_advance_centavos: cashAdvance,
      loan_deduction_centavos: loanDed,
      thirteenth_month_centavos: thirteenthMonth,
      sil_payout_centavos: silPayout,
      final_backpay_net_centavos: finalBackpayNet,
      is_separating: Boolean(emp.is_separating),
      unused_sil_days: emp.unused_sil_days ?? 0,
      ytd_basic_earned_centavos: ytdBasic,
      net_pay_centavos: netCutoffPay,
      taglish_summary: `Hi ${emp.employee_name}! Gross ${grossPhp}${commission > 0 ? ' (w/ Comm)' : ''}, bawas SSS/PH/HDMF/Tax ${dedPhp}. Net payout: ${netPhp}${emp.is_separating ? ' [Includes Backpay/13th-Mo]' : ''}.`,
      form_2316_summary: {
        gross_compensation_annual_est_centavos: ytdBasic + thirteenthMonth + deMinimis.exempt_centavos * 24,
        non_taxable_deminimis_and_13th_centavos:
          Math.min(9_000_000, thirteenthMonth) + deMinimis.exempt_centavos * 24,
        non_taxable_statutory_centavos: (totalSssEe + phEe + piEe) * 24,
        taxable_compensation_centavos: Math.max(
          0,
          ytdBasic - Math.min(9_000_000, thirteenthMonth) - (totalSssEe + phEe + piEe) * 24,
        ),
      },
    };
  });

  return {
    total_gross_centavos: items.reduce((s, i) => s + i.gross_pay_centavos, 0),
    total_deminimis_exempt_centavos: items.reduce((s, i) => s + i.deminimis_exempt_centavos, 0),
    total_sss_ee_centavos: items.reduce((s, i) => s + i.sss_ee_centavos, 0),
    total_sss_er_centavos: items.reduce((s, i) => s + i.sss_er_centavos, 0),
    total_sss_mpf_centavos: items.reduce((s, i) => s + i.sss_mpf_ee_centavos + i.sss_mpf_er_centavos, 0),
    total_sss_ec_centavos: items.reduce((s, i) => s + i.sss_ec_er_centavos, 0),
    total_philhealth_centavos: items.reduce((s, i) => s + i.philhealth_ee_centavos + i.philhealth_er_centavos, 0),
    total_pagibig_centavos: items.reduce((s, i) => s + i.pagibig_ee_centavos + i.pagibig_er_centavos, 0),
    total_withholding_tax_1601c_centavos: items.reduce((s, i) => s + i.withholding_tax_centavos, 0),
    total_thirteenth_month_centavos: items.reduce((s, i) => s + i.thirteenth_month_centavos, 0),
    total_final_backpay_centavos: items.reduce((s, i) => s + i.final_backpay_net_centavos, 0),
    total_net_payout_centavos: items.reduce((s, i) => s + i.net_pay_centavos + i.thirteenth_month_centavos + i.sil_payout_centavos, 0),
    items,
  };
}

