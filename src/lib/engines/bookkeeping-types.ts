import type { TaxRegime, VatClassification } from './vat-pnl';

export type DocumentCategoryCode =
  | 'SALES_SERVICE_INVOICE'
  | 'OFFICIAL_COLLECTION_RECEIPT'
  | 'POS_Z_READING'
  | 'MARKETPLACE_PAYOUT'
  | 'SUPPLIER_BILL_INVOICE'
  | 'EXPENSE_RECEIPT'
  | 'UTILITY_RENT_TELECOM'
  | 'PAYROLL_STATUTORY_PROOF'
  | 'BANK_EWALLET_STATEMENT'
  | 'INVENTORY_FIXED_ASSET'
  | 'PRIOR_TAX_OPENING_BALANCE';

export type FlowDirection = 'INCOMING' | 'OUTGOING' | 'TREASURY' | 'PRIOR';

export type Ra11976DocClass =
  | 'INVOICE'
  | 'SUPPLEMENTARY_RECEIPT'
  | 'POS_Z_READING'
  | 'SETTLEMENT_STATEMENT'
  | 'BANK_STATEMENT'
  | 'PAYROLL_RECORD'
  | 'ASSET_INVENTORY_RECORD'
  | 'PRIOR_TAX_FILING';

export type PaymentChannel = 'CASH' | 'BANK' | 'EWALLET' | 'AR' | 'AP' | 'NON_CASH';

export type EntryProvenance =
  | 'OCR_VERIFIED'
  | 'CSV_IMPORTED'
  | 'USER_EDITED'
  | 'INFORMAL_PALENGKE_CASH';

export type CoaCode =
  | '1010'
  | '1020'
  | '1030'
  | '1100'
  | '1200'
  | '1300'
  | '1400'
  | '1500'
  | '1510'
  | '2010'
  | '2100'
  | '2200'
  | '2300'
  | '2310'
  | '3010'
  | '3020'
  | '4010'
  | '4020'
  | '4090'
  | '5010'
  | '6010'
  | '6020'
  | '6030'
  | '6040'
  | '6050'
  | '6060'
  | '6070'
  | '6080'
  | '6090'
  | '7010';

export type CoaAccountType =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'REVENUE'
  | 'COGS'
  | 'OPEX'
  | 'TAX_EXPENSE';

export type NormalBalance = 'DEBIT' | 'CREDIT';

export interface CoaAccountDefinition {
  code: CoaCode;
  name: string;
  account_type: CoaAccountType;
  normal_balance: NormalBalance;
  is_contra?: boolean;
}

export const CHART_OF_ACCOUNTS: Record<CoaCode, CoaAccountDefinition> = {
  '1010': { code: '1010', name: 'Cash on Hand', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1020': { code: '1020', name: 'Cash in Bank', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1030': { code: '1030', name: 'E-Wallet (GCash / Maya)', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1100': { code: '1100', name: 'Accounts Receivable', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1200': { code: '1200', name: 'Merchandise Inventory', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1300': { code: '1300', name: 'Input VAT Claimable', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1400': { code: '1400', name: 'Creditable Withholding Tax', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1500': { code: '1500', name: 'Property & Equipment', account_type: 'ASSET', normal_balance: 'DEBIT' },
  '1510': {
    code: '1510',
    name: 'Accumulated Depreciation',
    account_type: 'ASSET',
    normal_balance: 'CREDIT',
    is_contra: true,
  },
  '2010': { code: '2010', name: 'Accounts Payable', account_type: 'LIABILITY', normal_balance: 'CREDIT' },
  '2100': { code: '2100', name: 'Output VAT Payable', account_type: 'LIABILITY', normal_balance: 'CREDIT' },
  '2200': { code: '2200', name: 'Income / Percentage Tax Payable', account_type: 'LIABILITY', normal_balance: 'CREDIT' },
  '2300': { code: '2300', name: 'Statutory Contributions Payable', account_type: 'LIABILITY', normal_balance: 'CREDIT' },
  '2310': { code: '2310', name: 'Withholding Tax Payable', account_type: 'LIABILITY', normal_balance: 'CREDIT' },
  '3010': { code: '3010', name: "Owner's Capital", account_type: 'EQUITY', normal_balance: 'CREDIT' },
  '3020': {
    code: '3020',
    name: 'Retained Earnings / Opening Balance Equity',
    account_type: 'EQUITY',
    normal_balance: 'CREDIT',
  },
  '4010': { code: '4010', name: 'Sales / Service Revenue', account_type: 'REVENUE', normal_balance: 'CREDIT' },
  '4020': { code: '4020', name: 'Marketplace Sales Revenue', account_type: 'REVENUE', normal_balance: 'CREDIT' },
  '4090': {
    code: '4090',
    name: 'Sales Discounts & Allowances',
    account_type: 'REVENUE',
    normal_balance: 'DEBIT',
    is_contra: true,
  },
  '5010': { code: '5010', name: 'Cost of Goods Sold', account_type: 'COGS', normal_balance: 'DEBIT' },
  '6010': { code: '6010', name: 'Rent & Lease', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6020': { code: '6020', name: 'Utilities', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6030': { code: '6030', name: 'Telecom & Internet', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6040': { code: '6040', name: 'Salaries & Statutory Benefits', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6050': { code: '6050', name: 'Fuel & Transport', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6060': { code: '6060', name: 'Supplies & Repairs', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '6070': {
    code: '6070',
    name: 'Marketplace Commissions & Bank Fees',
    account_type: 'OPEX',
    normal_balance: 'DEBIT',
  },
  '6080': {
    code: '6080',
    name: 'General & Misc Operating Expenses',
    account_type: 'OPEX',
    normal_balance: 'DEBIT',
  },
  '6090': { code: '6090', name: 'Depreciation Expense', account_type: 'OPEX', normal_balance: 'DEBIT' },
  '7010': { code: '7010', name: 'Income / Percentage Tax Expense', account_type: 'TAX_EXPENSE', normal_balance: 'DEBIT' },
};

export const COA_CODES_ORDERED: readonly CoaCode[] = Object.keys(CHART_OF_ACCOUNTS) as CoaCode[];

export interface DocumentCategoryCatalogItem {
  code: DocumentCategoryCode;
  label: string;
  flow_direction: FlowDirection;
  description: string;
  why_needed: string;
  accepted_mime_types: readonly string[];
  ra11976_default_class: Ra11976DocClass;
  default_coa_code: CoaCode;
}

export const DOCUMENT_CATEGORY_CATALOG: readonly DocumentCategoryCatalogItem[] = [
  {
    code: 'SALES_SERVICE_INVOICE',
    label: 'Sales / Service Invoices',
    flow_direction: 'INCOMING',
    description: 'Issued BIR-registered Sales Invoices or Service Invoices for goods sold or services rendered.',
    why_needed:
      'Primary revenue and Output VAT source document under RA 11976 (EOPT Act); establishes gross sales and Accounts Receivable.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv'],
    ra11976_default_class: 'INVOICE',
    default_coa_code: '4010',
  },
  {
    code: 'OFFICIAL_COLLECTION_RECEIPT',
    label: 'Official / Collection Receipts',
    flow_direction: 'INCOMING',
    description: 'Issued Official Receipts, Collection Receipts, or Acknowledgement Receipts for cash/check/transfer collections.',
    why_needed:
      'Supplementary proof of cash collection and Accounts Receivable settlement without double-counting invoiced revenue.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    ra11976_default_class: 'SUPPLEMENTARY_RECEIPT',
    default_coa_code: '1100',
  },
  {
    code: 'POS_Z_READING',
    label: 'POS / Cash Register Z-Readings',
    flow_direction: 'INCOMING',
    description: 'Daily or shift-end POS Z-Reading tapes showing gross sales, VATable sales, VAT-exempt/zero-rated splits, and discounts.',
    why_needed:
      'Consolidates high-volume counter sales into Cash Receipts and Output VAT summaries while tracking senior/PWD discounts.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv'],
    ra11976_default_class: 'POS_Z_READING',
    default_coa_code: '4010',
  },
  {
    code: 'MARKETPLACE_PAYOUT',
    label: 'Marketplace Payout Statements',
    flow_direction: 'INCOMING',
    description: 'Settlement reports from Shopee, Lazada, GrabFood, or Foodpanda detailing gross orders, platform commissions, and net payouts.',
    why_needed:
      'Reconciles gross marketplace revenue against platform fee deductions and e-wallet/bank deposits.',
    accepted_mime_types: ['application/pdf', 'text/csv', 'image/jpeg', 'image/png'],
    ra11976_default_class: 'SETTLEMENT_STATEMENT',
    default_coa_code: '4020',
  },
  {
    code: 'SUPPLIER_BILL_INVOICE',
    label: 'Supplier Bills / Purchase Invoices',
    flow_direction: 'OUTGOING',
    description: 'Vendor Sales/Service Invoices for merchandise inventory, raw materials, and trade payables.',
    why_needed:
      'Primary RA 11976 document required to substantiate Cost of Goods Sold, Accounts Payable, and claimable Input VAT.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    ra11976_default_class: 'INVOICE',
    default_coa_code: '5010',
  },
  {
    code: 'EXPENSE_RECEIPT',
    label: 'Expense Receipts',
    flow_direction: 'OUTGOING',
    description: 'Retail, fuel, office supplies, repairs, and petty cash receipts incurred for daily business operations.',
    why_needed:
      'Captures deductible operating expenses by BIR category and flags supplementary receipts lacking primary Invoice status for VAT.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    ra11976_default_class: 'INVOICE',
    default_coa_code: '6060',
  },
  {
    code: 'UTILITY_RENT_TELECOM',
    label: 'Utility / Rent / Telecom Bills',
    flow_direction: 'OUTGOING',
    description: 'Statements and invoices for Meralco, Maynilad/Manila Water, PLDT/Globe fiber, and commercial space leases.',
    why_needed:
      'Tracks recurring fixed overhead, Input VAT on utilities, and Expanded Withholding Tax (EWT) on commercial rent.',
    accepted_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    ra11976_default_class: 'INVOICE',
    default_coa_code: '6020',
  },
  {
    code: 'PAYROLL_STATUTORY_PROOF',
    label: 'Payroll & Statutory Remittance Proofs',
    flow_direction: 'OUTGOING',
    description: 'Payroll registers, payslip summaries, and SSS, PhilHealth, Pag-IBIG, or BIR 1601-C payment confirmation slips.',
    why_needed:
      'Records employee compensation expense, employer statutory shares, and remittances of withheld payroll taxes and contributions.',
    accepted_mime_types: ['application/pdf', 'text/csv', 'image/jpeg', 'image/png'],
    ra11976_default_class: 'PAYROLL_RECORD',
    default_coa_code: '6040',
  },
  {
    code: 'BANK_EWALLET_STATEMENT',
    label: 'Bank & E-Wallet Statements',
    flow_direction: 'TREASURY',
    description: 'Monthly CSV or PDF transaction statements from BDO, BPI, UnionBank, GCash, or Maya business accounts.',
    why_needed:
      'Powers automated Bank & E-Wallet Reconciliation to detect deposits in transit, outstanding payments, and unrecorded bank fees.',
    accepted_mime_types: ['text/csv', 'application/pdf', 'image/jpeg', 'image/png'],
    ra11976_default_class: 'BANK_STATEMENT',
    default_coa_code: '1020',
  },
  {
    code: 'INVENTORY_FIXED_ASSET',
    label: 'Inventory / Fixed Asset Records',
    flow_direction: 'TREASURY',
    description: 'Stock count valuation sheets, equipment purchase invoices, and periodic depreciation schedules.',
    why_needed:
      'Maintains Balance Sheet Merchandise Inventory, Property & Equipment, and Accumulated Depreciation accuracy.',
    accepted_mime_types: ['text/csv', 'application/pdf', 'image/jpeg', 'image/png'],
    ra11976_default_class: 'ASSET_INVENTORY_RECORD',
    default_coa_code: '1500',
  },
  {
    code: 'PRIOR_TAX_OPENING_BALANCE',
    label: 'Prior-Period Tax Filings / Opening Balances',
    flow_direction: 'PRIOR',
    description: 'Previous BIR 2550Q/2551Q/1701Q filings, prior trial balances, or opening cash, AR, and AP figures.',
    why_needed:
      'Carries forward cumulative YTD gross sales for the ₱3M VAT threshold, ₱250k 8% exemption, and opening Balance Sheet balances.',
    accepted_mime_types: ['application/pdf', 'text/csv', 'image/jpeg', 'image/png'],
    ra11976_default_class: 'PRIOR_TAX_FILING',
    default_coa_code: '3020',
  },
];

export const DOCUMENT_CATEGORY_MAP: Record<DocumentCategoryCode, DocumentCategoryCatalogItem> =
  DOCUMENT_CATEGORY_CATALOG.reduce(
    (acc, item) => {
      acc[item.code] = item;
      return acc;
    },
    {} as Record<DocumentCategoryCode, DocumentCategoryCatalogItem>,
  );

export interface BookkeepingEntryInput {
  id?: string;
  source_artifact_id?: string | null;
  document_category: DocumentCategoryCode;
  flow_direction?: FlowDirection;
  ra11976_doc_class?: Ra11976DocClass;
  merchant_or_counterparty: string;
  tin: string | null;
  document_number: string | null;
  transaction_date: string;
  coa_code: CoaCode;
  payment_channel: PaymentChannel;
  vat_classification?: VatClassification;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  withholding_tax_centavos?: number;
  marketplace_fee_centavos?: number;
  shipping_clawback_centavos?: number;
  provenance?: EntryProvenance;
  is_informal_cash?: boolean;
  confidence_score?: number;
  math_mismatch?: boolean;
  duplicate_suspect?: boolean;
  needs_review?: boolean;
  include_in_books?: boolean;
  is_user_edited?: boolean;
  notes?: string | null;
}

export interface BookkeepingEntryRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  job_id: string | null;
  source_artifact_id: string | null;
  document_category: DocumentCategoryCode;
  flow_direction: FlowDirection;
  ra11976_doc_class: Ra11976DocClass;
  merchant_or_counterparty: string;
  tin: string | null;
  document_number: string | null;
  transaction_date: string;
  coa_code: CoaCode;
  payment_channel: PaymentChannel;
  vat_classification?: VatClassification;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  vat_exempt_centavos: number;
  zero_rated_centavos: number;
  withholding_tax_centavos: number;
  marketplace_fee_centavos?: number;
  shipping_clawback_centavos?: number;
  provenance?: EntryProvenance;
  is_informal_cash?: boolean;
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

export interface OpeningBalancesInput {
  cash_on_hand_centavos?: number;
  bank_balance_centavos?: number;
  ewallet_balance_centavos?: number;
  ar_balance_centavos?: number;
  ap_balance_centavos?: number;
  inventory_centavos?: number;
  property_equipment_centavos?: number;
  accumulated_depreciation_centavos?: number;
  owners_capital_centavos?: number;
  retained_earnings_centavos?: number;
  prior_ytd_gross_sales_centavos?: number;
  prior_ytd_expenses_centavos?: number;
  prior_ytd_net_income_centavos?: number;
}

export type SpecialJournalKind =
  | 'CASH_RECEIPTS'
  | 'CASH_DISBURSEMENTS'
  | 'SALES'
  | 'PURCHASES'
  | 'GENERAL';

export interface JournalEntryLine {
  coa_code: CoaCode;
  account_name: string;
  debit_centavos: number;
  credit_centavos: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  journal_kind: SpecialJournalKind;
  entry_source: 'OPENING' | 'TRANSACTION' | 'ADJUSTMENT';
  date: string;
  reference: string;
  counterparty: string;
  description: string;
  source_entry_id: string | null;
  document_category: DocumentCategoryCode | null;
  lines: JournalEntryLine[];
  total_debit_centavos: number;
  total_credit_centavos: number;
}

export interface GeneralLedgerPosting {
  date: string;
  journal_id: string;
  journal_kind: SpecialJournalKind;
  reference: string;
  description: string;
  debit_centavos: number;
  credit_centavos: number;
  running_balance_centavos: number;
}

export interface GeneralLedgerAccount {
  coa_code: CoaCode;
  account_name: string;
  account_type: CoaAccountType;
  normal_balance: NormalBalance;
  total_debits_centavos: number;
  total_credits_centavos: number;
  ending_balance_centavos: number;
  postings: GeneralLedgerPosting[];
}

export interface TrialBalanceRow {
  coa_code: CoaCode;
  account_name: string;
  account_type: CoaAccountType;
  normal_balance: NormalBalance;
  period_debits_centavos: number;
  period_credits_centavos: number;
  debit_balance_centavos: number;
  credit_balance_centavos: number;
}

export interface TrialBalanceSnapshot {
  rows: TrialBalanceRow[];
  total_debits_centavos: number;
  total_credits_centavos: number;
  is_balanced: boolean;
}

export interface FinancialStatements {
  income_statement: {
    sales_service_revenue_centavos: number;
    marketplace_revenue_centavos: number;
    sales_discounts_centavos: number;
    net_sales_centavos: number;
    cost_of_goods_sold_centavos: number;
    gross_profit_centavos: number;
    operating_expenses_by_account: Array<{
      coa_code: CoaCode;
      account_name: string;
      amount_centavos: number;
    }>;
    total_operating_expenses_centavos: number;
    operating_income_centavos: number;
    tax_provision_centavos: number;
    net_income_centavos: number;
  };
  balance_sheet: {
    assets: {
      cash_on_hand_centavos: number;
      cash_in_bank_centavos: number;
      ewallet_balance_centavos: number;
      accounts_receivable_centavos: number;
      merchandise_inventory_centavos: number;
      input_vat_claimable_centavos: number;
      creditable_withholding_tax_centavos: number;
      property_equipment_centavos: number;
      accumulated_depreciation_centavos: number;
      net_property_equipment_centavos: number;
      total_assets_centavos: number;
    };
    liabilities: {
      accounts_payable_centavos: number;
      output_vat_payable_centavos: number;
      income_percentage_tax_payable_centavos: number;
      statutory_contributions_payable_centavos: number;
      withholding_tax_payable_centavos: number;
      total_liabilities_centavos: number;
    };
    equity: {
      owners_capital_centavos: number;
      retained_earnings_centavos: number;
      current_period_net_income_centavos: number;
      total_equity_centavos: number;
    };
    total_liabilities_and_equity_centavos: number;
    is_balanced: boolean;
  };
  cash_flow: {
    beginning_cash_total_centavos: number;
    operating_inflows_centavos: number;
    operating_outflows_centavos: number;
    net_operating_cash_flow_centavos: number;
    investing_cash_flow_centavos: number;
    financing_cash_flow_centavos: number;
    net_cash_change_centavos: number;
    ending_cash_total_centavos: number;
  };
}

export interface BankReconciliationLine {
  id: string;
  transaction_date: string;
  description: string;
  reference_no: string | null;
  debit_centavos: number;
  credit_centavos: number;
  match_status: 'MATCHED_RECEIPT' | 'UNMATCHED_EXPENSE' | 'UNMATCHED_DEPOSIT';
  matched_entry_id: string | null;
  matched_counterparty: string | null;
}

export interface BankReconciliationReport {
  book_ending_bank_ewallet_centavos: number;
  statement_ending_balance_centavos: number;
  deposits_in_transit_centavos: number;
  outstanding_payments_centavos: number;
  unrecorded_bank_credits_centavos: number;
  unrecorded_bank_charges_centavos: number;
  adjusted_bank_balance_centavos: number;
  adjusted_book_balance_centavos: number;
  reconciliation_difference_centavos: number;
  is_reconciled: boolean;
  matched_count: number;
  unmatched_expense_count: number;
  unmatched_deposit_count: number;
  lines: BankReconciliationLine[];
}

export interface BirTaxComplianceSummary {
  tax_regime: TaxRegime;
  ra11976_summary: {
    primary_invoice_count: number;
    supplementary_receipt_count: number;
    pos_z_reading_count: number;
    disallowed_input_vat_centavos: number;
    compliance_warnings: string[];
  };
  vat_summary: {
    vatable_sales_centavos: number;
    vat_exempt_sales_centavos: number;
    zero_rated_sales_centavos: number;
    output_vat_centavos: number;
    claimable_input_vat_centavos: number;
    net_vat_payable_centavos: number;
    excess_input_vat_centavos: number;
  };
  income_tax_summary: {
    prior_ytd_gross_sales_centavos: number;
    period_gross_sales_centavos: number;
    cumulative_ytd_gross_sales_centavos: number;
    non_vat_8_exemption_centavos: number;
    eight_percent_tax_centavos: number;
    percentage_tax_3_pct_centavos: number;
    graduated_income_tax_centavos: number;
    total_income_and_pct_tax_centavos: number;
    creditable_withholding_tax_centavos: number;
    net_tax_payable_after_cwt_centavos: number;
    withholding_tax_remittable_centavos: number;
  };
  vat_threshold_tracker: {
    vat_threshold_centavos: number;
    prior_ytd_gross_sales_centavos: number;
    period_gross_sales_centavos: number;
    cumulative_ytd_gross_sales_centavos: number;
    remaining_before_threshold_centavos: number;
    utilization_pct: number;
    vat_threshold_alert: boolean;
    status: 'VAT_REGISTERED' | 'WITHIN_NON_VAT' | 'APPROACHING_80_PCT' | 'EXCEEDED_MANDATORY_VAT';
  };
}

export interface ExecutiveBookkeepingReport {
  business_name: string;
  tin: string | null;
  period_start: string;
  period_end: string;
  period_label: string;
  tax_regime: TaxRegime;
  generated_at_manila: string;
  headline_metrics: {
    gross_sales_centavos: number;
    total_expenses_centavos: number;
    net_income_centavos: number;
    ending_cash_total_centavos: number;
    cash_on_hand_centavos: number;
    cash_in_bank_centavos: number;
    ewallet_balance_centavos: number;
    accounts_receivable_centavos: number;
    accounts_payable_centavos: number;
    net_vat_payable_centavos: number;
    estimated_income_pct_tax_centavos: number;
    cumulative_ytd_gross_sales_centavos: number;
  };
  anomalies: {
    total_entries_count: number;
    included_entries_count: number;
    excluded_entries_count: number;
    needs_review_count: number;
    math_mismatch_count: number;
    duplicate_suspect_count: number;
    unmatched_bank_lines_count: number;
    ra11976_warning_count: number;
    flag_summaries: string[];
  };
  deterministic_highlights: string[];
  disclaimer: string;
}

export interface BookkeepingProfileRollforward {
  ytd_gross_sales_centavos: number;
  ytd_expenses_centavos: number;
  ytd_net_income_centavos: number;
  cash_on_hand_centavos: number;
  bank_balance_centavos: number;
  ewallet_balance_centavos: number;
  ar_balance_centavos: number;
  ap_balance_centavos: number;
  last_closed_period: string;
  vat_threshold_alert: boolean;
  carried_forward_balances: {
    cash_on_hand_centavos: number;
    bank_balance_centavos: number;
    ewallet_balance_centavos: number;
    ar_balance_centavos: number;
    ap_balance_centavos: number;
    inventory_centavos: number;
    property_equipment_centavos: number;
    accumulated_depreciation_centavos: number;
    owners_capital_centavos: number;
    retained_earnings_centavos: number;
    ytd_gross_sales_centavos: number;
    ytd_expenses_centavos: number;
    ytd_net_income_centavos: number;
  };
}

export interface PayoutLeakSummary {
  marketplace_orders_count: number;
  marketplace_gross_sales_centavos: number;
  platform_fees_and_commissions_centavos: number;
  shipping_clawback_centavos: number;
  withholding_tax_cwt_centavos: number;
  net_expected_payout_centavos: number;
  total_leak_centavos: number;
  leak_pct_of_gross: number;
  flagged_high_leak_orders_count: number;
}

export interface BookkeepingDeliverables {
  executive_report: ExecutiveBookkeepingReport;
  payout_leak_summary?: PayoutLeakSummary;
  journals: Record<SpecialJournalKind, JournalEntry[]>;
  general_ledger: GeneralLedgerAccount[];
  trial_balance: {
    unadjusted: TrialBalanceSnapshot;
    adjusted: TrialBalanceSnapshot;
  };
  financial_statements: FinancialStatements;
  bank_reconciliation: BankReconciliationReport;
  bir_tax_compliance: BirTaxComplianceSummary;
  profile_rollforward: BookkeepingProfileRollforward;
}

export interface BookkeepingRunRecord {
  id: string;
  user_id: string;
  workspace_id: string;
  client_profile_id?: string | null;
  job_id: string | null;
  period_start: string;
  period_end: string;
  period_label: string;
  tax_regime: TaxRegime;
  checked_categories: DocumentCategoryCode[];
  opening_balances: OpeningBalancesInput;
  deliverables: BookkeepingDeliverables;
  profile_delta: Partial<BookkeepingProfileRollforward>;
  applied_to_profile: boolean;
  created_at: string;
  updated_at: string;
}
