import { centavosToPesosNumber, formatPhpAscii } from './centavos';
import type { BookkeepingEntryRecord } from './bookkeeping-types';
import type { TaxRegime } from './vat-pnl';
import { diffDaysManila } from '@/lib/time';

export type BirShieldItemKind = 'FORM_2307' | 'CMS_OPEN_CASE' | 'EBIR_PROOF' | 'LGU_RENEWAL';

export const BIR_ATC_EFFECTIVE_BPS: Record<string, { effectiveBps: number; label: string }> = {
  WI640: { effectiveBps: 50, label: 'E-Marketplace 1% on 1/2 Gross (0.50% effective · Individual)' },
  WC640: { effectiveBps: 50, label: 'E-Marketplace 1% on 1/2 Gross (0.50% effective · Corp)' },
  WI158: { effectiveBps: 100, label: 'Purchases of Goods (1.00% · Individual)' },
  WC158: { effectiveBps: 100, label: 'Purchases of Goods (1.00% · Corp)' },
  WI160: { effectiveBps: 200, label: 'Purchases of Services (2.00% · Individual)' },
  WC160: { effectiveBps: 200, label: 'Purchases of Services (2.00% · Corp)' },
  WI157: { effectiveBps: 200, label: 'Contractors / Subcontractors (2.00% · Individual)' },
  WC157: { effectiveBps: 200, label: 'Contractors / Subcontractors (2.00% · Corp)' },
  WI100: { effectiveBps: 500, label: 'Commercial Rent / Lease (5.00% · Individual)' },
  WC100: { effectiveBps: 500, label: 'Commercial Rent / Lease (5.00% · Corp)' },
  WI010: { effectiveBps: 500, label: 'Professional / Talent Fee (5.00% Individual <=3M)' },
  WC010: { effectiveBps: 1000, label: 'Professional / Management Fee (10.00% Corp)' },
};

export interface BirShieldItemInput {
  id?: string;
  item_kind: BirShieldItemKind;
  counterparty_or_agency: string;
  tin: string | null;
  branch_code?: string;
  atc_code: string | null;
  form_code: string | null;
  period_start: string;
  period_end: string;
  income_payment_centavos: number;
  tax_withheld_centavos: number;
  basic_tax_due_centavos: number;
  compromise_override_centavos?: number;
  is_invoicing_lapse?: boolean;
  is_essential_lgu_goods?: boolean;
  billed_lgu_assessment_centavos?: number;
  notes?: string | null;
}

export interface BirShieldComputedItem {
  id: string;
  item_kind: BirShieldItemKind;
  counterparty_or_agency: string;
  tin: string | null;
  branch_code: string;
  atc_code: string | null;
  form_code: string | null;
  period_start: string;
  period_end: string;
  income_payment_centavos: number;
  tax_withheld_centavos: number;
  expected_withheld_centavos: number;
  basic_tax_due_centavos: number;
  surcharge_centavos: number;
  interest_centavos: number;
  compromise_centavos: number;
  total_exposure_centavos: number;
  status_code: string;
  eafs_filename: string | null;
  requires_cpa_handoff: boolean;
  needs_review: boolean;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  include_in_run: boolean;
  notes: string | null;
}

export interface BirShieldDeliverables {
  eopt_taxpayer_tier: 'MICRO' | 'SMALL' | 'MEDIUM_OR_LARGE';
  total_2307_income_base_centavos: number;
  total_2307_credit_claimed_centavos: number;
  total_2307_expected_centavos: number;
  uncollected_2307_estimated_credits_centavos: number;
  missing_2307_candidates: Array<{ merchant: string; gross_centavos: number; estimated_cwt_centavos: number }>;
  cms_cleared_count: number;
  cms_open_count: number;
  cms_total_exposure_centavos: number;
  cpa_handoff_triggered: boolean;
  cpa_handoff_reasons: string[];
  eafs_filenames: {
    itr: string;
    afs: string;
    tax_credits_2307: string;
    other_sawt: string;
  };
  sawt_dat_content: string;
  prefilled_return_summary: {
    form_code: '1701Q' | '2550Q' | '2551Q';
    taxpayer_name: string;
    tin: string;
    period_label: string;
    tax_regime: TaxRegime;
    gross_sales_centavos: number;
    allowable_250k_deduction_centavos: number;
    tax_due_before_2307_centavos: number;
    less_2307_sawt_credits_centavos: number;
    net_tax_payable_centavos: number;
    open_case_exposure_centavos: number;
  };
  lgu_bpls_summary: {
    has_lgu_items: boolean;
    declared_gross_receipts_centavos: number;
    expected_lbt_centavos: number;
    billed_lbt_centavos: number;
    over_assessment_variance_centavos: number;
    required_notarized_docs: string[];
  };
  items: BirShieldComputedItem[];
}

export const BIR_NON_TAX_AGENT_DISCLAIMER =
  'Palod is NOT a BIR-accredited CAS or Tax Agent and does NOT represent taxpayers before the BIR. SAWT/eAFS packs and penalty matrices are working papers only; engage a BIR-accredited CPA immediately upon receiving an eLA, LOA, Subpoena Duces Tecum (SDT), PAN, FAN, or FDDA.';

/**
 * Generates RMC No. 43-2021 BIR eAFS standard filenames (EAFSXXXXXXXXX...TYMMYYYY).
 */
export function buildEafsFilenames(tin: string | null | undefined, periodEnd: string) {
  const digits = (tin ?? '000000000').replace(/\D/g, '').slice(0, 9).padEnd(9, '0');
  const [year = '2026', month = '12'] = periodEnd.split('-');
  const mmyyyy = `${month.padStart(2, '0')}${year}`;
  return {
    itr: `EAFS${digits}ITRTY${mmyyyy}.pdf`,
    afs: `EAFS${digits}AFSTY${mmyyyy}.pdf`,
    tax_credits_2307: `EAFS${digits}TCRTY${mmyyyy}-01.pdf`,
    other_sawt: `EAFS${digits}OTHTY${mmyyyy}.pdf`,
  };
}

/**
 * Deterministic RMO 7-2015 Compromise Penalty Grid for late filing / failure to pay (in centavos).
 * Micro/Small Sec. 113/237/238 invoicing violations receive 50% compromise reduction under RR 6-2024;
 * ordinary late filing/payment (Sec. 255) does NOT receive the 50% compromise reduction.
 */
export function lookupRmo72015CompromiseCentavos(
  basicTaxDueCentavos: number,
  isInvoicingLapse: boolean,
  isMicroOrSmall: boolean,
): number {
  const basePhp = Math.floor(Math.max(0, basicTaxDueCentavos) / 100);
  let baseCompPhp = 1000;
  if (basePhp >= 5_000_000) baseCompPhp = 50_000;
  else if (basePhp >= 1_000_000) baseCompPhp = 25_000;
  else if (basePhp >= 500_000) baseCompPhp = 20_000;
  else if (basePhp >= 100_000) baseCompPhp = 15_000;
  else if (basePhp >= 50_000) baseCompPhp = 10_000;
  else if (basePhp >= 20_000) baseCompPhp = 5_000;
  else if (basePhp >= 5_000) baseCompPhp = 2_000;

  const rawCentavos = baseCompPhp * 100;
  if (isInvoicingLapse && isMicroOrSmall) {
    return Math.round(rawCentavos * 0.5);
  }
  return rawCentavos;
}

/**
 * RA 7160 Sec. 143 Local Business Tax (LBT) Municipality/City baseline bracket estimator.
 */
export function estimateLguBusinessTaxCentavos(
  annualGrossCentavos: number,
  isEssentialCommodities = false,
): number {
  const gross = Math.max(0, Math.trunc(annualGrossCentavos));
  if (gross <= 0) return 0;
  const first400kCap = 40_000_000; // PHP 400,000
  const tier1 = Math.min(gross, first400kCap);
  const tier2 = Math.max(0, gross - first400kCap);
  const fullLbt = Math.round(tier1 * 0.02 + tier2 * 0.01);
  return isEssentialCommodities ? Math.round(fullLbt * 0.5) : fullLbt;
}

function normalizeFormCode(raw: string | null | undefined): string {
  return (raw ?? '')
    .toUpperCase()
    .replace(/^BIR\s+FORM\s+/i, '')
    .replace(/[^A-Z0-9-]/g, '');
}

export function buildSawtDatContent(params: {
  payeeTin: string | null | undefined;
  payeeName: string;
  formCode: string;
  periodEnd: string;
  items2307: readonly BirShieldComputedItem[];
}): string {
  const digits = (params.payeeTin ?? '000000000').replace(/\D/g, '').slice(0, 9).padEnd(9, '0');
  const [y = '2026', m = '12'] = params.periodEnd.split('-');
  const mmYyyy = `${m.padStart(2, '0')}/${y}`;
  const cleanName = params.payeeName.replace(/,/g, ' ').trim().toUpperCase();
  const lines = [
    `HSAWT,H${normalizeFormCode(params.formCode) || '1701Q'},${digits},0000,"${cleanName}","","","",${mmYyyy},000`,
  ];

  let totalIncome = 0;
  let totalWithheld = 0;
  params.items2307.forEach((item, idx) => {
    const payorDigits = (item.tin ?? '000000000').replace(/\D/g, '').slice(0, 9).padEnd(9, '0');
    const payorName = item.counterparty_or_agency.replace(/,/g, ' ').trim().toUpperCase();
    const atc = (item.atc_code ?? 'WI640').toUpperCase();
    const ratePct = ((BIR_ATC_EFFECTIVE_BPS[atc]?.effectiveBps ?? 100) / 100).toFixed(2);
    const incPhp = centavosToPesosNumber(item.income_payment_centavos).toFixed(2);
    const taxPhp = centavosToPesosNumber(item.tax_withheld_centavos).toFixed(2);
    const [, im = m, iy = y] = item.period_end.split('-');
    lines.push(
      `DSAWT,D${normalizeFormCode(params.formCode) || '1701Q'},${idx + 1},${payorDigits},${item.branch_code || '0000'},"${payorName}",${im}/${iy},${atc},${ratePct},${incPhp},${taxPhp}`,
    );
    totalIncome += item.income_payment_centavos;
    totalWithheld += item.tax_withheld_centavos;
  });

  lines.push(
    `CSAWT,C${normalizeFormCode(params.formCode) || '1701Q'},${digits},0000,${mmYyyy},${centavosToPesosNumber(totalIncome).toFixed(2)},${centavosToPesosNumber(totalWithheld).toFixed(2)}`,
  );
  return lines.join('\n');
}

export function computeBirShieldDeliverables(params: {
  businessName: string;
  tin: string | null | undefined;
  taxRegime: TaxRegime;
  ytdGrossSalesCentavos: number;
  periodEnd: string;
  referenceDate?: string;
  items: readonly BirShieldItemInput[];
  bookkeepingEntries?: readonly BookkeepingEntryRecord[];
}): BirShieldDeliverables {
  const refDate = params.referenceDate ?? params.periodEnd;
  const ytdGross = Math.max(0, Math.trunc(params.ytdGrossSalesCentavos));
  const eoptTier: BirShieldDeliverables['eopt_taxpayer_tier'] =
    ytdGross < 300_000_000
      ? 'MICRO'
      : ytdGross < 2_000_000_000
        ? 'SMALL'
        : 'MEDIUM_OR_LARGE';
  const isMicroOrSmall = eoptTier === 'MICRO' || eoptTier === 'SMALL';
  const eafs = buildEafsFilenames(params.tin, params.periodEnd);

  // Collect filed eBIR proofs to cross-clear CMS false positives
  const proofKeys = new Set(
    params.items
      .filter((i) => i.item_kind === 'EBIR_PROOF')
      .map((i) => `${normalizeFormCode(i.form_code)}|${i.period_end.slice(0, 7)}`),
  );

  const seen2307 = new Set<string>();
  const cpaReasons: string[] = [];
  const computed: BirShieldComputedItem[] = [];

  for (let idx = 0; idx < params.items.length; idx++) {
    const item = params.items[idx];
    const normForm = normalizeFormCode(item.form_code);
    const atcUpper = (item.atc_code ?? '').toUpperCase().trim() || null;
    const upperNotes = `${item.counterparty_or_agency} ${item.form_code ?? ''} ${item.notes ?? ''}`.toUpperCase();
    const triggersCpa = /\b(ELA|LOA|SDT|SUBPOENA|PAN|FAN|FDDA)\b/.test(upperNotes);
    if (triggersCpa) {
      cpaReasons.push(
        `Detected "${item.form_code || item.counterparty_or_agency}" — mandatory escalation to a BIR-accredited CPA / Tax Lawyer.`,
      );
    }

    if (item.item_kind === 'FORM_2307') {
      const atcRule = atcUpper ? BIR_ATC_EFFECTIVE_BPS[atcUpper] : undefined;
      const expectedWithheld = atcRule
        ? Math.round((item.income_payment_centavos * atcRule.effectiveBps) / 10000)
        : item.tax_withheld_centavos;
      const diff = Math.abs(expectedWithheld - item.tax_withheld_centavos);
      const mathMismatch = atcRule ? diff > 200 : false;
      const dedupKey = `${item.tin ?? ''}|${item.period_end}|${atcUpper ?? ''}|${item.income_payment_centavos}`;
      const isDup = seen2307.has(dedupKey);
      seen2307.add(dedupKey);

      computed.push({
        id: item.id ?? `bir-item-${idx + 1}`,
        item_kind: 'FORM_2307',
        counterparty_or_agency: item.counterparty_or_agency,
        tin: item.tin,
        branch_code: item.branch_code ?? '0000',
        atc_code: atcUpper,
        form_code: normForm || '2307',
        period_start: item.period_start,
        period_end: item.period_end,
        income_payment_centavos: Math.trunc(item.income_payment_centavos),
        tax_withheld_centavos: Math.trunc(item.tax_withheld_centavos),
        expected_withheld_centavos: expectedWithheld,
        basic_tax_due_centavos: 0,
        surcharge_centavos: 0,
        interest_centavos: 0,
        compromise_centavos: 0,
        total_exposure_centavos: 0,
        status_code: isDup ? 'DUPLICATE_2307' : mathMismatch ? 'ATC_RATE_VARIANCE' : 'VALIDATED_SAWT',
        eafs_filename: eafs.tax_credits_2307,
        requires_cpa_handoff: triggersCpa,
        needs_review: mathMismatch || isDup || !item.tin,
        math_mismatch: mathMismatch,
        duplicate_suspect: isDup,
        include_in_run: !isDup,
        notes: item.notes ?? (mathMismatch ? `Expected ${formatPhpAscii(expectedWithheld)} per ${atcUpper}` : null),
      });
      continue;
    }

    if (item.item_kind === 'EBIR_PROOF') {
      computed.push({
        id: item.id ?? `bir-item-${idx + 1}`,
        item_kind: 'EBIR_PROOF',
        counterparty_or_agency: item.counterparty_or_agency,
        tin: item.tin,
        branch_code: item.branch_code ?? '0000',
        atc_code: null,
        form_code: normForm || 'EBIR',
        period_start: item.period_start,
        period_end: item.period_end,
        income_payment_centavos: 0,
        tax_withheld_centavos: 0,
        expected_withheld_centavos: 0,
        basic_tax_due_centavos: 0,
        surcharge_centavos: 0,
        interest_centavos: 0,
        compromise_centavos: 0,
        total_exposure_centavos: 0,
        status_code: 'PROOF_ATTACHED',
        eafs_filename: eafs.other_sawt,
        requires_cpa_handoff: false,
        needs_review: false,
        math_mismatch: false,
        duplicate_suspect: false,
        include_in_run: true,
        notes: item.notes ?? 'eBIRForms confirmation receipt archived for CMS clearing.',
      });
      continue;
    }

    if (item.item_kind === 'LGU_RENEWAL') {
      const expectedLbt = estimateLguBusinessTaxCentavos(
        item.income_payment_centavos,
        Boolean(item.is_essential_lgu_goods),
      );
      const billed = Math.trunc(item.billed_lgu_assessment_centavos ?? item.basic_tax_due_centavos);
      const variance = Math.max(0, billed - expectedLbt);
      computed.push({
        id: item.id ?? `bir-item-${idx + 1}`,
        item_kind: 'LGU_RENEWAL',
        counterparty_or_agency: item.counterparty_or_agency,
        tin: item.tin,
        branch_code: item.branch_code ?? '0000',
        atc_code: null,
        form_code: normForm || 'BPLS-LBT',
        period_start: item.period_start,
        period_end: item.period_end,
        income_payment_centavos: Math.trunc(item.income_payment_centavos),
        tax_withheld_centavos: 0,
        expected_withheld_centavos: expectedLbt,
        basic_tax_due_centavos: expectedLbt,
        surcharge_centavos: 0,
        interest_centavos: 0,
        compromise_centavos: 0,
        total_exposure_centavos: billed || expectedLbt,
        status_code: variance > 50_000 ? 'OVER_ASSESSMENT_FLAGGED' : 'LBT_VERIFIED',
        eafs_filename: null,
        requires_cpa_handoff: variance > 500_000,
        needs_review: variance > 50_000,
        math_mismatch: false,
        duplicate_suspect: false,
        include_in_run: true,
        notes:
          item.notes ??
          (variance > 0
            ? `City Hall assessment exceeds RA 7160 baseline by ${formatPhpAscii(variance)} — bring FS/1701Q proof.`
            : 'LBT assessment aligns with RA 7160 Sec. 143.'),
      });
      continue;
    }

    // CMS_OPEN_CASE -> Check eBIR proof clearance first, then apply RA 11976 / RR 6-2024 reduced penalty math
    const cleared = proofKeys.has(`${normForm}|${item.period_end.slice(0, 7)}`);
    const basicDue = cleared ? 0 : Math.max(0, Math.trunc(item.basic_tax_due_centavos));
    const daysLate = cleared ? 0 : Math.max(1, diffDaysManila(item.period_end, refDate));
    const surchargeRate = isMicroOrSmall ? 0.10 : 0.25;
    const interestRate = isMicroOrSmall ? 0.06 : 0.12;
    const surcharge = cleared ? 0 : Math.round(basicDue * surchargeRate);
    const interest = cleared ? 0 : Math.round((basicDue * interestRate * daysLate) / 365);
    const isInfoOnly = basicDue === 0 && !cleared;
    const compromise = cleared
      ? 0
      : isInfoOnly
        ? isMicroOrSmall
          ? 50_000 // PHP 500 Sec. 250 info return penalty (Micro/Small EOPT)
          : 100_000
        : (item.compromise_override_centavos ??
            lookupRmo72015CompromiseCentavos(basicDue, Boolean(item.is_invoicing_lapse), isMicroOrSmall));
    const totalExposure = basicDue + surcharge + interest + compromise;

    computed.push({
      id: item.id ?? `bir-item-${idx + 1}`,
      item_kind: 'CMS_OPEN_CASE',
      counterparty_or_agency: item.counterparty_or_agency,
      tin: item.tin,
      branch_code: item.branch_code ?? '0000',
      atc_code: null,
      form_code: normForm || '1701Q',
      period_start: item.period_start,
      period_end: item.period_end,
      income_payment_centavos: 0,
      tax_withheld_centavos: 0,
      expected_withheld_centavos: 0,
      basic_tax_due_centavos: basicDue,
      surcharge_centavos: surcharge,
      interest_centavos: interest,
      compromise_centavos: compromise,
      total_exposure_centavos: totalExposure,
      status_code: cleared ? 'CLEARED_BY_PROOF' : triggersCpa ? 'ESCALATE_TO_CPA' : 'OPEN_CASE_BUDGETED',
      eafs_filename: eafs.other_sawt,
      requires_cpa_handoff: triggersCpa,
      needs_review: !cleared,
      math_mismatch: false,
      duplicate_suspect: false,
      include_in_run: true,
      notes:
        item.notes ??
        (cleared
          ? 'Matched uploaded eBIRForms confirmation — present proof to RDO for PHP 0 clearance.'
          : isMicroOrSmall
            ? `EOPT RR 6-2024 ${eoptTier} rate applied (10% surcharge + 6% p.a. interest).`
            : 'Standard NIRC 25% surcharge + 12% p.a. interest applied.'),
    });
  }

  const valid2307 = computed.filter((i) => i.item_kind === 'FORM_2307' && i.include_in_run);
  const total2307Income = valid2307.reduce((s, i) => s + i.income_payment_centavos, 0);
  const total2307Claimed = valid2307.reduce((s, i) => s + i.tax_withheld_centavos, 0);
  const total2307Expected = valid2307.reduce((s, i) => s + i.expected_withheld_centavos, 0);

  // Detect marketplace/corporate sales in Resibo without matching 2307 certificates
  const seenPayorNames = new Set(valid2307.map((i) => i.counterparty_or_agency.toLowerCase()));
  const missing2307: Array<{ merchant: string; gross_centavos: number; estimated_cwt_centavos: number }> = [];
  for (const e of params.bookkeepingEntries ?? []) {
    if (e.include_in_books && e.flow_direction === 'INCOMING' && e.document_category === 'MARKETPLACE_PAYOUT') {
      const mLower = e.merchant_or_counterparty.toLowerCase();
      if (!seenPayorNames.has(mLower) && e.gross_centavos > 0) {
        missing2307.push({
          merchant: e.merchant_or_counterparty,
          gross_centavos: e.gross_centavos,
          estimated_cwt_centavos: Math.round(e.gross_centavos * 0.005),
        });
      }
    }
  }

  const cmsItems = computed.filter((i) => i.item_kind === 'CMS_OPEN_CASE');
  const cmsCleared = cmsItems.filter((i) => i.status_code === 'CLEARED_BY_PROOF').length;
  const cmsOpen = cmsItems.length - cmsCleared;
  const cmsExposure = cmsItems.reduce((s, i) => s + i.total_exposure_centavos, 0);

  const lguItems = computed.filter((i) => i.item_kind === 'LGU_RENEWAL');
  const declaredLguGross = lguItems.reduce((s, i) => s + i.income_payment_centavos, 0);
  const expectedLguTotal = lguItems.reduce((s, i) => s + i.expected_withheld_centavos, 0);
  const billedLguTotal = lguItems.reduce((s, i) => s + i.total_exposure_centavos, 0);

  // Pre-fill main return working copy
  const periodSales = Math.max(
    total2307Income,
    (params.bookkeepingEntries ?? [])
      .filter((e) => e.include_in_books && e.flow_direction === 'INCOMING' && (e.coa_code === '4010' || e.coa_code === '4020'))
      .reduce((s, e) => s + e.gross_centavos, 0),
  );
  const formCode: '1701Q' | '2550Q' | '2551Q' =
    params.taxRegime === 'VAT_12' ? '2550Q' : params.taxRegime === 'NON_VAT_8' ? '1701Q' : '2551Q';
  const allow250k = params.taxRegime === 'NON_VAT_8' ? Math.min(periodSales, 25_000_000) : 0;
  const taxDueBefore2307 =
    params.taxRegime === 'VAT_12'
      ? Math.round((periodSales * 12) / 112)
      : params.taxRegime === 'NON_VAT_8'
        ? Math.round(Math.max(0, periodSales - allow250k) * 0.08)
        : Math.round(periodSales * 0.03);
  const netPayable = Math.max(0, taxDueBefore2307 - total2307Claimed);

  return {
    eopt_taxpayer_tier: eoptTier,
    total_2307_income_base_centavos: total2307Income,
    total_2307_credit_claimed_centavos: total2307Claimed,
    total_2307_expected_centavos: total2307Expected,
    uncollected_2307_estimated_credits_centavos: missing2307.reduce((s, m) => s + m.estimated_cwt_centavos, 0),
    missing_2307_candidates: missing2307,
    cms_cleared_count: cmsCleared,
    cms_open_count: cmsOpen,
    cms_total_exposure_centavos: cmsExposure,
    cpa_handoff_triggered: cpaReasons.length > 0,
    cpa_handoff_reasons: Array.from(new Set(cpaReasons)),
    eafs_filenames: eafs,
    sawt_dat_content: buildSawtDatContent({
      payeeTin: params.tin,
      payeeName: params.businessName,
      formCode,
      periodEnd: params.periodEnd,
      items2307: valid2307,
    }),
    prefilled_return_summary: {
      form_code: formCode,
      taxpayer_name: params.businessName,
      tin: params.tin ?? '000-000-000-000',
      period_label: `Period ending ${params.periodEnd}`,
      tax_regime: params.taxRegime,
      gross_sales_centavos: periodSales,
      allowable_250k_deduction_centavos: allow250k,
      tax_due_before_2307_centavos: taxDueBefore2307,
      less_2307_sawt_credits_centavos: total2307Claimed,
      net_tax_payable_centavos: netPayable,
      open_case_exposure_centavos: cmsExposure,
    },
    lgu_bpls_summary: {
      has_lgu_items: lguItems.length > 0,
      declared_gross_receipts_centavos: declaredLguGross,
      expected_lbt_centavos: expectedLguTotal,
      billed_lbt_centavos: billedLguTotal,
      over_assessment_variance_centavos: Math.max(0, billedLguTotal - expectedLguTotal),
      required_notarized_docs: [
        'Affidavit of Annual Gross Sales / No Operation (Blank Jurat)',
        'Corporate Secretary Certificate / SPA for City Hall Liaison',
        'BFP Fire Safety Inspection + Sanitary Permit Renewal Checklist',
      ],
    },
    items: computed,
  };
}
