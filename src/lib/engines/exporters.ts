import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import type { WorkspaceDetail } from '@/lib/bouncer/workspace-repo';
import { NON_CAS_WORKING_PAPER_BANNER, computeBookkeepingDeliverables } from './bookkeeping';
import type {
  BookkeepingDeliverables,
  BookkeepingEntryRecord,
  BookkeepingRunRecord,
  SpecialJournalKind,
} from './bookkeeping-types';
import type { BirShieldComputedItem, BirShieldDeliverables } from './bir-shield';
import type { LegalShieldComputedItem, LegalShieldDeliverables } from './legal-shield';
import type { ComputedPayrollProItem } from './ph-payroll';
import type { PresyoComputedBomItem, PresyoDeliverables } from './presyo-costing';
import { centavosToPesosNumber, formatPhp } from './centavos';
import { sanitizeSpreadsheetCell, toSanitizedCsv } from './export-sanitizer';
import type { PnlSummary, TaxRegime } from './vat-pnl';

export type BookkeepingExportDetail = WorkspaceDetail & {
  bookkeeping_entries?: BookkeepingEntryRecord[];
  bookkeeping_runs?: BookkeepingRunRecord[];
  bir_shield_items?: BirShieldComputedItem[];
  legal_shield_items?: LegalShieldComputedItem[];
  presyo_bom_items?: PresyoComputedBomItem[];
};

const SPECIAL_JOURNAL_ORDER: readonly SpecialJournalKind[] = [
  'CASH_RECEIPTS',
  'CASH_DISBURSEMENTS',
  'SALES',
  'PURCHASES',
  'GENERAL',
];

function resolveBookkeepingDeliverables(detail: BookkeepingExportDetail): BookkeepingDeliverables | null {
  const latestRun = detail.bookkeeping_runs?.[0];
  if (latestRun?.deliverables) {
    return latestRun.deliverables;
  }
  const metaDeliverables = (
    detail.workspace.metadata as { bookkeeping_deliverables?: BookkeepingDeliverables; tax_regime?: TaxRegime }
  )?.bookkeeping_deliverables;
  if (metaDeliverables) {
    return metaDeliverables;
  }
  if ((detail.bookkeeping_entries?.length ?? 0) > 0) {
    const metaTaxRegime =
      (detail.workspace.metadata as { tax_regime?: TaxRegime })?.tax_regime ?? 'VAT_12';
    return computeBookkeepingDeliverables({
      entries: detail.bookkeeping_entries ?? [],
      bankTransactions: detail.bank_transactions,
      taxRegime: metaTaxRegime,
    });
  }
  return null;
}

function hasBookkeepingData(detail: BookkeepingExportDetail): boolean {
  const hasMetaDeliverables = Boolean(
    (detail.workspace.metadata as { bookkeeping_deliverables?: BookkeepingDeliverables })?.bookkeeping_deliverables,
  );
  return (
    (detail.bookkeeping_entries?.length ?? 0) > 0 ||
    (detail.bookkeeping_runs?.length ?? 0) > 0 ||
    hasMetaDeliverables
  );
}

const WATERMARK_MASK = '[WATERMARKED KALIWAAN PREVIEW - UNLOCK FULL LEDGER]';

function isWatermarkLocked(detail: BookkeepingExportDetail): boolean {
  return Boolean((detail.workspace.metadata as { watermark_locked?: boolean })?.watermark_locked);
}

function getRa10173PurgeCert(detail: BookkeepingExportDetail): {
  certificate_code?: string;
  purged_at_manila?: string;
  purged_files_count?: number;
} | null {
  const cert = (
    detail.workspace.metadata as {
      ra10173_deletion_certificate?: {
        certificate_code?: string;
        purged_at_manila?: string;
        purged_files_count?: number;
      };
    }
  )?.ra10173_deletion_certificate;
  return cert ?? null;
}

export function computeLedgerIntegrityDigest(
  detail: BookkeepingExportDetail,
  deliverables: BookkeepingDeliverables,
): string {
  const canonicalEntries = (detail.bookkeeping_entries ?? []).map((e) => [
    e.id,
    e.transaction_date,
    e.document_category,
    e.coa_code,
    e.gross_centavos,
    e.vat_amount_centavos,
    e.withholding_tax_centavos,
    e.provenance ?? 'OCR_VERIFIED',
    e.include_in_books,
  ]);
  const payload = JSON.stringify({
    workspace_id: detail.workspace.id,
    period: deliverables.executive_report.period_label,
    adjusted_debits: deliverables.trial_balance.adjusted.total_debits_centavos,
    adjusted_credits: deliverables.trial_balance.adjusted.total_credits_centavos,
    entries: canonicalEntries,
  });
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function buildBookkeepingCsvBuffer(
  detail: BookkeepingExportDetail,
  deliverables: BookkeepingDeliverables,
  section?: string,
): Buffer {
  const normalizedSection = section === 'reconcile-ledger' ? 'recon' : (section ?? 'entries');
  const locked = isWatermarkLocked(detail);
  const digest = computeLedgerIntegrityDigest(detail, deliverables);
  const purgeCert = getRa10173PurgeCert(detail);

  if (normalizedSection === 'executive') {
    const exec = deliverables.executive_report;
    const leak = deliverables.payout_leak_summary;
    const headers = ['Section', 'Metric / Item', 'Value', 'Notes'];
    const rows: Array<Array<string | number | boolean | null>> = [
      ['Notice', 'Classification', NON_CAS_WORKING_PAPER_BANNER, ''],
      ['Profile', 'Business Name', exec.business_name, exec.period_label],
      ['Profile', 'TIN', exec.tin ?? 'N/A', exec.tax_regime],
      ['Profile', 'Generated At (Manila)', exec.generated_at_manila, ''],
      ['Integrity', 'Ledger SHA-256 Digest', digest, locked ? WATERMARK_MASK : 'VERIFIED'],
      ...(purgeCert?.certificate_code
        ? [
            [
              'RA 10173',
              'Raw File Purge Certificate',
              `${purgeCert.certificate_code} (${purgeCert.purged_files_count ?? 0} files purged @ ${purgeCert.purged_at_manila ?? ''})`,
              'DATA_PRIVACY_COMPLIANT',
            ],
          ]
        : []),
      ['Headline', 'Net Sales / Revenue (PHP)', centavosToPesosNumber(exec.headline_metrics.gross_sales_centavos), ''],
      ['Headline', 'Total Expenses & Tax (PHP)', centavosToPesosNumber(exec.headline_metrics.total_expenses_centavos), ''],
      ['Headline', 'Net Income (PHP)', centavosToPesosNumber(exec.headline_metrics.net_income_centavos), ''],
      ['Cash Position', 'Ending Cash Total (PHP)', centavosToPesosNumber(exec.headline_metrics.ending_cash_total_centavos), ''],
      ['Cash Position', 'Cash on Hand 1010 (PHP)', centavosToPesosNumber(exec.headline_metrics.cash_on_hand_centavos), ''],
      ['Cash Position', 'Cash in Bank 1020 (PHP)', centavosToPesosNumber(exec.headline_metrics.cash_in_bank_centavos), ''],
      ['Cash Position', 'E-Wallet 1030 (PHP)', centavosToPesosNumber(exec.headline_metrics.ewallet_balance_centavos), ''],
      ['Balances', 'Accounts Receivable 1100 (PHP)', centavosToPesosNumber(exec.headline_metrics.accounts_receivable_centavos), ''],
      ['Balances', 'Accounts Payable 2010 (PHP)', centavosToPesosNumber(exec.headline_metrics.accounts_payable_centavos), ''],
      ['YTD', 'Cumulative YTD Gross Sales (PHP)', centavosToPesosNumber(exec.headline_metrics.cumulative_ytd_gross_sales_centavos), ''],
      ...(leak && leak.marketplace_orders_count > 0
        ? [
            ['Payout Leak', 'Marketplace Gross Sales (PHP)', centavosToPesosNumber(leak.marketplace_gross_sales_centavos), `${leak.marketplace_orders_count} orders`],
            ['Payout Leak', 'Platform Commissions & Fees (PHP)', centavosToPesosNumber(leak.platform_fees_and_commissions_centavos), ''],
            ['Payout Leak', 'Shipping Clawback (PHP)', centavosToPesosNumber(leak.shipping_clawback_centavos), ''],
            ['Payout Leak', 'RR 16-2023 Withholding Tax CWT (PHP)', centavosToPesosNumber(leak.withholding_tax_cwt_centavos), ''],
            ['Payout Leak', 'Total Payout Leak (PHP)', centavosToPesosNumber(leak.total_leak_centavos), `${leak.leak_pct_of_gross.toFixed(2)}%`],
            ['Payout Leak', 'Net Expected Payout (PHP)', centavosToPesosNumber(leak.net_expected_payout_centavos), ''],
          ]
        : []),
      ['Anomalies', 'Needs Review Count', exec.anomalies.needs_review_count, ''],
      ['Anomalies', 'Math Mismatch Count', exec.anomalies.math_mismatch_count, ''],
      ['Anomalies', 'Duplicate Suspect Count', exec.anomalies.duplicate_suspect_count, ''],
      ...exec.anomalies.flag_summaries.map((f, i) => ['Flag', `Alert ${i + 1}`, f, '']),
      ['Notice', 'Disclaimer', exec.disclaimer, ''],
    ];
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'journals') {
    const headers = [
      'Journal',
      'Entry ID',
      'Source',
      'Date',
      'Reference',
      'Counterparty',
      'COA Code',
      'Account Name',
      'Debit (PHP)',
      'Credit (PHP)',
      'Description',
    ];
    const rows: Array<Array<string | number>> = [];
    for (const kind of SPECIAL_JOURNAL_ORDER) {
      for (const je of deliverables.journals[kind]) {
        for (const line of je.lines) {
          rows.push([
            je.journal_kind,
            je.id,
            je.entry_source,
            je.date,
            locked ? WATERMARK_MASK : je.reference,
            locked ? WATERMARK_MASK : je.counterparty,
            line.coa_code,
            line.account_name,
            centavosToPesosNumber(line.debit_centavos),
            centavosToPesosNumber(line.credit_centavos),
            locked ? WATERMARK_MASK : je.description,
          ]);
        }
      }
    }
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'ledger') {
    const headers = [
      'COA Code',
      'Account Name',
      'Date',
      'Journal',
      'Reference',
      'Description',
      'Debit (PHP)',
      'Credit (PHP)',
      'Running Balance (PHP)',
    ];
    const rows: Array<Array<string | number>> = [];
    for (const acct of deliverables.general_ledger) {
      for (const p of acct.postings) {
        rows.push([
          acct.coa_code,
          acct.account_name,
          p.date,
          p.journal_kind,
          p.reference,
          p.description,
          centavosToPesosNumber(p.debit_centavos),
          centavosToPesosNumber(p.credit_centavos),
          centavosToPesosNumber(p.running_balance_centavos),
        ]);
      }
    }
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'trial_balance') {
    const headers = [
      'Snapshot',
      'COA Code',
      'Account Name',
      'Type',
      'Period Debits (PHP)',
      'Period Credits (PHP)',
      'Debit Balance (PHP)',
      'Credit Balance (PHP)',
    ];
    const rows: Array<Array<string | number>> = [];
    for (const [label, snap] of [
      ['UNADJUSTED', deliverables.trial_balance.unadjusted] as const,
      ['ADJUSTED', deliverables.trial_balance.adjusted] as const,
    ]) {
      for (const r of snap.rows) {
        rows.push([
          label,
          r.coa_code,
          r.account_name,
          r.account_type,
          centavosToPesosNumber(r.period_debits_centavos),
          centavosToPesosNumber(r.period_credits_centavos),
          centavosToPesosNumber(r.debit_balance_centavos),
          centavosToPesosNumber(r.credit_balance_centavos),
        ]);
      }
      rows.push([
        label,
        'TOTAL',
        snap.is_balanced ? 'BALANCED' : 'UNBALANCED',
        '',
        '',
        '',
        centavosToPesosNumber(snap.total_debits_centavos),
        centavosToPesosNumber(snap.total_credits_centavos),
      ]);
    }
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'statements') {
    const isStat = deliverables.financial_statements.income_statement;
    const bs = deliverables.financial_statements.balance_sheet;
    const cf = deliverables.financial_statements.cash_flow;
    const headers = ['Statement', 'Line Item', 'Amount (PHP)'];
    const rows: Array<Array<string | number>> = [
      ['Income Statement', 'Sales / Service Revenue (4010)', centavosToPesosNumber(isStat.sales_service_revenue_centavos)],
      ['Income Statement', 'Marketplace Revenue (4020)', centavosToPesosNumber(isStat.marketplace_revenue_centavos)],
      ['Income Statement', 'Less: Sales Discounts (4090)', centavosToPesosNumber(-isStat.sales_discounts_centavos)],
      ['Income Statement', 'Net Sales', centavosToPesosNumber(isStat.net_sales_centavos)],
      ['Income Statement', 'Cost of Goods Sold (5010)', centavosToPesosNumber(isStat.cost_of_goods_sold_centavos)],
      ['Income Statement', 'Gross Profit', centavosToPesosNumber(isStat.gross_profit_centavos)],
      ...isStat.operating_expenses_by_account.map((o) => [
        'Income Statement',
        `${o.coa_code} ${o.account_name}`,
        centavosToPesosNumber(o.amount_centavos),
      ]),
      ['Income Statement', 'Total Operating Expenses', centavosToPesosNumber(isStat.total_operating_expenses_centavos)],
      ['Income Statement', 'Tax Provision (7010)', centavosToPesosNumber(isStat.tax_provision_centavos)],
      ['Income Statement', 'Net Income', centavosToPesosNumber(isStat.net_income_centavos)],
      ['Balance Sheet', 'Cash on Hand (1010)', centavosToPesosNumber(bs.assets.cash_on_hand_centavos)],
      ['Balance Sheet', 'Cash in Bank (1020)', centavosToPesosNumber(bs.assets.cash_in_bank_centavos)],
      ['Balance Sheet', 'E-Wallet (1030)', centavosToPesosNumber(bs.assets.ewallet_balance_centavos)],
      ['Balance Sheet', 'Accounts Receivable (1100)', centavosToPesosNumber(bs.assets.accounts_receivable_centavos)],
      ['Balance Sheet', 'Merchandise Inventory (1200)', centavosToPesosNumber(bs.assets.merchandise_inventory_centavos)],
      ['Balance Sheet', 'Input VAT Claimable (1300)', centavosToPesosNumber(bs.assets.input_vat_claimable_centavos)],
      ['Balance Sheet', 'Creditable WHT (1400)', centavosToPesosNumber(bs.assets.creditable_withholding_tax_centavos)],
      ['Balance Sheet', 'Net Property & Equipment (1500-1510)', centavosToPesosNumber(bs.assets.net_property_equipment_centavos)],
      ['Balance Sheet', 'Total Assets', centavosToPesosNumber(bs.assets.total_assets_centavos)],
      ['Balance Sheet', 'Accounts Payable (2010)', centavosToPesosNumber(bs.liabilities.accounts_payable_centavos)],
      ['Balance Sheet', 'Output VAT Payable (2100)', centavosToPesosNumber(bs.liabilities.output_vat_payable_centavos)],
      ['Balance Sheet', 'Income/Pct Tax Payable (2200)', centavosToPesosNumber(bs.liabilities.income_percentage_tax_payable_centavos)],
      ['Balance Sheet', 'Total Liabilities', centavosToPesosNumber(bs.liabilities.total_liabilities_centavos)],
      ['Balance Sheet', 'Total Equity', centavosToPesosNumber(bs.equity.total_equity_centavos)],
      ['Balance Sheet', 'Total Liabilities & Equity', centavosToPesosNumber(bs.total_liabilities_and_equity_centavos)],
      ['Cash Flow', 'Beginning Cash Total', centavosToPesosNumber(cf.beginning_cash_total_centavos)],
      ['Cash Flow', 'Net Operating Cash Flow', centavosToPesosNumber(cf.net_operating_cash_flow_centavos)],
      ['Cash Flow', 'Investing Cash Flow', centavosToPesosNumber(cf.investing_cash_flow_centavos)],
      ['Cash Flow', 'Financing Cash Flow', centavosToPesosNumber(cf.financing_cash_flow_centavos)],
      ['Cash Flow', 'Ending Cash Total', centavosToPesosNumber(cf.ending_cash_total_centavos)],
    ];
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'recon') {
    const recon = deliverables.bank_reconciliation;
    const headers = ['Date', 'Description', 'Reference', 'Debit (PHP)', 'Credit (PHP)', 'Match Status', 'Matched Counterparty'];
    const rows: Array<Array<string | number>> = recon.lines.map((l) => [
      l.transaction_date,
      locked ? WATERMARK_MASK : l.description,
      locked ? WATERMARK_MASK : (l.reference_no ?? ''),
      centavosToPesosNumber(l.debit_centavos),
      centavosToPesosNumber(l.credit_centavos),
      l.match_status,
      locked ? WATERMARK_MASK : (l.matched_counterparty ?? ''),
    ]);
    rows.push(['SUMMARY', 'Statement Ending Balance', '', '', centavosToPesosNumber(recon.statement_ending_balance_centavos), '', '']);
    rows.push(['SUMMARY', 'Book Ending Bank & E-Wallet', '', '', centavosToPesosNumber(recon.book_ending_bank_ewallet_centavos), '', '']);
    rows.push(['SUMMARY', 'Adjusted Bank Balance', '', '', centavosToPesosNumber(recon.adjusted_bank_balance_centavos), '', '']);
    rows.push(['SUMMARY', 'Adjusted Book Balance', '', '', centavosToPesosNumber(recon.adjusted_book_balance_centavos), '', '']);
    rows.push(['SUMMARY', 'Reconciliation Difference', '', '', centavosToPesosNumber(recon.reconciliation_difference_centavos), recon.is_reconciled ? 'RECONCILED' : 'VARIANCE', '']);
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (normalizedSection === 'tax') {
    const tax = deliverables.bir_tax_compliance;
    const headers = ['Section', 'Item', 'Value'];
    const rows: Array<Array<string | number | boolean>> = [
      ['Regime', 'Tax Regime', tax.tax_regime],
      ['RA 11976', 'Primary Invoice Count', tax.ra11976_summary.primary_invoice_count],
      ['RA 11976', 'Supplementary Receipt Count', tax.ra11976_summary.supplementary_receipt_count],
      ['RA 11976', 'Disallowed Input VAT from Supplementary Receipts (PHP)', centavosToPesosNumber(tax.ra11976_summary.disallowed_input_vat_centavos)],
      ['VAT', 'Output VAT Payable (PHP)', centavosToPesosNumber(tax.vat_summary.output_vat_centavos)],
      ['VAT', 'Claimable Input VAT (PHP)', centavosToPesosNumber(tax.vat_summary.claimable_input_vat_centavos)],
      ['VAT', 'Net VAT Payable (PHP)', centavosToPesosNumber(tax.vat_summary.net_vat_payable_centavos)],
      ['Income Tax', '8% Flat Tax (PHP)', centavosToPesosNumber(tax.income_tax_summary.eight_percent_tax_centavos)],
      ['Income Tax', '3% Percentage Tax (PHP)', centavosToPesosNumber(tax.income_tax_summary.percentage_tax_3_pct_centavos)],
      ['Income Tax', 'Graduated Income Tax Est. (PHP)', centavosToPesosNumber(tax.income_tax_summary.graduated_income_tax_centavos)],
      ['Threshold', 'Cumulative YTD Gross Sales (PHP)', centavosToPesosNumber(tax.vat_threshold_tracker.cumulative_ytd_gross_sales_centavos)],
      ['Threshold', 'PHP 3M VAT Threshold Alert', tax.vat_threshold_tracker.vat_threshold_alert],
      ['Threshold', 'Threshold Status', tax.vat_threshold_tracker.status],
      ...tax.ra11976_summary.compliance_warnings.map((w, i) => ['Warning', `Notice ${i + 1}`, w]),
    ];
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  // Default: Document Entries + Executive Summary CSV
  const entries = detail.bookkeeping_entries ?? [];
  const headers = [
    'Date',
    'Category',
    'Flow Direction',
    'RA 11976 Class',
    'Merchant / Counterparty',
    'TIN',
    'Document Number',
    'COA Code',
    'Payment Channel',
    'Gross (PHP)',
    'VATable Sales (PHP)',
    'VAT Amount (PHP)',
    'VAT-Exempt (PHP)',
    'Zero-Rated (PHP)',
    'Withholding Tax (PHP)',
    'Math Mismatch',
    'Duplicate Suspect',
    'Needs Review',
    'Include in Books',
    'Provenance',
    'Notes',
  ];
  const rows = entries.map((e) => [
    e.transaction_date,
    e.document_category,
    e.flow_direction,
    e.ra11976_doc_class,
    locked ? WATERMARK_MASK : e.merchant_or_counterparty,
    locked ? WATERMARK_MASK : (e.tin ?? ''),
    locked ? WATERMARK_MASK : (e.document_number ?? ''),
    e.coa_code,
    e.payment_channel,
    centavosToPesosNumber(e.gross_centavos),
    centavosToPesosNumber(e.vatable_sales_centavos),
    centavosToPesosNumber(e.vat_amount_centavos),
    centavosToPesosNumber(e.vat_exempt_centavos),
    centavosToPesosNumber(e.zero_rated_centavos),
    centavosToPesosNumber(e.withholding_tax_centavos),
    e.math_mismatch ? 'YES' : 'NO',
    e.duplicate_suspect ? 'YES' : 'NO',
    e.needs_review ? 'YES' : 'NO',
    e.include_in_books ? 'YES' : 'NO',
    e.is_user_edited ? 'USER_EDITED' : (e.provenance ?? 'OCR_VERIFIED'),
    e.notes ?? '',
  ]);
  return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
}

export function buildWorkspaceCsvBuffer(detail: BookkeepingExportDetail, card?: string): Buffer {
  const agent = detail.workspace.agent_code;

  if (agent === 'accountant') {
    if (hasBookkeepingData(detail)) {
      const deliverables = resolveBookkeepingDeliverables(detail);
      if (deliverables) {
        return buildBookkeepingCsvBuffer(detail, deliverables, card);
      }
    }

    // Legacy Resibo fallback (preserved for SEC-08 and existing receipt_rows workspaces)
    if (card === 'reconcile-ledger' && detail.bank_transactions.length > 0) {
      const headers = ['Date', 'Description', 'Reference', 'Debit (PHP)', 'Credit (PHP)', 'Match Status'];
      const rows = detail.bank_transactions.map((b) => [
        b.transaction_date,
        b.description,
        b.reference_no ?? '',
        centavosToPesosNumber(b.debit_centavos),
        centavosToPesosNumber(b.credit_centavos),
        b.match_status,
      ]);
      return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
    }

    const headers = [
      'Date',
      'Merchant',
      'TIN',
      'OR/SI Number',
      'BIR Category',
      'VAT Class',
      'Gross (PHP)',
      'VATable Sales (PHP)',
      'Input VAT (PHP)',
      'Include in P&L',
    ];
    const rows = detail.receipt_rows.map((r) => [
      r.transaction_date,
      r.merchant_name,
      r.tin ?? '',
      r.or_si_number ?? '',
      r.bir_category,
      r.vat_classification,
      centavosToPesosNumber(r.gross_centavos),
      centavosToPesosNumber(r.vatable_sales_centavos),
      centavosToPesosNumber(r.vat_amount_centavos),
      r.include_in_pnl ? 'YES' : 'NO',
    ]);
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (agent === 'legal') {
    const legItems =
      detail.legal_shield_items ??
      ((detail.workspace.metadata as { legal_shield_deliverables?: LegalShieldDeliverables })?.legal_shield_deliverables?.items ?? []);
    const headers = [
      'Workflow',
      'Counterparty / Staff',
      'Document Ref',
      'Due / Dishonor Date',
      'Principal (PHP)',
      'Accrued Interest (PHP)',
      'Total Collectible / Exposure (PHP)',
      'BP 22 Deadline',
      'Small Claims',
      'Barangay KP7',
      'NTE 5d Deadline',
      'Severity',
      'Recommended Action',
    ];
    const rows = legItems.map((it) => [
      it.workflow_mode,
      it.counterparty_name,
      it.document_ref ?? '',
      it.due_or_dishonor_date ?? it.issue_date ?? '',
      centavosToPesosNumber(it.principal_centavos),
      centavosToPesosNumber(it.accrued_interest_centavos),
      centavosToPesosNumber(it.total_collectible_centavos),
      it.bp22_five_day_deadline ?? '',
      it.small_claims_eligible ? 'YES' : 'NO',
      it.barangay_kp_required ? 'YES' : 'NO',
      it.nte_five_day_deadline ?? '',
      it.risk_severity,
      it.recommended_action_text,
    ]);
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  if (agent === 'socmed') {
    const presyoItems =
      detail.presyo_bom_items ??
      ((detail.workspace.metadata as { presyo_deliverables?: PresyoDeliverables })?.presyo_deliverables?.items ?? []);
    if (presyoItems.length > 0 && card !== 'legacy-socmed') {
      const headers = [
        'SKU / Dish',
        'Ingredients',
        'AP Cost (PHP)',
        'Yield %',
        'EP Cost (PHP)',
        'Unit BOM (PHP)',
        'Current Price (PHP)',
        'Walk-In SRP (PHP)',
        'Shopee SRP (PHP)',
        'TikTok SRP (PHP)',
        'GrabFood SRP (PHP)',
        'Net Profit Now (PHP)',
        'Live Floor (PHP)',
        'Max Voucher (PHP)',
        'Margin Bleed',
        'Promo & Host Cue',
      ];
      const rows = presyoItems.map((p) => [
        p.sku_or_dish_name,
        p.ingredient_summary,
        centavosToPesosNumber(p.ap_raw_cost_centavos),
        p.yield_pct,
        centavosToPesosNumber(p.ep_true_cost_centavos),
        centavosToPesosNumber(p.total_unit_bom_centavos),
        centavosToPesosNumber(p.current_selling_price_centavos),
        centavosToPesosNumber(p.walkin_srp_centavos),
        centavosToPesosNumber(p.shopee_srp_centavos),
        centavosToPesosNumber(p.tiktok_srp_centavos),
        centavosToPesosNumber(p.grabfood_srp_centavos),
        centavosToPesosNumber(p.net_profit_at_current_centavos),
        centavosToPesosNumber(p.live_floor_price_centavos),
        centavosToPesosNumber(p.max_safe_voucher_centavos),
        p.margin_bleed_alert ? 'BLEED' : 'OK',
        p.live_host_cue,
      ]);
      return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
    }

    const headers = ['Day/No', 'Scheduled Date', 'Platform', 'Angle', 'Hook / Headline', 'Taglish Caption', 'English Caption', 'CTA', 'Hashtags'];
    const rows = detail.socmed_outputs.map((s) => [
      s.day_index,
      s.scheduled_date ?? '',
      s.platform,
      s.content_angle,
      s.headline_or_hook,
      s.taglish_caption,
      s.english_caption,
      s.cta_text,
      s.hashtags.join(' '),
    ]);
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  // payroll bulk disbursement CSV
  if (detail.payroll_run_items.length > 0) {
    const headers = ['Employee Name', 'GCash / Bank Account', 'Gross Pay (PHP)', 'Vale / Cash Advance (PHP)', 'Total Deductions (PHP)', 'Net Pay (PHP)'];
    const rows = detail.payroll_run_items.map((p) => {
      const vale = p.cash_advance_centavos ?? 0;
      return [
        p.employee_name,
        p.payout_account ?? 'CASH',
        centavosToPesosNumber(p.gross_pay_centavos),
        centavosToPesosNumber(vale),
        centavosToPesosNumber(p.sss_ee_centavos + p.philhealth_ee_centavos + p.pagibig_ee_centavos + p.withholding_tax_centavos + vale),
        centavosToPesosNumber(p.net_pay_centavos),
      ];
    });
    return Buffer.from(toSanitizedCsv(headers, rows), 'utf8');
  }

  const dtrHeaders = ['Employee', 'Work Date', 'Time In', 'Time Out', 'Worked Mins', 'OT Mins', 'ND Mins', 'Day Type'];
  const dtrRows = detail.dtr_rows.map((d) => [
    d.employee_name_raw,
    d.work_date,
    d.time_in ?? '',
    d.time_out ?? '',
    d.worked_minutes,
    d.overtime_minutes,
    d.night_diff_minutes,
    d.day_type,
  ]);
  return Buffer.from(toSanitizedCsv(dtrHeaders, dtrRows), 'utf8');
}

function appendBookkeepingXlsxSheets(
  wb: XLSX.WorkBook,
  detail: BookkeepingExportDetail,
  deliverables: BookkeepingDeliverables,
): void {
  const exec = deliverables.executive_report;
  const leak = deliverables.payout_leak_summary;
  const locked = isWatermarkLocked(detail);
  const digest = computeLedgerIntegrityDigest(detail, deliverables);
  const purgeCert = getRa10173PurgeCert(detail);

  // 1. Executive Report
  const execSheet = [
    ['Palod Philippine MSME Bookkeeping - Executive Report', '', ''],
    ['Notice', sanitizeSpreadsheetCell(NON_CAS_WORKING_PAPER_BANNER), ''],
    ['Business Name', sanitizeSpreadsheetCell(exec.business_name), ''],
    ['TIN', sanitizeSpreadsheetCell(exec.tin ?? 'N/A'), ''],
    ['Period', sanitizeSpreadsheetCell(exec.period_label), sanitizeSpreadsheetCell(exec.tax_regime)],
    ['Generated (Asia/Manila)', sanitizeSpreadsheetCell(exec.generated_at_manila), ''],
    ['Ledger SHA-256 Digest', sanitizeSpreadsheetCell(digest), locked ? sanitizeSpreadsheetCell(WATERMARK_MASK) : 'VERIFIED'],
    ...(purgeCert?.certificate_code
      ? [
          [
            'RA 10173 Purge Certificate',
            sanitizeSpreadsheetCell(purgeCert.certificate_code),
            sanitizeSpreadsheetCell(`${purgeCert.purged_files_count ?? 0} files purged @ ${purgeCert.purged_at_manila ?? ''}`),
          ],
        ]
      : []),
    ['', '', ''],
    ['Headline Metrics', 'Amount (PHP)', 'Notes'],
    ['Net Sales / Revenue', centavosToPesosNumber(exec.headline_metrics.gross_sales_centavos), ''],
    ['Total Expenses & Tax', centavosToPesosNumber(exec.headline_metrics.total_expenses_centavos), ''],
    ['Net Income', centavosToPesosNumber(exec.headline_metrics.net_income_centavos), ''],
    ['Ending Cash Total', centavosToPesosNumber(exec.headline_metrics.ending_cash_total_centavos), ''],
    ['Cash on Hand (1010)', centavosToPesosNumber(exec.headline_metrics.cash_on_hand_centavos), ''],
    ['Cash in Bank (1020)', centavosToPesosNumber(exec.headline_metrics.cash_in_bank_centavos), ''],
    ['E-Wallet (1030)', centavosToPesosNumber(exec.headline_metrics.ewallet_balance_centavos), ''],
    ['Accounts Receivable (1100)', centavosToPesosNumber(exec.headline_metrics.accounts_receivable_centavos), ''],
    ['Accounts Payable (2010)', centavosToPesosNumber(exec.headline_metrics.accounts_payable_centavos), ''],
    ['Cumulative YTD Gross Sales', centavosToPesosNumber(exec.headline_metrics.cumulative_ytd_gross_sales_centavos), ''],
    ...(leak && leak.marketplace_orders_count > 0
      ? [
          ['Marketplace Gross Sales', centavosToPesosNumber(leak.marketplace_gross_sales_centavos), `${leak.marketplace_orders_count} orders`],
          ['Platform Commissions & Fees', centavosToPesosNumber(leak.platform_fees_and_commissions_centavos), ''],
          ['Shipping Clawback', centavosToPesosNumber(leak.shipping_clawback_centavos), ''],
          ['RR 16-2023 CWT', centavosToPesosNumber(leak.withholding_tax_cwt_centavos), ''],
          ['Total Payout Leak', centavosToPesosNumber(leak.total_leak_centavos), `${leak.leak_pct_of_gross.toFixed(2)}%`],
        ]
      : []),
    ['', '', ''],
    ['Anomalies & Highlights', 'Value', ''],
    ['Needs Review Count', exec.anomalies.needs_review_count, ''],
    ['Math Mismatch Count', exec.anomalies.math_mismatch_count, ''],
    ['Duplicate Suspect Count', exec.anomalies.duplicate_suspect_count, ''],
    ['Unmatched Bank Lines', exec.anomalies.unmatched_bank_lines_count, ''],
    ...exec.anomalies.flag_summaries.map((f, i) => [`Flag ${i + 1}`, sanitizeSpreadsheetCell(f), '']),
    ...exec.deterministic_highlights.map((h, i) => [`Highlight ${i + 1}`, sanitizeSpreadsheetCell(h), '']),
    ['Disclaimer', sanitizeSpreadsheetCell(exec.disclaimer), ''],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(execSheet), 'Executive Report');

  // 2. Journals
  const journalsSheet: Array<Array<string | number>> = [
    ['Journal', 'Entry ID', 'Source', 'Date', 'Reference', 'Counterparty', 'COA Code', 'Account Name', 'Debit (PHP)', 'Credit (PHP)', 'Description'],
  ];
  for (const kind of SPECIAL_JOURNAL_ORDER) {
    for (const je of deliverables.journals[kind]) {
      for (const line of je.lines) {
        journalsSheet.push([
          sanitizeSpreadsheetCell(je.journal_kind),
          sanitizeSpreadsheetCell(je.id),
          sanitizeSpreadsheetCell(je.entry_source),
          sanitizeSpreadsheetCell(je.date),
          sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : je.reference),
          sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : je.counterparty),
          sanitizeSpreadsheetCell(line.coa_code),
          sanitizeSpreadsheetCell(line.account_name),
          centavosToPesosNumber(line.debit_centavos),
          centavosToPesosNumber(line.credit_centavos),
          sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : je.description),
        ]);
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(journalsSheet), 'Journals');

  // 3. General Ledger
  const ledgerSheet: Array<Array<string | number>> = [
    ['COA Code', 'Account Name', 'Date', 'Journal', 'Reference', 'Description', 'Debit (PHP)', 'Credit (PHP)', 'Running Balance (PHP)'],
  ];
  for (const acct of deliverables.general_ledger) {
    for (const p of acct.postings) {
      ledgerSheet.push([
        sanitizeSpreadsheetCell(acct.coa_code),
        sanitizeSpreadsheetCell(acct.account_name),
        sanitizeSpreadsheetCell(p.date),
        sanitizeSpreadsheetCell(p.journal_kind),
        sanitizeSpreadsheetCell(p.reference),
        sanitizeSpreadsheetCell(p.description),
        centavosToPesosNumber(p.debit_centavos),
        centavosToPesosNumber(p.credit_centavos),
        centavosToPesosNumber(p.running_balance_centavos),
      ]);
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ledgerSheet), 'General Ledger');

  // 4. Trial Balance
  const tbSheet: Array<Array<string | number>> = [
    ['Snapshot', 'COA Code', 'Account Name', 'Type', 'Period Debits (PHP)', 'Period Credits (PHP)', 'Debit Balance (PHP)', 'Credit Balance (PHP)'],
  ];
  for (const [label, snap] of [
    ['UNADJUSTED', deliverables.trial_balance.unadjusted] as const,
    ['ADJUSTED', deliverables.trial_balance.adjusted] as const,
  ]) {
    for (const r of snap.rows) {
      tbSheet.push([
        label,
        sanitizeSpreadsheetCell(r.coa_code),
        sanitizeSpreadsheetCell(r.account_name),
        sanitizeSpreadsheetCell(r.account_type),
        centavosToPesosNumber(r.period_debits_centavos),
        centavosToPesosNumber(r.period_credits_centavos),
        centavosToPesosNumber(r.debit_balance_centavos),
        centavosToPesosNumber(r.credit_balance_centavos),
      ]);
    }
    tbSheet.push([
      label,
      'TOTAL',
      snap.is_balanced ? 'BALANCED' : 'UNBALANCED',
      '',
      '',
      '',
      centavosToPesosNumber(snap.total_debits_centavos),
      centavosToPesosNumber(snap.total_credits_centavos),
    ]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tbSheet), 'Trial Balance');

  // 5. Financial Statements
  const isStat = deliverables.financial_statements.income_statement;
  const bs = deliverables.financial_statements.balance_sheet;
  const cf = deliverables.financial_statements.cash_flow;
  const fsSheet: Array<Array<string | number>> = [
    ['Statement', 'Line Item', 'Amount (PHP)'],
    ['Income Statement', 'Sales / Service Revenue (4010)', centavosToPesosNumber(isStat.sales_service_revenue_centavos)],
    ['Income Statement', 'Marketplace Revenue (4020)', centavosToPesosNumber(isStat.marketplace_revenue_centavos)],
    ['Income Statement', 'Less: Sales Discounts (4090)', centavosToPesosNumber(-isStat.sales_discounts_centavos)],
    ['Income Statement', 'Net Sales', centavosToPesosNumber(isStat.net_sales_centavos)],
    ['Income Statement', 'Cost of Goods Sold (5010)', centavosToPesosNumber(isStat.cost_of_goods_sold_centavos)],
    ['Income Statement', 'Gross Profit', centavosToPesosNumber(isStat.gross_profit_centavos)],
    ...isStat.operating_expenses_by_account.map((o) => [
      'Income Statement',
      sanitizeSpreadsheetCell(`${o.coa_code} ${o.account_name}`),
      centavosToPesosNumber(o.amount_centavos),
    ]),
    ['Income Statement', 'Total Operating Expenses', centavosToPesosNumber(isStat.total_operating_expenses_centavos)],
    ['Income Statement', 'Tax Provision (7010)', centavosToPesosNumber(isStat.tax_provision_centavos)],
    ['Income Statement', 'Net Income', centavosToPesosNumber(isStat.net_income_centavos)],
    ['Balance Sheet', 'Cash on Hand (1010)', centavosToPesosNumber(bs.assets.cash_on_hand_centavos)],
    ['Balance Sheet', 'Cash in Bank (1020)', centavosToPesosNumber(bs.assets.cash_in_bank_centavos)],
    ['Balance Sheet', 'E-Wallet (1030)', centavosToPesosNumber(bs.assets.ewallet_balance_centavos)],
    ['Balance Sheet', 'Accounts Receivable (1100)', centavosToPesosNumber(bs.assets.accounts_receivable_centavos)],
    ['Balance Sheet', 'Merchandise Inventory (1200)', centavosToPesosNumber(bs.assets.merchandise_inventory_centavos)],
    ['Balance Sheet', 'Input VAT Claimable (1300)', centavosToPesosNumber(bs.assets.input_vat_claimable_centavos)],
    ['Balance Sheet', 'Creditable WHT (1400)', centavosToPesosNumber(bs.assets.creditable_withholding_tax_centavos)],
    ['Balance Sheet', 'Net Property & Equipment (1500-1510)', centavosToPesosNumber(bs.assets.net_property_equipment_centavos)],
    ['Balance Sheet', 'Total Assets', centavosToPesosNumber(bs.assets.total_assets_centavos)],
    ['Balance Sheet', 'Accounts Payable (2010)', centavosToPesosNumber(bs.liabilities.accounts_payable_centavos)],
    ['Balance Sheet', 'Output VAT Payable (2100)', centavosToPesosNumber(bs.liabilities.output_vat_payable_centavos)],
    ['Balance Sheet', 'Income/Pct Tax Payable (2200)', centavosToPesosNumber(bs.liabilities.income_percentage_tax_payable_centavos)],
    ['Balance Sheet', 'Statutory Payable (2300)', centavosToPesosNumber(bs.liabilities.statutory_contributions_payable_centavos)],
    ['Balance Sheet', 'WHT Payable (2310)', centavosToPesosNumber(bs.liabilities.withholding_tax_payable_centavos)],
    ['Balance Sheet', 'Total Liabilities', centavosToPesosNumber(bs.liabilities.total_liabilities_centavos)],
    ['Balance Sheet', 'Owner Capital (3010)', centavosToPesosNumber(bs.equity.owners_capital_centavos)],
    ['Balance Sheet', 'Retained Earnings (3020)', centavosToPesosNumber(bs.equity.retained_earnings_centavos)],
    ['Balance Sheet', 'Current Period Net Income', centavosToPesosNumber(bs.equity.current_period_net_income_centavos)],
    ['Balance Sheet', 'Total Equity', centavosToPesosNumber(bs.equity.total_equity_centavos)],
    ['Balance Sheet', 'Total Liabilities & Equity', centavosToPesosNumber(bs.total_liabilities_and_equity_centavos)],
    ['Cash Flow', 'Beginning Cash Total', centavosToPesosNumber(cf.beginning_cash_total_centavos)],
    ['Cash Flow', 'Operating Inflows', centavosToPesosNumber(cf.operating_inflows_centavos)],
    ['Cash Flow', 'Operating Outflows', centavosToPesosNumber(-cf.operating_outflows_centavos)],
    ['Cash Flow', 'Investing Cash Flow', centavosToPesosNumber(cf.investing_cash_flow_centavos)],
    ['Cash Flow', 'Financing Cash Flow', centavosToPesosNumber(cf.financing_cash_flow_centavos)],
    ['Cash Flow', 'Ending Cash Total', centavosToPesosNumber(cf.ending_cash_total_centavos)],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(fsSheet), 'Financial Statements');

  // 6. Bank Reconciliation
  const recon = deliverables.bank_reconciliation;
  const reconSheet: Array<Array<string | number>> = [
    ['Date', 'Description', 'Reference', 'Debit (PHP)', 'Credit (PHP)', 'Match Status', 'Matched Counterparty'],
    ...recon.lines.map((l) => [
      sanitizeSpreadsheetCell(l.transaction_date),
      sanitizeSpreadsheetCell(l.description),
      sanitizeSpreadsheetCell(l.reference_no ?? ''),
      centavosToPesosNumber(l.debit_centavos),
      centavosToPesosNumber(l.credit_centavos),
      sanitizeSpreadsheetCell(l.match_status),
      sanitizeSpreadsheetCell(l.matched_counterparty ?? ''),
    ]),
    ['', '', '', '', '', '', ''],
    ['Statement Ending Balance', centavosToPesosNumber(recon.statement_ending_balance_centavos), '', '', '', '', ''],
    ['Add: Deposits in Transit', centavosToPesosNumber(recon.deposits_in_transit_centavos), '', '', '', '', ''],
    ['Less: Outstanding Payments', centavosToPesosNumber(recon.outstanding_payments_centavos), '', '', '', '', ''],
    ['Adjusted Bank Balance', centavosToPesosNumber(recon.adjusted_bank_balance_centavos), '', '', '', '', ''],
    ['Book Ending Bank & E-Wallet', centavosToPesosNumber(recon.book_ending_bank_ewallet_centavos), '', '', '', '', ''],
    ['Adjusted Book Balance', centavosToPesosNumber(recon.adjusted_book_balance_centavos), '', '', '', '', ''],
    ['Reconciliation Difference', centavosToPesosNumber(recon.reconciliation_difference_centavos), '', '', '', '', ''],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reconSheet), 'Bank Reconciliation');

  // 7. BIR RA 11976 Tax
  const tax = deliverables.bir_tax_compliance;
  const taxSheet: Array<Array<string | number | boolean>> = [
    ['Section', 'Item', 'Value'],
    ['Regime', 'Tax Regime', sanitizeSpreadsheetCell(tax.tax_regime)],
    ['RA 11976', 'Primary Invoice Count', tax.ra11976_summary.primary_invoice_count],
    ['RA 11976', 'Supplementary Receipt Count', tax.ra11976_summary.supplementary_receipt_count],
    ['RA 11976', 'POS Z-Reading Count', tax.ra11976_summary.pos_z_reading_count],
    ['RA 11976', 'Disallowed Input VAT (PHP)', centavosToPesosNumber(tax.ra11976_summary.disallowed_input_vat_centavos)],
    ['VAT', 'VATable Sales (PHP)', centavosToPesosNumber(tax.vat_summary.vatable_sales_centavos)],
    ['VAT', 'VAT-Exempt Sales (PHP)', centavosToPesosNumber(tax.vat_summary.vat_exempt_sales_centavos)],
    ['VAT', 'Zero-Rated Sales (PHP)', centavosToPesosNumber(tax.vat_summary.zero_rated_sales_centavos)],
    ['VAT', 'Output VAT Payable (PHP)', centavosToPesosNumber(tax.vat_summary.output_vat_centavos)],
    ['VAT', 'Claimable Input VAT (PHP)', centavosToPesosNumber(tax.vat_summary.claimable_input_vat_centavos)],
    ['VAT', 'Net VAT Payable (PHP)', centavosToPesosNumber(tax.vat_summary.net_vat_payable_centavos)],
    ['Income Tax', 'Prior YTD Gross Sales (PHP)', centavosToPesosNumber(tax.income_tax_summary.prior_ytd_gross_sales_centavos)],
    ['Income Tax', 'Period Gross Sales (PHP)', centavosToPesosNumber(tax.income_tax_summary.period_gross_sales_centavos)],
    ['Income Tax', 'Cumulative YTD Gross Sales (PHP)', centavosToPesosNumber(tax.income_tax_summary.cumulative_ytd_gross_sales_centavos)],
    ['Income Tax', '8% Flat Tax (PHP)', centavosToPesosNumber(tax.income_tax_summary.eight_percent_tax_centavos)],
    ['Income Tax', '3% Percentage Tax (PHP)', centavosToPesosNumber(tax.income_tax_summary.percentage_tax_3_pct_centavos)],
    ['Income Tax', 'Graduated Income Tax Est. (PHP)', centavosToPesosNumber(tax.income_tax_summary.graduated_income_tax_centavos)],
    ['Income Tax', 'Creditable WHT (PHP)', centavosToPesosNumber(tax.income_tax_summary.creditable_withholding_tax_centavos)],
    ['Income Tax', 'WHT Remittable (PHP)', centavosToPesosNumber(tax.income_tax_summary.withholding_tax_remittable_centavos)],
    ['Threshold', 'VAT Registration Threshold (PHP)', centavosToPesosNumber(tax.vat_threshold_tracker.vat_threshold_centavos)],
    ['Threshold', 'Threshold Utilization (%)', tax.vat_threshold_tracker.utilization_pct],
    ['Threshold', 'VAT Threshold Alert', tax.vat_threshold_tracker.vat_threshold_alert ? 'TRUE' : 'FALSE'],
    ['Threshold', 'Status', sanitizeSpreadsheetCell(tax.vat_threshold_tracker.status)],
    ...tax.ra11976_summary.compliance_warnings.map((w, i) => [
      'Warning',
      `Notice ${i + 1}`,
      sanitizeSpreadsheetCell(w),
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(taxSheet), 'BIR RA 11976 Tax');

  // 8. Document Entries
  const entriesSheet: Array<Array<string | number>> = [
    [
      'Date',
      'Category',
      'Flow',
      'RA 11976 Class',
      'Merchant / Counterparty',
      'TIN',
      'Document No',
      'COA Code',
      'Channel',
      'Gross (PHP)',
      'VATable (PHP)',
      'VAT (PHP)',
      'Exempt (PHP)',
      'Zero-Rated (PHP)',
      'WHT (PHP)',
      'Math Mismatch',
      'Duplicate',
      'Needs Review',
      'Include',
      'Provenance',
      'Notes',
    ],
    ...(detail.bookkeeping_entries ?? []).map((e) => [
      sanitizeSpreadsheetCell(e.transaction_date),
      sanitizeSpreadsheetCell(e.document_category),
      sanitizeSpreadsheetCell(e.flow_direction),
      sanitizeSpreadsheetCell(e.ra11976_doc_class),
      sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : e.merchant_or_counterparty),
      sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : (e.tin ?? '')),
      sanitizeSpreadsheetCell(locked ? WATERMARK_MASK : (e.document_number ?? '')),
      sanitizeSpreadsheetCell(e.coa_code),
      sanitizeSpreadsheetCell(e.payment_channel),
      centavosToPesosNumber(e.gross_centavos),
      centavosToPesosNumber(e.vatable_sales_centavos),
      centavosToPesosNumber(e.vat_amount_centavos),
      centavosToPesosNumber(e.vat_exempt_centavos),
      centavosToPesosNumber(e.zero_rated_centavos),
      centavosToPesosNumber(e.withholding_tax_centavos),
      e.math_mismatch ? 'YES' : 'NO',
      e.duplicate_suspect ? 'YES' : 'NO',
      e.needs_review ? 'YES' : 'NO',
      e.include_in_books ? 'YES' : 'NO',
      sanitizeSpreadsheetCell(e.is_user_edited ? 'USER_EDITED' : (e.provenance ?? 'OCR_VERIFIED')),
      sanitizeSpreadsheetCell(e.notes ?? ''),
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(entriesSheet), 'Document Entries');
}

export function buildWorkspaceXlsxBuffer(detail: BookkeepingExportDetail): Buffer {
  const wb = XLSX.utils.book_new();
  const agent = detail.workspace.agent_code;

  if (agent === 'accountant') {
    if (hasBookkeepingData(detail)) {
      const deliverables = resolveBookkeepingDeliverables(detail);
      if (deliverables) {
        appendBookkeepingXlsxSheets(wb, detail, deliverables);
        const birDel = (detail.workspace.metadata as { bir_shield_deliverables?: BirShieldDeliverables })
          ?.bir_shield_deliverables;
        const birItems = detail.bir_shield_items ?? birDel?.items ?? [];
        if (birItems.length > 0) {
          const birSheet = [
            ['Kind', 'Counterparty / Agency', 'TIN', 'ATC / Form', 'Period End', 'Income Base / Gross (PHP)', 'Tax Claimed / Basic Due (PHP)', 'Total Exposure (PHP)', 'Status', 'eAFS Filename', 'Notes'],
            ...birItems.map((b) => [
              sanitizeSpreadsheetCell(b.item_kind),
              sanitizeSpreadsheetCell(b.counterparty_or_agency),
              sanitizeSpreadsheetCell(b.tin ?? ''),
              sanitizeSpreadsheetCell(b.atc_code ?? b.form_code ?? ''),
              sanitizeSpreadsheetCell(b.period_end),
              centavosToPesosNumber(b.income_payment_centavos),
              centavosToPesosNumber(b.tax_withheld_centavos || b.basic_tax_due_centavos),
              centavosToPesosNumber(b.total_exposure_centavos),
              sanitizeSpreadsheetCell(b.status_code),
              sanitizeSpreadsheetCell(b.eafs_filename ?? ''),
              sanitizeSpreadsheetCell(b.notes ?? ''),
            ]),
          ];
          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(birSheet), 'BIR 2307 & CMS Shield');
        }
        const arr = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
        return Buffer.from(arr);
      }
    }

    // Legacy Resibo fallback
    const receiptSheetData = [
      ['Date', 'Merchant', 'TIN', 'OR/SI', 'Category', 'VAT Class', 'Gross (PHP)', 'VATable (PHP)', 'VAT (PHP)', 'Include'],
      ...detail.receipt_rows.map((r) => [
        sanitizeSpreadsheetCell(r.transaction_date),
        sanitizeSpreadsheetCell(r.merchant_name),
        sanitizeSpreadsheetCell(r.tin ?? ''),
        sanitizeSpreadsheetCell(r.or_si_number ?? ''),
        sanitizeSpreadsheetCell(r.bir_category),
        sanitizeSpreadsheetCell(r.vat_classification),
        centavosToPesosNumber(r.gross_centavos),
        centavosToPesosNumber(r.vatable_sales_centavos),
        centavosToPesosNumber(r.vat_amount_centavos),
        r.include_in_pnl ? 'YES' : 'NO',
      ]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(receiptSheetData), 'Receipts');

    if (detail.bank_transactions.length > 0) {
      const reconData = [
        ['Date', 'Description', 'Reference', 'Debit (PHP)', 'Credit (PHP)', 'Status'],
        ...detail.bank_transactions.map((b) => [
          sanitizeSpreadsheetCell(b.transaction_date),
          sanitizeSpreadsheetCell(b.description),
          sanitizeSpreadsheetCell(b.reference_no ?? ''),
          centavosToPesosNumber(b.debit_centavos),
          centavosToPesosNumber(b.credit_centavos),
          sanitizeSpreadsheetCell(b.match_status),
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reconData), 'Reconciliation');
    }

    const pnlMeta = (detail.workspace.metadata as { pnl_summary?: PnlSummary }).pnl_summary;
    if (pnlMeta) {
      const pnlData = [
        ['Tingi Bookkeeping P&L Summary', ''],
        ['Gross Revenue', formatPhp(pnlMeta.gross_revenue_centavos)],
        ['Cost of Goods Sold', formatPhp(pnlMeta.cost_of_goods_centavos)],
        ['Operating Expenses', formatPhp(pnlMeta.operating_expenses_centavos)],
        ['Total Expenses', formatPhp(pnlMeta.total_expenses_centavos)],
        ['Net Income', formatPhp(pnlMeta.net_income_centavos)],
        ['Claimable Input VAT', formatPhp(pnlMeta.claimable_input_vat_centavos)],
        ['Est. Income / Percentage Tax', formatPhp(pnlMeta.estimated_income_tax_centavos || pnlMeta.estimated_percentage_tax_centavos)],
        ['Notice', sanitizeSpreadsheetCell(pnlMeta.disclaimer)],
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(pnlData), 'P&L Summary');
    }
  } else if (agent === 'legal') {
    const legDel = (detail.workspace.metadata as { legal_shield_deliverables?: LegalShieldDeliverables })
      ?.legal_shield_deliverables;
    const legItems = detail.legal_shield_items ?? legDel?.items ?? [];
    const arSheet = [
      ['Mode', 'Counterparty / Employee', 'Ref', 'Due / Issue Date', 'Principal (PHP)', 'Interest / Exposure (PHP)', 'Total (PHP)', 'BP 22 5d', 'Small Claims', 'KP Form 7', 'NTE 5d', 'Severity', 'Action'],
      ...legItems.map((it) => [
        sanitizeSpreadsheetCell(it.workflow_mode),
        sanitizeSpreadsheetCell(it.counterparty_name),
        sanitizeSpreadsheetCell(it.document_ref ?? ''),
        sanitizeSpreadsheetCell(it.due_or_dishonor_date ?? it.issue_date ?? ''),
        centavosToPesosNumber(it.principal_centavos),
        centavosToPesosNumber(it.accrued_interest_centavos),
        centavosToPesosNumber(it.total_collectible_centavos),
        sanitizeSpreadsheetCell(it.bp22_five_day_deadline ?? ''),
        it.small_claims_eligible ? 'YES' : 'NO',
        it.barangay_kp_required ? 'YES' : 'NO',
        sanitizeSpreadsheetCell(it.nte_five_day_deadline ?? ''),
        sanitizeSpreadsheetCell(it.risk_severity),
        sanitizeSpreadsheetCell(it.recommended_action_text),
      ]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(arSheet), 'Singil & Kontrata');

    if (legDel?.escalation_scripts?.length) {
      const scriptSheet = [
        ['Counterparty', 'Stage 1 Friendly Viber/SMS', 'Stage 2 Firm SOA', 'Stage 3 Final Demand Summary'],
        ...legDel.escalation_scripts.map((sc) => [
          sanitizeSpreadsheetCell(sc.counterparty),
          sanitizeSpreadsheetCell(sc.stage_1_friendly_viber),
          sanitizeSpreadsheetCell(sc.stage_2_firm_soa),
          sanitizeSpreadsheetCell(sc.stage_3_final_demand_summary),
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(scriptSheet), 'Escalation Scripts');
    }
  } else if (agent === 'socmed') {
    const presyoDel = (detail.workspace.metadata as { presyo_deliverables?: PresyoDeliverables })?.presyo_deliverables;
    const presyoItems = detail.presyo_bom_items ?? presyoDel?.items ?? [];
    if (presyoItems.length > 0) {
      const bomSheet = [
        ['SKU / Dish', 'Ingredients', 'AP Cost (PHP)', 'Yield %', 'EP Cost (PHP)', 'Packaging (PHP)', 'Total BOM (PHP)', 'Current SRP (PHP)', 'Walk-In SRP', 'Shopee SRP', 'TikTok SRP', 'GrabFood SRP', 'Net Profit Now (PHP)', 'Live Floor (PHP)', 'Max Safe Voucher (PHP)', 'Bleed Alert'],
        ...presyoItems.map((p) => [
          sanitizeSpreadsheetCell(p.sku_or_dish_name),
          sanitizeSpreadsheetCell(p.ingredient_summary),
          centavosToPesosNumber(p.ap_raw_cost_centavos),
          p.yield_pct,
          centavosToPesosNumber(p.ep_true_cost_centavos),
          centavosToPesosNumber(p.packaging_centavos),
          centavosToPesosNumber(p.total_unit_bom_centavos),
          centavosToPesosNumber(p.current_selling_price_centavos),
          centavosToPesosNumber(p.walkin_srp_centavos),
          centavosToPesosNumber(p.shopee_srp_centavos),
          centavosToPesosNumber(p.tiktok_srp_centavos),
          centavosToPesosNumber(p.grabfood_srp_centavos),
          centavosToPesosNumber(p.net_profit_at_current_centavos),
          centavosToPesosNumber(p.live_floor_price_centavos),
          centavosToPesosNumber(p.max_safe_voucher_centavos),
          p.margin_bleed_alert ? 'YES' : 'NO',
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bomSheet), 'Presyo BOM & SRPs');

      const cueSheet = [
        ['SKU / Dish', 'Margin-Locked Promo Offer', 'Live Host Cue Card'],
        ...presyoItems.map((p) => [
          sanitizeSpreadsheetCell(p.sku_or_dish_name),
          sanitizeSpreadsheetCell(p.promo_bundle_copy),
          sanitizeSpreadsheetCell(p.live_host_cue),
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cueSheet), 'Live Cues & Promos');
    }
    if (detail.socmed_outputs.length > 0) {
      const data = [
        ['Index', 'Scheduled Date', 'Platform', 'Angle', 'Hook / Headline', 'Taglish Caption', 'English Caption', 'CTA', 'Hashtags'],
        ...detail.socmed_outputs.map((s) => [
          s.day_index,
          sanitizeSpreadsheetCell(s.scheduled_date ?? ''),
          sanitizeSpreadsheetCell(s.platform),
          sanitizeSpreadsheetCell(s.content_angle),
          sanitizeSpreadsheetCell(s.headline_or_hook),
          sanitizeSpreadsheetCell(s.taglish_caption),
          sanitizeSpreadsheetCell(s.english_caption),
          sanitizeSpreadsheetCell(s.cta_text),
          sanitizeSpreadsheetCell(s.hashtags.join(' ')),
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'SocMed Campaign');
    }
  } else {
    const extItems = detail.payroll_run_items as Array<(typeof detail.payroll_run_items)[number] & Partial<ComputedPayrollProItem>>;
    const data = [
      ['Employee', 'Pay Type', 'Account', 'Gross (PHP)', 'De Minimis (PHP)', 'SSS EE', 'SSS ER', 'PhilHealth EE', 'Pag-IBIG EE', 'WHT 1601C', 'Vale (PHP)', 'Loans (PHP)', '13th-Mo (PHP)', 'Backpay (PHP)', 'Net Cutoff (PHP)'],
      ...extItems.map((p) => [
        sanitizeSpreadsheetCell(p.employee_name),
        sanitizeSpreadsheetCell(p.pay_type ?? 'DAILY'),
        sanitizeSpreadsheetCell(p.payout_account ?? 'CASH'),
        centavosToPesosNumber(p.gross_pay_centavos),
        centavosToPesosNumber(p.deminimis_exempt_centavos ?? 0),
        centavosToPesosNumber(p.sss_ee_centavos),
        centavosToPesosNumber(p.sss_er_centavos),
        centavosToPesosNumber(p.philhealth_ee_centavos),
        centavosToPesosNumber(p.pagibig_ee_centavos),
        centavosToPesosNumber(p.withholding_tax_centavos),
        centavosToPesosNumber(p.cash_advance_centavos ?? 0),
        centavosToPesosNumber(p.loan_deduction_centavos ?? 0),
        centavosToPesosNumber(p.thirteenth_month_centavos ?? 0),
        centavosToPesosNumber(p.final_backpay_net_centavos ?? 0),
        centavosToPesosNumber(p.net_pay_centavos),
      ]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Payroll Register');

    const remSheet = [
      ['Agency', 'Employee Share (PHP)', 'Employer Share (PHP)', 'Total Remittance (PHP)'],
      ['SSS (15% + MPF + EC)', centavosToPesosNumber(extItems.reduce((a, i) => a + i.sss_ee_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.sss_er_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.sss_ee_centavos + i.sss_er_centavos, 0))],
      ['PhilHealth (5%)', centavosToPesosNumber(extItems.reduce((a, i) => a + i.philhealth_ee_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.philhealth_er_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.philhealth_ee_centavos + i.philhealth_er_centavos, 0))],
      ['Pag-IBIG (HDMF)', centavosToPesosNumber(extItems.reduce((a, i) => a + i.pagibig_ee_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.pagibig_er_centavos, 0)), centavosToPesosNumber(extItems.reduce((a, i) => a + i.pagibig_ee_centavos + i.pagibig_er_centavos, 0))],
      ['BIR Form 1601-C WHT', centavosToPesosNumber(extItems.reduce((a, i) => a + i.withholding_tax_centavos, 0)), 0, centavosToPesosNumber(extItems.reduce((a, i) => a + i.withholding_tax_centavos, 0))],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(remSheet), 'Gov Remittances & 1601C');
  }

  const arr = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return Buffer.from(arr);
}
