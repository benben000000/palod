import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  CHART_OF_ACCOUNTS,
  COA_CODES_ORDERED,
  DOCUMENT_CATEGORY_CATALOG,
  type BookkeepingEntryInput,
  type BookkeepingEntryRecord,
  type BookkeepingRunRecord,
  type SpecialJournalKind,
} from '@/lib/engines/bookkeeping-types';
import {
  computeBookkeepingDeliverables,
  markDuplicateBookkeepingEntries,
  matchBankTransactionsToBookkeeping,
  resolveEffectiveSettlementChannel,
  validateBookkeepingEntryMath,
} from '@/lib/engines/bookkeeping';
import { renderBookkeepingPdf } from '@/lib/engines/bookkeeping-pdf';
import {
  buildWorkspaceCsvBuffer,
  buildWorkspaceXlsxBuffer,
  type BookkeepingExportDetail,
} from '@/lib/engines/exporters';
import {
  VAT_REGISTRATION_THRESHOLD_CENTAVOS,
  classifyRa11976Document,
  computeGraduatedIncomeTaxAnnual,
  evaluateVatThreshold,
} from '@/lib/engines/vat-pnl';

function buildRealisticMsmeEntries(): BookkeepingEntryInput[] {
  return [
    // 1. Sales Invoice settled immediately in Cash (CASH_RECEIPTS)
    {
      id: 'ent-si-cash',
      document_category: 'SALES_SERVICE_INVOICE',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Walk-in Retail Customers',
      tin: '111-222-333-000',
      document_number: 'SI-00101',
      transaction_date: '2026-11-05',
      coa_code: '4010',
      payment_channel: 'CASH',
      vat_classification: 'VATABLE',
      gross_centavos: 11_200_000, // PHP 112,000.00
      vatable_sales_centavos: 10_000_000,
      vat_amount_centavos: 1_200_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    },
    // 2. Sales Invoice on credit AR with 2% CWT (SALES journal)
    {
      id: 'ent-si-ar',
      document_category: 'SALES_SERVICE_INVOICE',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Bayanihan Trading Corp',
      tin: '222-333-444-000',
      document_number: 'SI-00102',
      transaction_date: '2026-11-08',
      coa_code: '4010',
      payment_channel: 'AR',
      vat_classification: 'VATABLE',
      gross_centavos: 5_600_000, // PHP 56,000.00
      vatable_sales_centavos: 5_000_000,
      vat_amount_centavos: 600_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
      withholding_tax_centavos: 100_000, // PHP 1,000.00 CWT (1400)
    },
    // 3. Collection Receipt settling AR (CASH_RECEIPTS -> Cr 1100, NOT 4010)
    {
      id: 'ent-cr-ar',
      document_category: 'OFFICIAL_COLLECTION_RECEIPT',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
      merchant_or_counterparty: 'Bayanihan Trading Corp',
      tin: '222-333-444-000',
      document_number: 'CR-00045',
      transaction_date: '2026-11-12',
      coa_code: '1100',
      payment_channel: 'BANK',
      vat_classification: 'NON_VAT_RECEIPT',
      gross_centavos: 3_000_000, // PHP 30,000.00 partial collection of AR
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 3_000_000,
      zero_rated_centavos: 0,
    },
    // 4. POS Z-Reading (CASH_RECEIPTS)
    {
      id: 'ent-pos-z',
      document_category: 'POS_Z_READING',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'POS_Z_READING',
      merchant_or_counterparty: 'POS Terminal 01 Z-Read',
      tin: null,
      document_number: 'Z-20261115',
      transaction_date: '2026-11-15',
      coa_code: '4010',
      payment_channel: 'CASH',
      vat_classification: 'VATABLE',
      gross_centavos: 2_240_000, // PHP 22,400.00
      vatable_sales_centavos: 2_000_000,
      vat_amount_centavos: 240_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    },
    // 5. Marketplace Payout (CASH_RECEIPTS -> E-Wallet + 6070 Commission)
    {
      id: 'ent-mkt',
      document_category: 'MARKETPLACE_PAYOUT',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'SETTLEMENT_STATEMENT',
      merchant_or_counterparty: 'Shopee Philippines Inc.',
      tin: '009-888-777-000',
      document_number: 'SHP-20261118',
      transaction_date: '2026-11-18',
      coa_code: '4020',
      payment_channel: 'EWALLET',
      vat_classification: 'VATABLE',
      gross_centavos: 4_480_000, // PHP 44,800.00
      vatable_sales_centavos: 4_000_000,
      vat_amount_centavos: 480_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
      marketplace_fee_centavos: 280_000, // PHP 2,800.00 fee (net payout PHP 42,000.00)
    },
    // 6. Supplier Bill on Accounts Payable (PURCHASES journal)
    {
      id: 'ent-sup-ap',
      document_category: 'SUPPLIER_BILL_INVOICE',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Manila Wholesale Supply',
      tin: '333-444-555-000',
      document_number: 'SI-7788',
      transaction_date: '2026-11-06',
      coa_code: '5010',
      payment_channel: 'AP',
      vat_classification: 'VATABLE',
      gross_centavos: 6_720_000, // PHP 67,200.00 (60k COGS + 7.2k Input VAT)
      vatable_sales_centavos: 6_000_000,
      vat_amount_centavos: 720_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    },
    // 7. Utility/Rent Invoice paid via Bank with 5% EWT (CASH_DISBURSEMENTS)
    {
      id: 'ent-rent',
      document_category: 'UTILITY_RENT_TELECOM',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Makati Commercial Lessor',
      tin: '444-555-666-000',
      document_number: 'SI-9921',
      transaction_date: '2026-11-10',
      coa_code: '6010',
      payment_channel: 'BANK',
      vat_classification: 'VATABLE',
      gross_centavos: 2_240_000, // PHP 22,400.00 (20k rent + 2.4k Input VAT)
      vatable_sales_centavos: 2_000_000,
      vat_amount_centavos: 240_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
      withholding_tax_centavos: 100_000, // 5% EWT on 20k = PHP 1,000.00 -> net bank payment PHP 21,400.00
    },
    // 8. Expense Receipt (CASH_DISBURSEMENTS)
    {
      id: 'ent-exp-fuel',
      document_category: 'EXPENSE_RECEIPT',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Petron Station EDSA',
      tin: '555-666-777-000',
      document_number: 'SI-3004',
      transaction_date: '2026-11-14',
      coa_code: '6050',
      payment_channel: 'CASH',
      vat_classification: 'VATABLE',
      gross_centavos: 560_000, // PHP 5,600.00
      vatable_sales_centavos: 500_000,
      vat_amount_centavos: 60_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    },
    // 9. Payroll & Statutory Proof (CASH_DISBURSEMENTS)
    {
      id: 'ent-payroll',
      document_category: 'PAYROLL_STATUTORY_PROOF',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'PAYROLL_RECORD',
      merchant_or_counterparty: 'Akinse Payroll Cutoff',
      tin: null,
      document_number: 'PR-20261115',
      transaction_date: '2026-11-15',
      coa_code: '6040',
      payment_channel: 'BANK',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 3_000_000, // PHP 30,000.00
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 3_000_000,
      zero_rated_centavos: 0,
      withholding_tax_centavos: 150_000, // PHP 1,500.00 WHT payable (net bank PHP 28,500.00)
    },
    // 10. Fixed Asset Depreciation Adjustment (GENERAL journal)
    {
      id: 'ent-dep',
      document_category: 'INVENTORY_FIXED_ASSET',
      flow_direction: 'TREASURY',
      ra11976_doc_class: 'ASSET_INVENTORY_RECORD',
      merchant_or_counterparty: 'POS & Freezer Depreciation',
      tin: null,
      document_number: 'DEP-202611',
      transaction_date: '2026-11-30',
      coa_code: '6090',
      payment_channel: 'NON_CASH',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 250_000, // PHP 2,500.00
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 250_000,
      zero_rated_centavos: 0,
    },
  ];
}

describe('Milestone 2 — Deterministic Double-Entry Bookkeeping Engine & Exporters', () => {
  it('Catalog & Chart of Accounts completeness (11 categories, 30 COA accounts 1010-7010)', () => {
    expect(DOCUMENT_CATEGORY_CATALOG).toHaveLength(11);
    const codes = DOCUMENT_CATEGORY_CATALOG.map((c) => c.code);
    expect(new Set(codes).size).toBe(11);
    for (const item of DOCUMENT_CATEGORY_CATALOG) {
      expect(item.description.length).toBeGreaterThan(10);
      expect(item.why_needed.length).toBeGreaterThan(10);
      expect(CHART_OF_ACCOUNTS[item.default_coa_code]).toBeDefined();
    }
    expect(COA_CODES_ORDERED).toHaveLength(30);
    expect(CHART_OF_ACCOUNTS['1510'].normal_balance).toBe('CREDIT');
    expect(CHART_OF_ACCOUNTS['4090'].normal_balance).toBe('DEBIT');
  });

  it('Double-entry journals across all 5 journals, Unadjusted & Adjusted TB, Balance Sheet & Cash Flow tie out to 0 centavos', () => {
    const entries = buildRealisticMsmeEntries();
    const deliverables = computeBookkeepingDeliverables({
      entries,
      taxRegime: 'VAT_12',
      businessName: 'Tingi Sari-Sari Mart',
      tin: '123-456-789-000',
      openingBalances: {
        cash_on_hand_centavos: 5_000_000,
        bank_balance_centavos: 15_000_000,
        ewallet_balance_centavos: 2_000_000,
        ar_balance_centavos: 1_000_000,
        property_equipment_centavos: 10_000_000,
        accumulated_depreciation_centavos: 1_000_000,
        ap_balance_centavos: 2_000_000,
        owners_capital_centavos: 25_000_000,
      },
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });

    // All 5 Special & General Journals populated
    const kinds: SpecialJournalKind[] = [
      'CASH_RECEIPTS',
      'CASH_DISBURSEMENTS',
      'SALES',
      'PURCHASES',
      'GENERAL',
    ];
    for (const kind of kinds) {
      expect(deliverables.journals[kind].length).toBeGreaterThan(0);
      for (const je of deliverables.journals[kind]) {
        expect(je.total_debit_centavos).toBe(je.total_credit_centavos);
        expect(je.total_debit_centavos).toBeGreaterThan(0);
      }
    }

    // Unadjusted & Adjusted Trial Balance equilibrium
    expect(deliverables.trial_balance.unadjusted.is_balanced).toBe(true);
    expect(deliverables.trial_balance.unadjusted.total_debits_centavos).toBe(
      deliverables.trial_balance.unadjusted.total_credits_centavos,
    );
    expect(deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(deliverables.trial_balance.adjusted.total_debits_centavos).toBe(
      deliverables.trial_balance.adjusted.total_credits_centavos,
    );
    // Adjusted TB includes Period-End Tax Provision (7010 / 2200)
    expect(deliverables.trial_balance.adjusted.total_debits_centavos).toBeGreaterThanOrEqual(
      deliverables.trial_balance.unadjusted.total_debits_centavos,
    );

    // Balance Sheet Assets === Liabilities + Equity
    const bs = deliverables.financial_statements.balance_sheet;
    expect(bs.is_balanced).toBe(true);
    expect(bs.assets.total_assets_centavos).toBe(bs.total_liabilities_and_equity_centavos);
    // Accum Depreciation contra-asset properly subtracted
    expect(bs.assets.net_property_equipment_centavos).toBe(
      bs.assets.property_equipment_centavos - bs.assets.accumulated_depreciation_centavos,
    );

    // AR Collection (CR-00045) did NOT double-count revenue:
    // Net sales = 10,000,000 (cash SI) + 5,000,000 (AR SI) + 2,000,000 (POS) + 4,000,000 (Shopee) = 21,000,000
    expect(deliverables.financial_statements.income_statement.net_sales_centavos).toBe(21_000_000);
    // Ending AR = 1,000,000 (opening) + 5,500,000 (SI-00102 net of 100k CWT) - 3,000,000 (CR-00045) = 3,500,000
    expect(bs.assets.accounts_receivable_centavos).toBe(3_500_000);

    // Cash Flow Ending Cash matches Balance Sheet Cash + Bank + E-Wallet
    const cf = deliverables.financial_statements.cash_flow;
    expect(cf.ending_cash_total_centavos).toBe(
      bs.assets.cash_on_hand_centavos + bs.assets.cash_in_bank_centavos + bs.assets.ewallet_balance_centavos,
    );

    // General Ledger has running balances for every active account
    expect(deliverables.general_ledger.length).toBeGreaterThan(10);
    for (const acct of deliverables.general_ledger) {
      expect(acct.postings.length).toBeGreaterThan(0);
    }
  });

  it('Bank & E-Wallet Reconciliation matches outflows/inflows within +/-3 days and reconciles to zero difference', () => {
    const entries = buildRealisticMsmeEntries();
    // Bank/E-wallet entries in `entries`:
    // 1. CR-00045 (2026-11-12, BANK, +3,000,000)
    // 2. SHP-20261118 (2026-11-18, EWALLET, +4,200,000 net of 280k fee)
    // 3. SI-9921 (2026-11-10, BANK, -2,140,000 net of 100k EWT)
    // 4. PR-20261115 (2026-11-15, BANK, -2,850,000 net of 150k WHT)
    const openingBank = 15_000_000;
    const openingEwallet = 2_000_000;
    // Suppose statement includes CR-00045 (+2 days), SI-9921 (ref match), PR-20261115, PLUS an unrecorded bank charge of 50,000
    // While SHP-20261118 (+4,200,000) is still in transit (not on statement yet).
    // Running balance = 17,000,000 + 3,000,000 - 2,140,000 - 2,850,000 - 50,000 = 14,960,000
    const bankTransactions = [
      {
        id: 'btx-1',
        transaction_date: '2026-11-11',
        description: 'Check Clearing SI-9921',
        reference_no: 'CHK-SI-9921',
        debit_centavos: 2_140_000,
        credit_centavos: 0,
        running_balance_centavos: 14_860_000,
      },
      {
        id: 'btx-2',
        transaction_date: '2026-11-14',
        description: 'InstaPay Bayanihan Trading',
        reference_no: 'IP-9988',
        debit_centavos: 0,
        credit_centavos: 3_000_000,
        running_balance_centavos: 17_860_000,
      },
      {
        id: 'btx-3',
        transaction_date: '2026-11-15',
        description: 'Payroll Batch PR-20261115',
        reference_no: 'PR-20261115',
        debit_centavos: 2_850_000,
        credit_centavos: 0,
        running_balance_centavos: 15_010_000,
      },
      {
        id: 'btx-4',
        transaction_date: '2026-11-29',
        description: 'Monthly Bank Service Fee',
        reference_no: 'FEE-NOV',
        debit_centavos: 50_000,
        credit_centavos: 0,
        running_balance_centavos: 14_960_000,
      },
    ];

    const matched = matchBankTransactionsToBookkeeping(
      bankTransactions,
      entries.map((e, i) => ({ ...e, id: e.id ?? `e-${i}` })),
    );
    expect(matched.filter((m) => m.match_status === 'MATCHED_RECEIPT')).toHaveLength(3);
    expect(matched[3].match_status).toBe('UNMATCHED_EXPENSE');

    const deliverables = computeBookkeepingDeliverables({
      entries,
      bankTransactions,
      taxRegime: 'VAT_12',
      openingBalances: {
        bank_balance_centavos: openingBank,
        ewallet_balance_centavos: openingEwallet,
      },
    });

    const recon = deliverables.bank_reconciliation;
    expect(recon.matched_count).toBe(3);
    expect(recon.unmatched_expense_count).toBe(1);
    expect(recon.deposits_in_transit_centavos).toBe(4_200_000);
    expect(recon.unrecorded_bank_charges_centavos).toBe(50_000);
    expect(recon.is_reconciled).toBe(true);
    expect(recon.reconciliation_difference_centavos).toBe(0);
  });

  it('Enforces RA 11976 Invoice vs Supplementary Receipt Input VAT disallowance and Non-VAT rules', () => {
    const entries: BookkeepingEntryInput[] = [
      {
        id: 'sale-1',
        document_category: 'SALES_SERVICE_INVOICE',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'INVOICE',
        merchant_or_counterparty: 'Client Alpha',
        tin: '111-111-111-000',
        document_number: 'SI-501',
        transaction_date: '2026-11-10',
        coa_code: '4010',
        payment_channel: 'BANK',
        vat_classification: 'VATABLE',
        gross_centavos: 1_120_000,
        vatable_sales_centavos: 1_000_000,
        vat_amount_centavos: 120_000,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      },
      // Outgoing VATABLE expense backed only by a SUPPLEMENTARY_RECEIPT (OR)
      {
        id: 'exp-supp',
        document_category: 'EXPENSE_RECEIPT',
        flow_direction: 'OUTGOING',
        ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
        merchant_or_counterparty: 'Legacy Vendor',
        tin: '222-222-222-000',
        document_number: 'OR-8801',
        transaction_date: '2026-11-11',
        coa_code: '6060',
        payment_channel: 'CASH',
        vat_classification: 'VATABLE',
        gross_centavos: 560_000,
        vatable_sales_centavos: 500_000,
        vat_amount_centavos: 60_000,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      },
    ];

    const vatResult = computeBookkeepingDeliverables({ entries, taxRegime: 'VAT_12' });
    // Input VAT of 60,000 from supplementary receipt MUST be disallowed & capitalized into 6060 expense
    expect(vatResult.bir_tax_compliance.vat_summary.claimable_input_vat_centavos).toBe(0);
    expect(vatResult.bir_tax_compliance.ra11976_summary.disallowed_input_vat_centavos).toBe(60_000);
    expect(vatResult.bir_tax_compliance.ra11976_summary.compliance_warnings.length).toBeGreaterThan(0);
    expect(vatResult.financial_statements.income_statement.total_operating_expenses_centavos).toBe(560_000);
    expect(vatResult.bir_tax_compliance.vat_summary.net_vat_payable_centavos).toBe(120_000);

    // Non-VAT 8% regime: NEVER claims Input VAT (1300) and NEVER records Output VAT (2100)
    const nonVatResult = computeBookkeepingDeliverables({ entries, taxRegime: 'NON_VAT_8' });
    expect(nonVatResult.bir_tax_compliance.vat_summary.output_vat_centavos).toBe(0);
    expect(nonVatResult.bir_tax_compliance.vat_summary.claimable_input_vat_centavos).toBe(0);
    expect(nonVatResult.financial_statements.income_statement.net_sales_centavos).toBe(1_120_000);

    const raClass = classifyRa11976Document('EXPENSE_RECEIPT', 'OR-8801');
    expect(raClass.is_supplementary_receipt).toBe(true);
  });

  it('Computes NON_VAT_8 cumulative PHP 250k exemption, NON_VAT_PERCENTAGE 3% + graduated tax, and PHP 3M VAT threshold alert', () => {
    const entries: BookkeepingEntryInput[] = [
      {
        id: 'sale-big',
        document_category: 'SALES_SERVICE_INVOICE',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'INVOICE',
        merchant_or_counterparty: 'Major Buyer',
        tin: '111-111-111-000',
        document_number: 'SI-900',
        transaction_date: '2026-11-20',
        coa_code: '4010',
        payment_channel: 'BANK',
        vat_classification: 'NON_VAT_RECEIPT',
        gross_centavos: 40_000_000, // PHP 400,000.00 this period
        vatable_sales_centavos: 0,
        vat_amount_centavos: 0,
        vat_exempt_centavos: 40_000_000,
        zero_rated_centavos: 0,
      },
    ];

    // Prior YTD = PHP 200,000 (20_000_000); + PHP 400,000 = PHP 600,000 cumulative
    // Excess over 250k = 350k -> 8% = PHP 28,000 (2_800_000 centavos)
    const res8 = computeBookkeepingDeliverables({
      entries,
      taxRegime: 'NON_VAT_8',
      openingBalances: { prior_ytd_gross_sales_centavos: 20_000_000 },
    });
    expect(res8.bir_tax_compliance.income_tax_summary.eight_percent_tax_centavos).toBe(2_800_000);
    expect(res8.bir_tax_compliance.vat_threshold_tracker.vat_threshold_alert).toBe(false);

    // Threshold crossing: Prior YTD = PHP 2,700,000 (270_000_000) + PHP 400,000 = PHP 3,100,000 (>= 300_000_000)
    const resCross = computeBookkeepingDeliverables({
      entries,
      taxRegime: 'NON_VAT_PERCENTAGE',
      openingBalances: {
        prior_ytd_gross_sales_centavos: 270_000_000,
        prior_ytd_expenses_centavos: 240_000_000,
        prior_ytd_net_income_centavos: 30_000_000,
      },
    });
    expect(resCross.bir_tax_compliance.income_tax_summary.percentage_tax_3_pct_centavos).toBe(1_200_000); // 3% of 400k
    expect(resCross.bir_tax_compliance.vat_threshold_tracker.vat_threshold_alert).toBe(true);
    expect(resCross.bir_tax_compliance.vat_threshold_tracker.status).toBe('EXCEEDED_MANDATORY_VAT');
    expect(resCross.profile_rollforward.vat_threshold_alert).toBe(true);
    expect(resCross.profile_rollforward.ytd_gross_sales_centavos).toBe(310_000_000);

    // VAT_12 never triggers non-VAT alert
    expect(evaluateVatThreshold(290_000_000, 20_000_000, 'VAT_12').vat_threshold_alert).toBe(false);
    expect(VAT_REGISTRATION_THRESHOLD_CENTAVOS).toBe(300_000_000);
    expect(computeGraduatedIncomeTaxAnnual(40_000_000)).toBe(2_250_000);
  });

  it('Flags math mismatch and excludes duplicates while carrying forward profile rollforward across periods', () => {
    const mismatch = validateBookkeepingEntryMath({
      gross_centavos: 112_000,
      vatable_sales_centavos: 100_000,
      vat_amount_centavos: 10_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    });
    expect(mismatch).toEqual({ math_mismatch: true, delta_centavos: 2_000 });

    const base: BookkeepingEntryInput = {
      id: 'orig-1',
      document_category: 'EXPENSE_RECEIPT',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'National Book Store',
      tin: '888-777-666-000',
      document_number: 'SI-4411',
      transaction_date: '2026-11-12',
      coa_code: '6060',
      payment_channel: 'CASH',
      vat_classification: 'VATABLE',
      gross_centavos: 112_000,
      vatable_sales_centavos: 100_000,
      vat_amount_centavos: 12_000,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
    };

    const tagged = markDuplicateBookkeepingEntries([base], [{ ...base, id: 'dup-1' }]);
    expect(tagged[0].duplicate_suspect).toBe(true);
    expect(tagged[0].include_in_books).toBe(false);

    const period1 = computeBookkeepingDeliverables({
      entries: [
        {
          id: 'p1-sale',
          document_category: 'SALES_SERVICE_INVOICE',
          merchant_or_counterparty: 'Buyer 1',
          tin: null,
          document_number: 'SI-1',
          transaction_date: '2026-10-15',
          coa_code: '4010',
          payment_channel: 'CASH',
          vat_classification: 'NON_VAT_RECEIPT',
          gross_centavos: 10_000_000,
          vatable_sales_centavos: 0,
          vat_amount_centavos: 0,
          vat_exempt_centavos: 10_000_000,
          zero_rated_centavos: 0,
        },
        base,
        tagged[0],
      ],
      taxRegime: 'NON_VAT_8',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });

    expect(period1.executive_report.anomalies.duplicate_suspect_count).toBe(1);
    expect(period1.executive_report.anomalies.excluded_entries_count).toBe(1);
    // Only 1 copy of base (112,000) included
    expect(period1.financial_statements.income_statement.total_operating_expenses_centavos).toBe(112_000);

    // Period 2 uses carried_forward_balances from Period 1
    const cf = period1.profile_rollforward.carried_forward_balances;
    const period2 = computeBookkeepingDeliverables({
      entries: [],
      taxRegime: 'NON_VAT_8',
      openingBalances: {
        cash_on_hand_centavos: cf.cash_on_hand_centavos,
        bank_balance_centavos: cf.bank_balance_centavos,
        ewallet_balance_centavos: cf.ewallet_balance_centavos,
        ar_balance_centavos: cf.ar_balance_centavos,
        ap_balance_centavos: cf.ap_balance_centavos,
        retained_earnings_centavos: cf.retained_earnings_centavos,
        prior_ytd_gross_sales_centavos: cf.ytd_gross_sales_centavos,
        prior_ytd_expenses_centavos: cf.ytd_expenses_centavos,
        prior_ytd_net_income_centavos: cf.ytd_net_income_centavos,
      },
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    expect(period2.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(period2.financial_statements.balance_sheet.assets.cash_on_hand_centavos).toBe(cf.cash_on_hand_centavos);
    expect(period2.profile_rollforward.ytd_gross_sales_centavos).toBe(10_000_000);
  });

  it('Exports formula-sanitized CSV (all sections), 8-sheet XLSX, preserves legacy receipt_rows fallback, and renders valid PDF', async () => {
    const entries = buildRealisticMsmeEntries();
    // Inject formula-injection payloads across counterparty, document_number, notes
    entries[0].merchant_or_counterparty = '=HYPERLINK("http://evil.com","Click")';
    entries[0].document_number = '+CMD|calc';
    entries[0].notes = '@SUM(1+1)';
    entries[1].merchant_or_counterparty = '-1+1';
    entries[2].merchant_or_counterparty = '\tmalicious';

    const deliverables = computeBookkeepingDeliverables({
      entries,
      taxRegime: 'VAT_12',
      businessName: '=EvilCorp',
      tin: '123-456-789-000',
    });

    const entryRecords: BookkeepingEntryRecord[] = entries.map((e, i) => ({
      id: e.id ?? `rec-${i}`,
      user_id: 'u1',
      workspace_id: 'w1',
      job_id: 'j1',
      source_artifact_id: null,
      document_category: e.document_category,
      flow_direction: e.flow_direction ?? 'INCOMING',
      ra11976_doc_class: e.ra11976_doc_class ?? 'INVOICE',
      merchant_or_counterparty: e.merchant_or_counterparty,
      tin: e.tin,
      document_number: e.document_number,
      transaction_date: e.transaction_date,
      coa_code: e.coa_code,
      payment_channel: e.payment_channel,
      vat_classification: e.vat_classification,
      gross_centavos: e.gross_centavos,
      vatable_sales_centavos: e.vatable_sales_centavos,
      vat_amount_centavos: e.vat_amount_centavos,
      vat_exempt_centavos: e.vat_exempt_centavos,
      zero_rated_centavos: e.zero_rated_centavos,
      withholding_tax_centavos: e.withholding_tax_centavos ?? 0,
      marketplace_fee_centavos: e.marketplace_fee_centavos,
      confidence_score: 0.98,
      math_mismatch: false,
      duplicate_suspect: false,
      needs_review: false,
      include_in_books: true,
      is_user_edited: false,
      notes: e.notes ?? null,
      created_at: '2026-11-30T10:00:00Z',
      updated_at: '2026-11-30T10:00:00Z',
    }));

    const runRecord: BookkeepingRunRecord = {
      id: 'run-1',
      user_id: 'u1',
      workspace_id: 'w1',
      job_id: 'j1',
      period_start: '2026-11-01',
      period_end: '2026-11-30',
      period_label: '2026-11-01 to 2026-11-30',
      tax_regime: 'VAT_12',
      checked_categories: ['SALES_SERVICE_INVOICE', 'SUPPLIER_BILL_INVOICE'],
      opening_balances: {},
      deliverables,
      profile_delta: deliverables.profile_rollforward,
      applied_to_profile: true,
      created_at: '2026-11-30T10:00:00Z',
      updated_at: '2026-11-30T10:00:00Z',
    };

    const detail: BookkeepingExportDetail = {
      workspace: {
        id: 'w1',
        user_id: 'u1',
        agent_code: 'accountant',
        title: 'Nov 2026 Books',
        metadata: {},
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T10:00:00Z',
      },
      receipt_rows: [],
      bank_transactions: [],
      socmed_outputs: [],
      dtr_rows: [],
      payroll_runs: [],
      payroll_run_items: [],
      bookkeeping_entries: entryRecords,
      bookkeeping_runs: [runRecord],
    };

    // CSV sections
    for (const sec of ['entries', 'executive', 'journals', 'ledger', 'trial_balance', 'statements', 'recon', 'tax']) {
      const csv = buildWorkspaceCsvBuffer(detail, sec).toString('utf8');
      expect(csv.length).toBeGreaterThan(20);
      if (sec === 'entries') {
        expect(csv).toContain("'=HYPERLINK(");
        expect(csv).toContain("'+CMD|calc");
        expect(csv).toContain("'@SUM(1+1)");
        expect(csv).toContain("'-1+1");
        expect(csv).toContain("'\tmalicious");
      }
      if (sec === 'executive') {
        expect(csv).toContain("'=EvilCorp");
      }
    }

    // XLSX 8 sheets + formula sanitization
    const xlsxBuf = buildWorkspaceXlsxBuffer(detail);
    const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
    expect(wb.SheetNames).toEqual([
      'Executive Report',
      'Journals',
      'General Ledger',
      'Trial Balance',
      'Financial Statements',
      'Bank Reconciliation',
      'BIR RA 11976 Tax',
      'Document Entries',
    ]);
    for (const name of wb.SheetNames) {
      expect(name.length).toBeLessThanOrEqual(31);
    }
    const execSheetText = XLSX.utils.sheet_to_csv(wb.Sheets['Executive Report']);
    expect(execSheetText).toContain("'=EvilCorp");
    const entriesSheetText = XLSX.utils.sheet_to_csv(wb.Sheets['Document Entries']);
    expect(entriesSheetText).toContain("'=HYPERLINK(");
    expect(entriesSheetText).toContain("'+CMD|calc");

    // Legacy fallback when bookkeeping_entries & bookkeeping_runs are absent (SEC-08)
    const legacyDetail: BookkeepingExportDetail = {
      ...detail,
      bookkeeping_entries: [],
      bookkeeping_runs: [],
      receipt_rows: [
        {
          id: 'r1',
          user_id: 'u1',
          workspace_id: 'w1',
          job_id: null,
          artifact_id: null,
          merchant_name: '=HYPERLINK("http://evil.com")',
          tin: null,
          or_si_number: 'SI-1',
          transaction_date: '2026-11-30',
          bir_category: 'SUPPLIES',
          vat_classification: 'VATABLE',
          gross_centavos: 11200,
          vatable_sales_centavos: 10000,
          vat_amount_centavos: 1200,
          vat_exempt_centavos: 0,
          zero_rated_centavos: 0,
          confidence_score: 0.99,
          needs_review: false,
          math_mismatch: false,
          duplicate_suspect: false,
          include_in_pnl: true,
          is_user_edited: false,
        },
      ],
    };
    const legacyCsv = buildWorkspaceCsvBuffer(legacyDetail).toString('utf8');
    expect(legacyCsv).toContain(`"'=HYPERLINK(""http://evil.com"")"`);

    // PDF rendering via @react-pdf/renderer
    const pdfBuf = await renderBookkeepingPdf({
      businessName: 'Tingi Sari-Sari Mart',
      tin: '123-456-789-000',
      deliverables,
    });
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(1500);
  });

  it('Regression: CASH (1010) and BANK_EWALLET_STATEMENT (1020) entries never false-match unrecorded bank statement debits', () => {
    const cashEntry: BookkeepingEntryInput & { id: string } = {
      id: 'cash-exp-1',
      document_category: 'EXPENSE_RECEIPT',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Petron Cash Fuel',
      tin: null,
      document_number: 'SI-CASH-500',
      transaction_date: '2026-11-15',
      coa_code: '6050',
      payment_channel: 'CASH',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 50_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 50_000,
      zero_rated_centavos: 0,
    };

    const stmtSummaryEntry: BookkeepingEntryInput & { id: string } = {
      id: 'stmt-sum-1',
      document_category: 'BANK_EWALLET_STATEMENT',
      flow_direction: 'TREASURY',
      ra11976_doc_class: 'BANK_STATEMENT',
      merchant_or_counterparty: 'BDO Monthly Summary',
      tin: null,
      document_number: 'STMT-NOV',
      transaction_date: '2026-11-20',
      coa_code: '1020',
      payment_channel: 'BANK',
      vat_classification: 'NON_VAT_RECEIPT',
      gross_centavos: 15_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 15_000,
      zero_rated_centavos: 0,
    };

    expect(resolveEffectiveSettlementChannel(cashEntry)).toBe('CASH');
    expect(resolveEffectiveSettlementChannel(stmtSummaryEntry)).toBe('NON_CASH');

    const bankTransactions = [
      {
        id: 'btx-cash-collision',
        transaction_date: '2026-11-15',
        description: 'Unrecorded Bank Charge A',
        reference_no: 'CHG-A',
        debit_centavos: 50_000,
        credit_centavos: 0,
        running_balance_centavos: 150_000,
      },
      {
        id: 'btx-stmt-collision',
        transaction_date: '2026-11-20',
        description: 'Unrecorded Bank Charge B',
        reference_no: 'CHG-B',
        debit_centavos: 15_000,
        credit_centavos: 0,
        running_balance_centavos: 135_000,
      },
    ];

    const matched = matchBankTransactionsToBookkeeping(bankTransactions, [cashEntry, stmtSummaryEntry]);
    expect(matched[0].match_status).toBe('UNMATCHED_EXPENSE');
    expect(matched[0].matched_receipt_id).toBeNull();
    expect(matched[1].match_status).toBe('UNMATCHED_EXPENSE');
    expect(matched[1].matched_receipt_id).toBeNull();

    const deliverables = computeBookkeepingDeliverables({
      entries: [cashEntry, stmtSummaryEntry],
      bankTransactions,
      taxRegime: 'NON_VAT_8',
      openingBalances: {
        cash_on_hand_centavos: 100_000,
        bank_balance_centavos: 200_000,
      },
    });
    const recon = deliverables.bank_reconciliation;
    expect(recon.matched_count).toBe(0);
    expect(recon.unmatched_expense_count).toBe(2);
    expect(recon.unrecorded_bank_charges_centavos).toBe(65_000);
    expect(recon.reconciliation_difference_centavos).toBe(0);
    expect(recon.is_reconciled).toBe(true);
  });

  it('Regression: OFFICIAL_COLLECTION_RECEIPT (1100) with AR fallback routes to BANK (1020) across journals, DIT, and bank recon', () => {
    const arCollection: BookkeepingEntryInput & { id: string } = {
      id: 'cr-ar-fallback',
      document_category: 'OFFICIAL_COLLECTION_RECEIPT',
      flow_direction: 'INCOMING',
      ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
      merchant_or_counterparty: 'Suki Hardware Corp',
      tin: '321-654-987-000',
      document_number: 'CR-7001',
      transaction_date: '2026-11-28',
      coa_code: '1100',
      payment_channel: 'AR',
      vat_classification: 'NON_VAT_RECEIPT',
      gross_centavos: 30_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 30_000,
      zero_rated_centavos: 0,
    };

    expect(resolveEffectiveSettlementChannel(arCollection)).toBe('BANK');

    const deliverables = computeBookkeepingDeliverables({
      entries: [arCollection],
      bankTransactions: [],
      taxRegime: 'NON_VAT_8',
      openingBalances: {
        ar_balance_centavos: 30_000,
        bank_balance_centavos: 100_000,
      },
    });

    expect(deliverables.financial_statements.balance_sheet.assets.cash_in_bank_centavos).toBe(130_000);
    expect(deliverables.financial_statements.balance_sheet.assets.accounts_receivable_centavos).toBe(0);
    expect(deliverables.bank_reconciliation.deposits_in_transit_centavos).toBe(30_000);
    expect(deliverables.bank_reconciliation.reconciliation_difference_centavos).toBe(0);
    expect(deliverables.bank_reconciliation.is_reconciled).toBe(true);
  });

  it('Regression: NaN / Infinity numeric fields safely default to 0 without DOUBLE_ENTRY_IMBALANCE', () => {
    const nanEntries: BookkeepingEntryInput[] = [
      {
        id: 'nan-exp',
        document_category: 'EXPENSE_RECEIPT',
        flow_direction: 'OUTGOING',
        merchant_or_counterparty: 'Corrupt OCR Vendor',
        tin: null,
        document_number: 'SI-W2',
        transaction_date: '2026-11-18',
        coa_code: '6060',
        payment_channel: 'BANK',
        vat_classification: 'VATABLE',
        gross_centavos: 10_000.9,
        vatable_sales_centavos: Number.NaN,
        vat_amount_centavos: Number.NaN,
        vat_exempt_centavos: Number.POSITIVE_INFINITY,
        zero_rated_centavos: 0,
        withholding_tax_centavos: Number.NaN,
        marketplace_fee_centavos: Number.NaN,
      },
      {
        id: 'nan-gross',
        document_category: 'SALES_SERVICE_INVOICE',
        flow_direction: 'INCOMING',
        merchant_or_counterparty: 'Blank Gross Invoice',
        tin: null,
        document_number: 'SI-NAN',
        transaction_date: '2026-11-19',
        coa_code: '4010',
        payment_channel: 'CASH',
        gross_centavos: Number.NaN,
        vatable_sales_centavos: Number.NaN,
        vat_amount_centavos: Number.NaN,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      },
    ];

    const deliverables = computeBookkeepingDeliverables({
      entries: nanEntries,
      bankTransactions: [
        {
          id: 'btx-nan',
          transaction_date: '2026-11-18',
          description: 'Corrupt OCR Vendor',
          reference_no: 'SI-W2',
          debit_centavos: 10_000,
          credit_centavos: 0,
          running_balance_centavos: Number.NaN,
        },
      ],
      taxRegime: 'VAT_12',
      openingBalances: {
        bank_balance_centavos: 50_000,
        cash_on_hand_centavos: Number.NaN,
      },
    });

    expect(deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(10_000);
    expect(deliverables.bank_reconciliation.is_reconciled).toBe(true);
  });

  it('Regression: INCOMING entry with coa_code 4090 posts contra-revenue Sales Discounts and keeps TB/BS/Recon balanced', () => {
    const entries: BookkeepingEntryInput[] = [
      {
        id: 'sale-gross',
        document_category: 'SALES_SERVICE_INVOICE',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'INVOICE',
        merchant_or_counterparty: 'Regular Buyer',
        tin: '111-222-333-000',
        document_number: 'SI-100',
        transaction_date: '2026-11-10',
        coa_code: '4010',
        payment_channel: 'BANK',
        vat_classification: 'VATABLE',
        gross_centavos: 112_000,
        vatable_sales_centavos: 100_000,
        vat_amount_centavos: 12_000,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      },
      {
        id: 'sale-discount-4090',
        document_category: 'SALES_SERVICE_INVOICE',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'INVOICE',
        merchant_or_counterparty: 'Regular Buyer',
        tin: '111-222-333-000',
        document_number: 'CM-100',
        transaction_date: '2026-11-12',
        coa_code: '4090',
        payment_channel: 'BANK',
        vat_classification: 'VATABLE',
        gross_centavos: 11_200,
        vatable_sales_centavos: 10_000,
        vat_amount_centavos: 1_200,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
      },
    ];

    const deliverables = computeBookkeepingDeliverables({
      entries,
      taxRegime: 'VAT_12',
      openingBalances: { bank_balance_centavos: 50_000 },
    });

    const isStat = deliverables.financial_statements.income_statement;
    expect(isStat.sales_service_revenue_centavos).toBe(100_000);
    expect(isStat.sales_discounts_centavos).toBe(10_000);
    expect(isStat.net_sales_centavos).toBe(90_000);
    expect(deliverables.bir_tax_compliance.vat_summary.output_vat_centavos).toBe(10_800);
    expect(deliverables.trial_balance.unadjusted.is_balanced).toBe(true);
    expect(deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(deliverables.financial_statements.balance_sheet.assets.cash_in_bank_centavos).toBe(150_800);
    // Bank recon treats 4090 cash refund as outstanding payment (outflow), preserving equilibrium
    expect(deliverables.bank_reconciliation.deposits_in_transit_centavos).toBe(112_000);
    expect(deliverables.bank_reconciliation.outstanding_payments_centavos).toBe(11_200);
    expect(deliverables.bank_reconciliation.is_reconciled).toBe(true);
  });

  it('Regression: INVENTORY_FIXED_ASSET with coa_code 1200 and NON_CASH posts to Inventory (1200) / Equity (3020), not Depreciation (6090/1510)', () => {
    const invAdj: BookkeepingEntryInput = {
      id: 'inv-adj-1',
      document_category: 'INVENTORY_FIXED_ASSET',
      flow_direction: 'TREASURY',
      ra11976_doc_class: 'ASSET_INVENTORY_RECORD',
      merchant_or_counterparty: 'Year-End Physical Stock Count',
      tin: null,
      document_number: 'INV-202611',
      transaction_date: '2026-11-30',
      coa_code: '1200',
      payment_channel: 'NON_CASH',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 75_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 75_000,
      zero_rated_centavos: 0,
    };

    expect(resolveEffectiveSettlementChannel(invAdj)).toBe('NON_CASH');

    const deliverables = computeBookkeepingDeliverables({
      entries: [invAdj],
      taxRegime: 'NON_VAT_8',
    });

    const bs = deliverables.financial_statements.balance_sheet;
    expect(bs.assets.merchandise_inventory_centavos).toBe(75_000);
    expect(bs.assets.accumulated_depreciation_centavos).toBe(0);
    expect(deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(0);
    expect(bs.equity.retained_earnings_centavos).toBe(75_000);
    expect(bs.is_balanced).toBe(true);
  });

  it('Regression: entrySettlementCashAmount matches journal cash leg for PRIOR_TAX_OPENING_BALANCE (WHT) and OUTGOING (marketplace fee)', () => {
    const priorWithWht: BookkeepingEntryInput & { id: string } = {
      id: 'prior-wht-1',
      document_category: 'PRIOR_TAX_OPENING_BALANCE',
      flow_direction: 'PRIOR',
      ra11976_doc_class: 'PRIOR_TAX_FILING',
      merchant_or_counterparty: 'BIR Prior 2551Q',
      tin: null,
      document_number: '2551Q-Q3',
      transaction_date: '2026-11-05',
      coa_code: '2200',
      payment_channel: 'BANK',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 50_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 50_000,
      zero_rated_centavos: 0,
      withholding_tax_centavos: 2_000,
    };

    const outgoingWithMktFee: BookkeepingEntryInput & { id: string } = {
      id: 'exp-mktfee-1',
      document_category: 'EXPENSE_RECEIPT',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Office Warehouse',
      tin: '123-456-789-000',
      document_number: 'SI-EXP-20',
      transaction_date: '2026-11-06',
      coa_code: '6060',
      payment_channel: 'BANK',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 20_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 20_000,
      zero_rated_centavos: 0,
      marketplace_fee_centavos: 1_500,
    };

    const resPrior = computeBookkeepingDeliverables({
      entries: [priorWithWht],
      taxRegime: 'NON_VAT_8',
    });
    expect(resPrior.bank_reconciliation.outstanding_payments_centavos).toBe(50_000);
    expect(resPrior.bank_reconciliation.reconciliation_difference_centavos).toBe(0);
    expect(resPrior.bank_reconciliation.is_reconciled).toBe(true);

    const resExp = computeBookkeepingDeliverables({
      entries: [outgoingWithMktFee],
      taxRegime: 'NON_VAT_8',
    });
    expect(resExp.bank_reconciliation.outstanding_payments_centavos).toBe(20_000);
    expect(resExp.bank_reconciliation.reconciliation_difference_centavos).toBe(0);
    expect(resExp.bank_reconciliation.is_reconciled).toBe(true);

    // Also verify bank transaction matching uses exact cash legs (50_000 and 20_000)
    const matched = matchBankTransactionsToBookkeeping(
      [
        {
          id: 'btx-prior',
          transaction_date: '2026-11-05',
          description: 'BIR 2551Q Debit',
          reference_no: '2551Q-Q3',
          debit_centavos: 50_000,
          credit_centavos: 0,
          running_balance_centavos: -50_000,
        },
        {
          id: 'btx-exp',
          transaction_date: '2026-11-06',
          description: 'Office Warehouse',
          reference_no: 'SI-EXP-20',
          debit_centavos: 20_000,
          credit_centavos: 0,
          running_balance_centavos: -70_000,
        },
      ],
      [priorWithWht, outgoingWithMktFee],
    );
    expect(matched.every((m) => m.match_status === 'MATCHED_RECEIPT')).toBe(true);
  });

  it('Regression: PRIOR_TAX_OPENING_BALANCE with coa_code 1020/1030 and NON_CASH establishes opening bank/e-wallet balance cleanly in Bank Recon', () => {
    const priorBankOpening: BookkeepingEntryInput = {
      id: 'prior-1020-noncash',
      document_category: 'PRIOR_TAX_OPENING_BALANCE',
      flow_direction: 'PRIOR',
      ra11976_doc_class: 'PRIOR_TAX_FILING',
      merchant_or_counterparty: 'Opening BDO Balance',
      tin: null,
      document_number: 'OPEN-BDO-1',
      transaction_date: '2026-11-01',
      coa_code: '1020',
      payment_channel: 'NON_CASH',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 75_000,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 75_000,
      zero_rated_centavos: 0,
    };

    const deliverables = computeBookkeepingDeliverables({
      entries: [priorBankOpening],
      taxRegime: 'NON_VAT_8',
    });

    expect(deliverables.financial_statements.balance_sheet.assets.cash_in_bank_centavos).toBe(75_000);
    expect(deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(deliverables.bank_reconciliation.statement_ending_balance_centavos).toBe(75_000);
    expect(deliverables.bank_reconciliation.reconciliation_difference_centavos).toBe(0);
    expect(deliverables.bank_reconciliation.is_reconciled).toBe(true);
  });

  it('Regression: OUTGOING entry with accidental cash/bank COA (1020) falls back to 6080 and keeps Bank Recon balanced', () => {
    const misroutedOutgoing: BookkeepingEntryInput = {
      id: 'out-1020-fallback',
      document_category: 'EXPENSE_RECEIPT',
      flow_direction: 'OUTGOING',
      ra11976_doc_class: 'INVOICE',
      merchant_or_counterparty: 'Misc Cash Vendor',
      tin: null,
      document_number: 'SI-MISC-1',
      transaction_date: '2026-11-12',
      coa_code: '1020',
      payment_channel: 'CASH',
      vat_classification: 'VAT_EXEMPT',
      gross_centavos: 12_500,
      vatable_sales_centavos: 0,
      vat_amount_centavos: 0,
      vat_exempt_centavos: 12_500,
      zero_rated_centavos: 0,
    };

    const deliverables = computeBookkeepingDeliverables({
      entries: [misroutedOutgoing],
      taxRegime: 'NON_VAT_8',
      openingBalances: { cash_on_hand_centavos: 50_000 },
    });

    expect(deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(12_500);
    expect(deliverables.financial_statements.balance_sheet.assets.cash_in_bank_centavos).toBe(0);
    expect(deliverables.bank_reconciliation.reconciliation_difference_centavos).toBe(0);
    expect(deliverables.bank_reconciliation.is_reconciled).toBe(true);
  });
});
