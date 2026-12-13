import { describe, expect, it } from 'vitest';
import { sumCentavos } from '@/lib/engines/centavos';
import { toSanitizedCsv, sanitizeSpreadsheetCell } from '@/lib/engines/export-sanitizer';
import {
  computeMonthlyPagIbig,
  computeMonthlyPhilHealth,
  computePhilippinesPayroll,
  parseShiftMinutes,
} from '@/lib/engines/ph-payroll';
import {
  computePnlSummary,
  markDuplicateReceipts,
  validateReceiptMath,
} from '@/lib/engines/vat-pnl';

describe('Tier 1 — Deterministic Domain Engines (ENG-01 .. ENG-10)', () => {
  it('ENG-01: Sums 200 receipt items of ₱123.45 (12345 centavos) with zero float drift', () => {
    const items = Array.from({ length: 200 }, () => 12345);
    expect(sumCentavos(items)).toBe(2_469_000);
  });

  it('ENG-02 & ENG-03: validateReceiptMath passes exact splits and flags ₱10.00 discrepancy', () => {
    expect(
      validateReceiptMath({
        gross_centavos: 11200,
        vatable_sales_centavos: 10000,
        vat_amount_centavos: 1200,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      }),
    ).toEqual({ math_mismatch: false, delta_centavos: 0 });

    expect(
      validateReceiptMath({
        gross_centavos: 56000,
        vatable_sales_centavos: 50000,
        vat_amount_centavos: 5000,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      }),
    ).toEqual({ math_mismatch: true, delta_centavos: 1000 });
  });

  it('ENG-04: markDuplicateReceipts flags identical (tin, or_si_number, date, gross)', () => {
    const first = {
      merchant_name: 'SM Supermarket',
      tin: '000-123-456-000',
      or_si_number: 'SI-9001',
      transaction_date: '2026-11-28',
      bir_category: 'SUPPLIES',
      vat_classification: 'VATABLE' as const,
      gross_centavos: 11200,
      vatable_sales_centavos: 10000,
      vat_amount_centavos: 1200,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    };
    const tagged = markDuplicateReceipts([first], [{ ...first }]);
    expect(tagged[0].duplicate_suspect).toBe(true);
    expect(tagged[0].include_in_pnl).toBe(false);
  });

  it('ENG-05: NON_VAT_8 taxes only excess over ₱250,000 (25_000_000 centavos)', () => {
    const pnl = computePnlSummary([], 30_000_000, 'NON_VAT_8');
    expect(pnl.estimated_income_tax_centavos).toBe(400_000); // 8% of ₱50,000 = ₱4,000.00
  });

  it('ENG-06: Overnight DTR (22:00 -> 06:00, break 0) yields 480 worked & 480 night_diff minutes', () => {
    const res = parseShiftMinutes('22:00', '06:00', 0);
    expect(res.worked_minutes).toBe(480);
    expect(res.night_diff_minutes).toBe(480);
    expect(res.needs_review).toBe(false);
  });

  it('ENG-07: Missing time_out sets needs_review=true and blocks computePhilippinesPayroll', () => {
    const dtr = parseShiftMinutes('08:00', null, 60);
    expect(dtr.needs_review).toBe(true);
    expect(() =>
      computePhilippinesPayroll(
        [
          {
            employee_name: 'Juan Dela Cruz',
            daily_rate_centavos: 64500,
            is_minimum_wage_earner: true,
            apply_statutory_deductions: true,
          },
        ],
        [
          {
            employee_name_raw: 'Juan Dela Cruz',
            work_date: '2026-11-15',
            day_type: 'REGULAR',
            ...dtr,
          },
        ],
        'HALF_ON_15TH_30TH',
      ),
    ).toThrow('UNRESOLVED_DTR_FLAGS');
  });

  it('ENG-08 & ENG-09: PhilHealth/Pag-IBIG caps & MWE withholding tax exemption', () => {
    const phHigh = computeMonthlyPhilHealth(12_000_000); // ₱120k -> capped ₱100k -> ₱2,500 EE
    expect(phHigh.ee_centavos).toBe(250_000);
    const piHigh = computeMonthlyPagIbig(12_000_000); // capped ₱10k -> ₱200 EE
    expect(piHigh.ee_centavos).toBe(20_000);

    const payroll = computePhilippinesPayroll(
      [
        {
          employee_name: 'Maria Santos',
          daily_rate_centavos: 64500,
          is_minimum_wage_earner: true,
          apply_statutory_deductions: true,
        },
      ],
      [
        {
          employee_name_raw: 'Maria Santos',
          work_date: '2026-11-15',
          day_type: 'REGULAR',
          worked_minutes: 540, // 8h + 1h OT
          night_diff_minutes: 60,
          overtime_minutes: 60,
          late_minutes: 0,
          needs_review: false,
        },
      ],
      'HALF_ON_15TH_30TH',
    );
    expect(payroll[0].withholding_tax_centavos).toBe(0);
    expect(payroll[0].overtime_pay_centavos).toBeGreaterThan(0);
    expect(payroll[0].net_pay_centavos).toBeGreaterThan(0);
  });

  it('ENG-10: sanitizeSpreadsheetCell & toSanitizedCsv neutralize formula injection payloads', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(sanitizeSpreadsheetCell('+CMD')).toBe("'+CMD");
    expect(sanitizeSpreadsheetCell('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetCell('@evil')).toBe("'@evil");
    expect(sanitizeSpreadsheetCell('\tcalc')).toBe("'\tcalc");
    expect(sanitizeSpreadsheetCell('Normal Store')).toBe('Normal Store');

    const csv = toSanitizedCsv(['Merchant', 'Amount'], [['=HYPERLINK("http://evil.com")', 100]]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.com"")"`);
  });
});
