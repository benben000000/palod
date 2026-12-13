import { sumCentavos } from './centavos';

export type TaxRegime = 'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE';
export type VatClassification = 'VATABLE' | 'VAT_EXEMPT' | 'ZERO_RATED' | 'NON_VAT_RECEIPT';

export interface ReceiptMathInput {
  id?: string;
  merchant_name: string;
  tin: string | null;
  or_si_number: string | null;
  transaction_date: string;
  bir_category: string;
  vat_classification: VatClassification;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  include_in_pnl?: boolean;
}

export interface BankTxInput {
  id: string;
  transaction_date: string;
  description: string;
  reference_no: string | null;
  debit_centavos: number;
  credit_centavos: number;
  running_balance_centavos?: number | null;
}

export interface PnlSummary {
  gross_revenue_centavos: number;
  total_expenses_centavos: number;
  cost_of_goods_centavos: number;
  operating_expenses_centavos: number;
  net_income_centavos: number;
  output_vat_centavos: number;
  claimable_input_vat_centavos: number;
  net_vat_payable_centavos: number;
  estimated_income_tax_centavos: number;
  estimated_percentage_tax_centavos: number;
  category_totals_centavos: Record<string, number>;
  disclaimer: string;
}

export const NON_VAT_8_EXEMPTION_CENTAVOS = 25_000_000; // PHP 250,000.00
export const VAT_REGISTRATION_THRESHOLD_CENTAVOS = 300_000_000; // PHP 3,000,000.00

export type Ra11976ClassificationKind =
  | 'INVOICE'
  | 'SUPPLEMENTARY_RECEIPT'
  | 'POS_Z_READING'
  | 'SETTLEMENT_STATEMENT'
  | 'BANK_STATEMENT'
  | 'PAYROLL_RECORD'
  | 'ASSET_INVENTORY_RECORD'
  | 'PRIOR_TAX_FILING';

export interface Ra11976DocumentClassification {
  ra11976_doc_class: Ra11976ClassificationKind;
  is_primary_vat_document: boolean;
  is_supplementary_receipt: boolean;
  note: string;
}

/**
 * Classifies a Philippine bookkeeping document under RA 11976 (Ease of Paying Taxes Act).
 * Under RA 11976, Sales/Service Invoices are the primary document for goods & services and
 * Input/Output VAT claims, while Official/Collection/Acknowledgement Receipts are supplementary
 * proof of payment/collection.
 */
export function classifyRa11976Document(
  categoryOrDocType: string,
  documentNumber?: string | null,
  explicitClass?: string | null,
): Ra11976DocumentClassification {
  const explicit = (explicitClass ?? '').toUpperCase().trim();
  const cat = categoryOrDocType.toUpperCase().trim();
  const docNo = (documentNumber ?? '').toUpperCase().trim();

  if (
    explicit === 'INVOICE' ||
    explicit === 'PRIMARY_INVOICE' ||
    cat === 'SALES_SERVICE_INVOICE' ||
    cat === 'SUPPLIER_BILL_INVOICE' ||
    cat === 'UTILITY_RENT_TELECOM'
  ) {
    if (explicit === 'SUPPLEMENTARY_RECEIPT') {
      return {
        ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
        is_primary_vat_document: false,
        is_supplementary_receipt: true,
        note: 'Marked as supplementary receipt; under RA 11976 a Sales/Service Invoice is required for Input VAT claims.',
      };
    }
    return {
      ra11976_doc_class: 'INVOICE',
      is_primary_vat_document: true,
      is_supplementary_receipt: false,
      note: 'RA 11976 primary Invoice valid for revenue/expense recognition and VAT substantiation.',
    };
  }

  if (
    explicit === 'SUPPLEMENTARY_RECEIPT' ||
    cat === 'OFFICIAL_COLLECTION_RECEIPT' ||
    (cat === 'EXPENSE_RECEIPT' && /^(OR|CR|AR)[-\s#]/i.test(docNo))
  ) {
    return {
      ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
      is_primary_vat_document: false,
      is_supplementary_receipt: true,
      note: 'Supplementary receipt under RA 11976 (proof of payment/collection; not standalone primary Input VAT proof).',
    };
  }

  if (cat === 'EXPENSE_RECEIPT') {
    return {
      ra11976_doc_class: 'INVOICE',
      is_primary_vat_document: true,
      is_supplementary_receipt: false,
      note: 'Retail / tape Sales Invoice compliant with RA 11976 primary expense substantiation.',
    };
  }

  if (cat === 'POS_Z_READING' || explicit === 'POS_Z_READING') {
    return {
      ra11976_doc_class: 'POS_Z_READING',
      is_primary_vat_document: true,
      is_supplementary_receipt: false,
      note: 'BIR-accredited POS Z-Reading summary.',
    };
  }

  if (cat === 'MARKETPLACE_PAYOUT' || explicit === 'SETTLEMENT_STATEMENT') {
    return {
      ra11976_doc_class: 'SETTLEMENT_STATEMENT',
      is_primary_vat_document: false,
      is_supplementary_receipt: false,
      note: 'Marketplace settlement statement detailing gross sales, fees, and net payout.',
    };
  }

  if (cat === 'PAYROLL_STATUTORY_PROOF' || explicit === 'PAYROLL_RECORD') {
    return {
      ra11976_doc_class: 'PAYROLL_RECORD',
      is_primary_vat_document: false,
      is_supplementary_receipt: false,
      note: 'Payroll & statutory remittance proof (not subject to VAT).',
    };
  }

  if (cat === 'BANK_EWALLET_STATEMENT' || explicit === 'BANK_STATEMENT') {
    return {
      ra11976_doc_class: 'BANK_STATEMENT',
      is_primary_vat_document: false,
      is_supplementary_receipt: false,
      note: 'Treasury bank / e-wallet statement for cash reconciliation.',
    };
  }

  if (cat === 'INVENTORY_FIXED_ASSET' || explicit === 'ASSET_INVENTORY_RECORD') {
    return {
      ra11976_doc_class: 'ASSET_INVENTORY_RECORD',
      is_primary_vat_document: true,
      is_supplementary_receipt: false,
      note: 'Inventory / fixed asset valuation or acquisition record.',
    };
  }

  return {
    ra11976_doc_class: 'PRIOR_TAX_FILING',
    is_primary_vat_document: false,
    is_supplementary_receipt: false,
    note: 'Prior-period tax filing or carried-forward opening balance record.',
  };
}

function safeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const t = Math.trunc(value);
  return t === 0 ? 0 : t;
}

/**
 * Computes annual Philippine TRAIN Law (2023+) individual graduated income tax in integer centavos.
 */
export function computeGraduatedIncomeTaxAnnual(netTaxableIncomeCentavos: number): number {
  const income = Math.max(0, safeInt(netTaxableIncomeCentavos));
  if (income <= 25_000_000) return 0;
  if (income <= 40_000_000) {
    return Math.round((income - 25_000_000) * 0.15);
  }
  if (income <= 80_000_000) {
    return 2_250_000 + Math.round((income - 40_000_000) * 0.2);
  }
  if (income <= 200_000_000) {
    return 10_250_000 + Math.round((income - 80_000_000) * 0.25);
  }
  if (income <= 800_000_000) {
    return 40_250_000 + Math.round((income - 200_000_000) * 0.3);
  }
  return 220_250_000 + Math.round((income - 800_000_000) * 0.35);
}

export interface VatThresholdEvaluation {
  vat_threshold_centavos: number;
  prior_ytd_gross_sales_centavos: number;
  period_gross_sales_centavos: number;
  cumulative_ytd_gross_sales_centavos: number;
  remaining_before_threshold_centavos: number;
  utilization_pct: number;
  vat_threshold_alert: boolean;
  status: 'VAT_REGISTERED' | 'WITHIN_NON_VAT' | 'APPROACHING_80_PCT' | 'EXCEEDED_MANDATORY_VAT';
}

export function evaluateVatThreshold(
  priorYtdGrossCentavos: number,
  periodGrossCentavos: number,
  taxRegime: TaxRegime,
): VatThresholdEvaluation {
  const prior = Math.max(0, safeInt(priorYtdGrossCentavos));
  const period = Math.max(0, safeInt(periodGrossCentavos));
  const cumulative = prior + period;
  const remaining = Math.max(0, VAT_REGISTRATION_THRESHOLD_CENTAVOS - cumulative);
  const utilizationPct = Math.round((cumulative * 10_000) / VAT_REGISTRATION_THRESHOLD_CENTAVOS) / 100;

  if (taxRegime === 'VAT_12') {
    return {
      vat_threshold_centavos: VAT_REGISTRATION_THRESHOLD_CENTAVOS,
      prior_ytd_gross_sales_centavos: prior,
      period_gross_sales_centavos: period,
      cumulative_ytd_gross_sales_centavos: cumulative,
      remaining_before_threshold_centavos: remaining,
      utilization_pct: utilizationPct,
      vat_threshold_alert: false,
      status: 'VAT_REGISTERED',
    };
  }

  const exceeded = cumulative >= VAT_REGISTRATION_THRESHOLD_CENTAVOS;
  const approaching = !exceeded && utilizationPct >= 80;
  return {
    vat_threshold_centavos: VAT_REGISTRATION_THRESHOLD_CENTAVOS,
    prior_ytd_gross_sales_centavos: prior,
    period_gross_sales_centavos: period,
    cumulative_ytd_gross_sales_centavos: cumulative,
    remaining_before_threshold_centavos: remaining,
    utilization_pct: utilizationPct,
    vat_threshold_alert: exceeded,
    status: exceeded
      ? 'EXCEEDED_MANDATORY_VAT'
      : approaching
        ? 'APPROACHING_80_PCT'
        : 'WITHIN_NON_VAT',
  };
}

export function splitInclusiveVat(grossCentavos: number): { vatable_sales_centavos: number; vat_amount_centavos: number } {
  const gross = safeInt(grossCentavos);
  const vatable = Math.round((gross * 100) / 112);
  const vat = gross - vatable;
  return { vatable_sales_centavos: vatable, vat_amount_centavos: vat };
}

export function validateReceiptMath(row: Pick<
  ReceiptMathInput,
  'gross_centavos' | 'vatable_sales_centavos' | 'vat_amount_centavos' | 'vat_exempt_centavos' | 'zero_rated_centavos'
>): { math_mismatch: boolean; delta_centavos: number } {
  const parts =
    safeInt(row.vatable_sales_centavos) +
    safeInt(row.vat_amount_centavos) +
    safeInt(row.vat_exempt_centavos) +
    safeInt(row.zero_rated_centavos);
  const delta = Math.abs(parts - safeInt(row.gross_centavos));
  return { math_mismatch: delta > 1, delta_centavos: delta };
}

export function buildReceiptFingerprint(row: Pick<ReceiptMathInput, 'tin' | 'or_si_number' | 'transaction_date' | 'gross_centavos'>): string | null {
  if (!row.tin || !row.or_si_number) return null;
  return `${row.tin.trim()}|${row.or_si_number.trim().toUpperCase()}|${row.transaction_date}|${Math.trunc(row.gross_centavos)}`;
}

export function markDuplicateReceipts<T extends ReceiptMathInput>(
  existingReceipts: readonly ReceiptMathInput[],
  incomingReceipts: readonly T[],
): Array<T & { duplicate_suspect: boolean; include_in_pnl: boolean }> {
  const seen = new Set<string>();
  for (const r of existingReceipts) {
    const fp = buildReceiptFingerprint(r);
    if (fp) seen.add(fp);
  }
  return incomingReceipts.map((row) => {
    const fp = buildReceiptFingerprint(row);
    const isDup = fp !== null && seen.has(fp);
    if (fp) seen.add(fp);
    return {
      ...row,
      duplicate_suspect: isDup,
      include_in_pnl: isDup ? false : (row.include_in_pnl ?? true),
    };
  });
}

function dayDiffAbs(dateA: string, dateB: string): number {
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  return Math.abs(Math.round((a - b) / 86_400_000));
}

export function matchBankTransactionsToReceipts<T extends BankTxInput>(
  transactions: readonly T[],
  receipts: readonly (ReceiptMathInput & { id: string })[],
): Array<T & { match_status: 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT'; matched_receipt_id: string | null }> {
  const usedReceiptIds = new Set<string>();

  return transactions.map((tx) => {
    if (tx.credit_centavos > 0 && tx.debit_centavos === 0) {
      return { ...tx, match_status: 'UNMATCHED_DEPOSIT', matched_receipt_id: null };
    }
    const candidate = receipts.find((r) => {
      if (usedReceiptIds.has(r.id)) return false;
      const exactAmount = Math.trunc(r.gross_centavos) === Math.trunc(tx.debit_centavos);
      const refMatch = Boolean(tx.reference_no && r.or_si_number && tx.reference_no.includes(r.or_si_number));
      const withinWindow = dayDiffAbs(tx.transaction_date, r.transaction_date) <= 3;
      return (exactAmount && withinWindow) || (exactAmount && refMatch);
    });
    if (candidate) {
      usedReceiptIds.add(candidate.id);
      return { ...tx, match_status: 'MATCHED_RECEIPT', matched_receipt_id: candidate.id };
    }
    return { ...tx, match_status: 'UNMATCHED_EXPENSE', matched_receipt_id: null };
  });
}

export function computePnlSummary(
  receipts: readonly ReceiptMathInput[],
  grossRevenueCentavos: number,
  taxRegime: TaxRegime,
): PnlSummary {
  const activeReceipts = receipts.filter((r) => r.include_in_pnl !== false);
  const categoryTotals: Record<string, number> = {};
  let cogs = 0;
  let opex = 0;
  let inputVat = 0;

  for (const r of activeReceipts) {
    const gross = Math.trunc(r.gross_centavos);
    categoryTotals[r.bir_category] = (categoryTotals[r.bir_category] ?? 0) + gross;
    if (r.bir_category === 'COST_OF_GOODS') {
      cogs += gross;
    } else {
      opex += gross;
    }
    if (r.vat_classification === 'VATABLE') {
      inputVat += Math.trunc(r.vat_amount_centavos);
    }
  }

  const totalExpenses = sumCentavos([cogs, opex]);
  const grossRevenue = Math.trunc(grossRevenueCentavos);
  const netIncome = grossRevenue - totalExpenses;

  let outputVat = 0;
  let claimableInputVat = 0;
  let netVatPayable = 0;
  let estimatedIncomeTax = 0;
  let estimatedPercentageTax = 0;

  if (taxRegime === 'VAT_12') {
    const split = splitInclusiveVat(grossRevenue);
    outputVat = split.vat_amount_centavos;
    claimableInputVat = inputVat;
    netVatPayable = Math.max(0, outputVat - claimableInputVat);
  } else if (taxRegime === 'NON_VAT_8') {
    const excess = Math.max(0, grossRevenue - NON_VAT_8_EXEMPTION_CENTAVOS);
    estimatedIncomeTax = Math.round(excess * 0.08);
  } else {
    estimatedPercentageTax = Math.round(grossRevenue * 0.03);
  }

  return {
    gross_revenue_centavos: grossRevenue,
    total_expenses_centavos: totalExpenses,
    cost_of_goods_centavos: cogs,
    operating_expenses_centavos: opex,
    net_income_centavos: netIncome,
    output_vat_centavos: outputVat,
    claimable_input_vat_centavos: claimableInputVat,
    net_vat_payable_centavos: netVatPayable,
    estimated_income_tax_centavos: estimatedIncomeTax,
    estimated_percentage_tax_centavos: estimatedPercentageTax,
    category_totals_centavos: categoryTotals,
    disclaimer:
      'Generated by Tingi as a bookkeeping & draft calculation aid. Not a certified CPA audit, BIR tax return, or formal legal opinion.',
  };
}
