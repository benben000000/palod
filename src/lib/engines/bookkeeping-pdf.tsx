import React from 'react';
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { NON_CAS_WORKING_PAPER_BANNER } from './bookkeeping';
import { formatPhpAscii } from './centavos';
import type { BookkeepingDeliverables } from './bookkeeping-types';

const PALOD_COLORS = {
  cobalt: '#1D3557',
  midnightInk: '#0F1D30',
  darkInk: '#111E32',
  mutedInk: '#52627A',
  coolPaper: '#F4F6F9',
  washBlue: '#EBF0F7',
  ruleBlue: '#D5DFEC',
  mango: '#E5A00D',
  flagRed: '#A61E2A',
  white: '#FFFFFF',
};

const styles = StyleSheet.create({
  page: {
    padding: 24,
    fontFamily: 'Helvetica',
    fontSize: 8.5,
    color: PALOD_COLORS.midnightInk,
    backgroundColor: PALOD_COLORS.white,
  },
  banner: {
    backgroundColor: PALOD_COLORS.cobalt,
    padding: 12,
    borderRadius: 4,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: PALOD_COLORS.white,
  },
  bannerSub: {
    fontSize: 8,
    color: PALOD_COLORS.washBlue,
    marginTop: 2,
  },
  mangoTag: {
    backgroundColor: PALOD_COLORS.mango,
    color: PALOD_COLORS.darkInk,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 3,
    fontSize: 8,
    fontWeight: 'bold',
  },
  sectionBox: {
    border: `1pt solid ${PALOD_COLORS.ruleBlue}`,
    borderRadius: 4,
    padding: 10,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 10,
    fontWeight: 'bold',
    color: PALOD_COLORS.cobalt,
    borderBottom: `1pt solid ${PALOD_COLORS.ruleBlue}`,
    paddingBottom: 4,
    marginBottom: 6,
  },
  kpiGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  kpiCard: {
    width: '24%',
    backgroundColor: PALOD_COLORS.coolPaper,
    border: `1pt solid ${PALOD_COLORS.ruleBlue}`,
    borderRadius: 3,
    padding: 6,
  },
  kpiLabel: {
    fontSize: 7,
    color: PALOD_COLORS.mutedInk,
    marginBottom: 2,
  },
  kpiValue: {
    fontSize: 9.5,
    fontWeight: 'bold',
    color: PALOD_COLORS.midnightInk,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2.5,
    borderBottom: `0.5pt solid ${PALOD_COLORS.coolPaper}`,
  },
  rowBold: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3.5,
    borderTop: `1pt solid ${PALOD_COLORS.cobalt}`,
    marginTop: 2,
    fontWeight: 'bold',
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: PALOD_COLORS.washBlue,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottom: `1pt solid ${PALOD_COLORS.ruleBlue}`,
    fontWeight: 'bold',
    fontSize: 7.5,
    color: PALOD_COLORS.cobalt,
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderBottom: `0.5pt solid ${PALOD_COLORS.ruleBlue}`,
    fontSize: 7.5,
  },
  colCode: { width: '10%' },
  colName: { width: '46%' },
  colAmt: { width: '22%', textAlign: 'right' },
  twoCol: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  halfCol: {
    width: '49%',
  },
  alertBox: {
    backgroundColor: PALOD_COLORS.coolPaper,
    borderLeft: `3pt solid ${PALOD_COLORS.flagRed}`,
    padding: 6,
    marginBottom: 4,
  },
  alertText: {
    fontSize: 7.5,
    color: PALOD_COLORS.flagRed,
  },
  noteText: {
    fontSize: 7.5,
    color: PALOD_COLORS.mutedInk,
    marginBottom: 2,
  },
  footer: {
    marginTop: 8,
    paddingTop: 6,
    borderTop: `1pt solid ${PALOD_COLORS.ruleBlue}`,
    fontSize: 7,
    color: PALOD_COLORS.mutedInk,
  },
});

function toPdfAscii(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/\u20B1/g, 'PHP ').replace(/[^\x20-\x7E]/g, ' ');
}

export async function renderBookkeepingPdf(params: {
  businessName: string;
  tin: string | null;
  deliverables: BookkeepingDeliverables;
  periodLabel?: string;
  watermarkLocked?: boolean;
}): Promise<Buffer> {
  const { deliverables } = params;
  const exec = deliverables.executive_report;
  const leak = deliverables.payout_leak_summary;
  const periodLabel = toPdfAscii(params.periodLabel ?? exec.period_label);
  const businessName = toPdfAscii(params.businessName || exec.business_name);
  const tin = toPdfAscii(params.tin ?? exec.tin ?? 'N/A');
  const isStat = deliverables.financial_statements.income_statement;
  const bs = deliverables.financial_statements.balance_sheet;
  const cf = deliverables.financial_statements.cash_flow;
  const recon = deliverables.bank_reconciliation;
  const tax = deliverables.bir_tax_compliance;
  const tbAdj = deliverables.trial_balance.adjusted;
  const tbUnadj = deliverables.trial_balance.unadjusted;

  const doc = (
    <Document>
      {/* PAGE 1: Executive Report, Cash Position, Anomalies & BIR Tax Compliance */}
      <Page size="A4" style={styles.page}>
        <View style={styles.banner}>
          <View>
            <Text style={styles.bannerTitle}>{businessName} - Bookkeeping Report</Text>
            <Text style={styles.bannerSub}>
              TIN: {tin} | Period: {periodLabel} | Regime: {exec.tax_regime}
            </Text>
            <Text style={styles.bannerSub}>Generated (Asia/Manila): {toPdfAscii(exec.generated_at_manila)}</Text>
          </View>
          <Text style={styles.mangoTag}>
            {params.watermarkLocked ? 'WATERMARKED PREVIEW' : 'PALOD WORKING PAPER'}
          </Text>
        </View>

        <View style={styles.alertBox}>
          <Text style={styles.noteText}>{toPdfAscii(NON_CAS_WORKING_PAPER_BANNER)}</Text>
        </View>

        {leak && leak.marketplace_orders_count > 0 ? (
          <View style={styles.sectionBox}>
            <Text style={styles.sectionTitle}>Marketplace Payout Leak & Fee Clawback Summary</Text>
            <View style={styles.row}>
              <Text>Marketplace Gross Sales ({leak.marketplace_orders_count} orders)</Text>
              <Text>{formatPhpAscii(leak.marketplace_gross_sales_centavos)}</Text>
            </View>
            <View style={styles.row}>
              <Text>Platform Commissions & Service Fees</Text>
              <Text>{formatPhpAscii(leak.platform_fees_and_commissions_centavos)}</Text>
            </View>
            <View style={styles.row}>
              <Text>Shipping Clawback Overcharges</Text>
              <Text>{formatPhpAscii(leak.shipping_clawback_centavos)}</Text>
            </View>
            <View style={styles.row}>
              <Text>RR 16-2023 Withholding Tax (CWT 1400)</Text>
              <Text>{formatPhpAscii(leak.withholding_tax_cwt_centavos)}</Text>
            </View>
            <View style={styles.rowBold}>
              <Text>Net Expected Payout ({leak.leak_pct_of_gross.toFixed(2)}% Total Leak)</Text>
              <Text>{formatPhpAscii(leak.net_expected_payout_centavos)}</Text>
            </View>
          </View>
        ) : null}

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>1. Executive Summary & Headline Metrics</Text>
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Net Sales / Revenue</Text>
              <Text style={styles.kpiValue}>{formatPhpAscii(exec.headline_metrics.gross_sales_centavos)}</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Total Expenses & Tax</Text>
              <Text style={styles.kpiValue}>{formatPhpAscii(exec.headline_metrics.total_expenses_centavos)}</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Net Income</Text>
              <Text style={styles.kpiValue}>{formatPhpAscii(exec.headline_metrics.net_income_centavos)}</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Ending Cash Position</Text>
              <Text style={styles.kpiValue}>{formatPhpAscii(exec.headline_metrics.ending_cash_total_centavos)}</Text>
            </View>
          </View>

          <View style={styles.twoCol}>
            <View style={styles.halfCol}>
              <View style={styles.row}>
                <Text>Cash on Hand (1010)</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.cash_on_hand_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>Cash in Bank (1020)</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.cash_in_bank_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>E-Wallet GCash/Maya (1030)</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.ewallet_balance_centavos)}</Text>
              </View>
            </View>
            <View style={styles.halfCol}>
              <View style={styles.row}>
                <Text>Accounts Receivable (1100)</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.accounts_receivable_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>Accounts Payable (2010)</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.accounts_payable_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>Cumulative YTD Gross Sales</Text>
                <Text>{formatPhpAscii(exec.headline_metrics.cumulative_ytd_gross_sales_centavos)}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>2. Key Highlights & Audit Flags</Text>
          {exec.deterministic_highlights.map((h, i) => (
            <Text key={`hl-${i}`} style={styles.noteText}>
              - {toPdfAscii(h)}
            </Text>
          ))}
          <View style={{ marginTop: 6 }}>
            <Text style={{ fontWeight: 'bold', fontSize: 8, marginBottom: 4 }}>
              Document Audit: {exec.anomalies.included_entries_count} included / {exec.anomalies.excluded_entries_count} excluded | Needs Review: {exec.anomalies.needs_review_count} | Math Mismatch: {exec.anomalies.math_mismatch_count} | Duplicates: {exec.anomalies.duplicate_suspect_count}
            </Text>
            {exec.anomalies.flag_summaries.map((flag, i) => (
              <View key={`flg-${i}`} style={styles.alertBox}>
                <Text style={styles.alertText}>{toPdfAscii(flag)}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>3. Philippine BIR / RA 11976 Tax Compliance Summary</Text>
          <View style={styles.twoCol}>
            <View style={styles.halfCol}>
              <View style={styles.row}>
                <Text>Primary Invoices (RA 11976)</Text>
                <Text>{tax.ra11976_summary.primary_invoice_count}</Text>
              </View>
              <View style={styles.row}>
                <Text>Supplementary Receipts</Text>
                <Text>{tax.ra11976_summary.supplementary_receipt_count}</Text>
              </View>
              <View style={styles.row}>
                <Text>Output VAT Payable (12%)</Text>
                <Text>{formatPhpAscii(tax.vat_summary.output_vat_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>Claimable Input VAT</Text>
                <Text>{formatPhpAscii(tax.vat_summary.claimable_input_vat_centavos)}</Text>
              </View>
              <View style={styles.rowBold}>
                <Text>Net VAT Payable</Text>
                <Text>{formatPhpAscii(tax.vat_summary.net_vat_payable_centavos)}</Text>
              </View>
            </View>
            <View style={styles.halfCol}>
              <View style={styles.row}>
                <Text>8% Flat Income Tax</Text>
                <Text>{formatPhpAscii(tax.income_tax_summary.eight_percent_tax_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>3% Percentage Tax</Text>
                <Text>{formatPhpAscii(tax.income_tax_summary.percentage_tax_3_pct_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>Graduated Income Tax Est.</Text>
                <Text>{formatPhpAscii(tax.income_tax_summary.graduated_income_tax_centavos)}</Text>
              </View>
              <View style={styles.row}>
                <Text>PHP 3M VAT Threshold Usage</Text>
                <Text>{tax.vat_threshold_tracker.utilization_pct.toFixed(2)}% ({tax.vat_threshold_tracker.status})</Text>
              </View>
              <View style={styles.rowBold}>
                <Text>Net Income/Pct Tax After CWT</Text>
                <Text>{formatPhpAscii(tax.income_tax_summary.net_tax_payable_after_cwt_centavos)}</Text>
              </View>
            </View>
          </View>
          {tax.ra11976_summary.compliance_warnings.map((w, idx) => (
            <View key={`tax-warn-${idx}`} style={[styles.alertBox, { marginTop: 4 }]}>
              <Text style={styles.alertText}>{toPdfAscii(w)}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.footer}>{toPdfAscii(exec.disclaimer)}</Text>
      </Page>

      {/* PAGE 2: Financial Statements (Income Statement, Balance Sheet, Cash Flow) */}
      <Page size="A4" style={styles.page}>
        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>4. Income Statement (Profit & Loss) - {periodLabel}</Text>
          <View style={styles.row}>
            <Text>Sales / Service Revenue (4010)</Text>
            <Text>{formatPhpAscii(isStat.sales_service_revenue_centavos)}</Text>
          </View>
          <View style={styles.row}>
            <Text>Marketplace Sales Revenue (4020)</Text>
            <Text>{formatPhpAscii(isStat.marketplace_revenue_centavos)}</Text>
          </View>
          <View style={styles.row}>
            <Text>Less: Sales Discounts & Allowances (4090)</Text>
            <Text>{formatPhpAscii(-isStat.sales_discounts_centavos)}</Text>
          </View>
          <View style={styles.rowBold}>
            <Text>Net Sales</Text>
            <Text>{formatPhpAscii(isStat.net_sales_centavos)}</Text>
          </View>
          <View style={styles.row}>
            <Text>Less: Cost of Goods Sold (5010)</Text>
            <Text>{formatPhpAscii(isStat.cost_of_goods_sold_centavos)}</Text>
          </View>
          <View style={styles.rowBold}>
            <Text>Gross Profit</Text>
            <Text>{formatPhpAscii(isStat.gross_profit_centavos)}</Text>
          </View>
          {isStat.operating_expenses_by_account.map((opex) => (
            <View key={opex.coa_code} style={styles.row}>
              <Text>
                {opex.coa_code} - {toPdfAscii(opex.account_name)}
              </Text>
              <Text>{formatPhpAscii(opex.amount_centavos)}</Text>
            </View>
          ))}
          <View style={styles.row}>
            <Text>Total Operating Expenses</Text>
            <Text>{formatPhpAscii(isStat.total_operating_expenses_centavos)}</Text>
          </View>
          <View style={styles.row}>
            <Text>Income / Percentage Tax Provision (7010)</Text>
            <Text>{formatPhpAscii(isStat.tax_provision_centavos)}</Text>
          </View>
          <View style={styles.rowBold}>
            <Text>Net Income</Text>
            <Text>{formatPhpAscii(isStat.net_income_centavos)}</Text>
          </View>
        </View>

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>
            5. Balance Sheet (Equation Balanced: {bs.is_balanced ? 'YES' : 'NO'})
          </Text>
          <View style={styles.twoCol}>
            <View style={styles.halfCol}>
              <Text style={{ fontWeight: 'bold', marginBottom: 4, color: PALOD_COLORS.cobalt }}>ASSETS</Text>
              <View style={styles.row}><Text>Cash on Hand (1010)</Text><Text>{formatPhpAscii(bs.assets.cash_on_hand_centavos)}</Text></View>
              <View style={styles.row}><Text>Cash in Bank (1020)</Text><Text>{formatPhpAscii(bs.assets.cash_in_bank_centavos)}</Text></View>
              <View style={styles.row}><Text>E-Wallet (1030)</Text><Text>{formatPhpAscii(bs.assets.ewallet_balance_centavos)}</Text></View>
              <View style={styles.row}><Text>Accounts Receivable (1100)</Text><Text>{formatPhpAscii(bs.assets.accounts_receivable_centavos)}</Text></View>
              <View style={styles.row}><Text>Merchandise Inventory (1200)</Text><Text>{formatPhpAscii(bs.assets.merchandise_inventory_centavos)}</Text></View>
              <View style={styles.row}><Text>Input VAT Claimable (1300)</Text><Text>{formatPhpAscii(bs.assets.input_vat_claimable_centavos)}</Text></View>
              <View style={styles.row}><Text>Creditable WHT (1400)</Text><Text>{formatPhpAscii(bs.assets.creditable_withholding_tax_centavos)}</Text></View>
              <View style={styles.row}><Text>Net Property & Equipment (1500-1510)</Text><Text>{formatPhpAscii(bs.assets.net_property_equipment_centavos)}</Text></View>
              <View style={styles.rowBold}><Text>TOTAL ASSETS</Text><Text>{formatPhpAscii(bs.assets.total_assets_centavos)}</Text></View>
            </View>
            <View style={styles.halfCol}>
              <Text style={{ fontWeight: 'bold', marginBottom: 4, color: PALOD_COLORS.cobalt }}>LIABILITIES & EQUITY</Text>
              <View style={styles.row}><Text>Accounts Payable (2010)</Text><Text>{formatPhpAscii(bs.liabilities.accounts_payable_centavos)}</Text></View>
              <View style={styles.row}><Text>Output VAT Payable (2100)</Text><Text>{formatPhpAscii(bs.liabilities.output_vat_payable_centavos)}</Text></View>
              <View style={styles.row}><Text>Income/Pct Tax Payable (2200)</Text><Text>{formatPhpAscii(bs.liabilities.income_percentage_tax_payable_centavos)}</Text></View>
              <View style={styles.row}><Text>Statutory Payable (2300)</Text><Text>{formatPhpAscii(bs.liabilities.statutory_contributions_payable_centavos)}</Text></View>
              <View style={styles.row}><Text>Withholding Tax Payable (2310)</Text><Text>{formatPhpAscii(bs.liabilities.withholding_tax_payable_centavos)}</Text></View>
              <View style={styles.row}><Text>Owner Capital (3010)</Text><Text>{formatPhpAscii(bs.equity.owners_capital_centavos)}</Text></View>
              <View style={styles.row}><Text>Retained Earnings (3020)</Text><Text>{formatPhpAscii(bs.equity.retained_earnings_centavos)}</Text></View>
              <View style={styles.row}><Text>Current Period Net Income</Text><Text>{formatPhpAscii(bs.equity.current_period_net_income_centavos)}</Text></View>
              <View style={styles.rowBold}><Text>TOTAL LIAB. & EQUITY</Text><Text>{formatPhpAscii(bs.total_liabilities_and_equity_centavos)}</Text></View>
            </View>
          </View>
        </View>

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>6. Cash Flow Summary</Text>
          <View style={styles.row}><Text>Beginning Cash, Bank & E-Wallet</Text><Text>{formatPhpAscii(cf.beginning_cash_total_centavos)}</Text></View>
          <View style={styles.row}><Text>Operating Cash Inflows</Text><Text>{formatPhpAscii(cf.operating_inflows_centavos)}</Text></View>
          <View style={styles.row}><Text>Operating Cash Outflows</Text><Text>{formatPhpAscii(-cf.operating_outflows_centavos)}</Text></View>
          <View style={styles.row}><Text>Investing Cash Flow (Equipment)</Text><Text>{formatPhpAscii(cf.investing_cash_flow_centavos)}</Text></View>
          <View style={styles.row}><Text>Financing Cash Flow (Capital)</Text><Text>{formatPhpAscii(cf.financing_cash_flow_centavos)}</Text></View>
          <View style={styles.rowBold}><Text>Ending Cash, Bank & E-Wallet</Text><Text>{formatPhpAscii(cf.ending_cash_total_centavos)}</Text></View>
        </View>
      </Page>

      {/* PAGE 3: Adjusted Trial Balance & Bank Reconciliation */}
      <Page size="A4" style={styles.page}>
        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>
            7. Adjusted Trial Balance (Unadjusted: {tbUnadj.is_balanced ? 'BALANCED' : 'UNBALANCED'} | Adjusted: {tbAdj.is_balanced ? 'BALANCED' : 'UNBALANCED'})
          </Text>
          <View style={styles.tableHeader}>
            <Text style={styles.colCode}>COA</Text>
            <Text style={styles.colName}>Account Name</Text>
            <Text style={styles.colAmt}>Debit Balance</Text>
            <Text style={styles.colAmt}>Credit Balance</Text>
          </View>
          {tbAdj.rows.map((r) => (
            <View key={r.coa_code} style={styles.tableRow}>
              <Text style={styles.colCode}>{r.coa_code}</Text>
              <Text style={styles.colName}>{toPdfAscii(r.account_name)}</Text>
              <Text style={styles.colAmt}>
                {r.debit_balance_centavos > 0 ? formatPhpAscii(r.debit_balance_centavos) : '-'}
              </Text>
              <Text style={styles.colAmt}>
                {r.credit_balance_centavos > 0 ? formatPhpAscii(r.credit_balance_centavos) : '-'}
              </Text>
            </View>
          ))}
          <View style={[styles.tableRow, { fontWeight: 'bold', borderTop: `1pt solid ${PALOD_COLORS.cobalt}` }]}>
            <Text style={styles.colCode}>TOTAL</Text>
            <Text style={styles.colName}>Trial Balance Equilibrium</Text>
            <Text style={styles.colAmt}>{formatPhpAscii(tbAdj.total_debits_centavos)}</Text>
            <Text style={styles.colAmt}>{formatPhpAscii(tbAdj.total_credits_centavos)}</Text>
          </View>
        </View>

        <View style={styles.sectionBox}>
          <Text style={styles.sectionTitle}>
            8. Bank & E-Wallet Reconciliation (Matched: {recon.matched_count} | Unmatched: {recon.unmatched_expense_count + recon.unmatched_deposit_count})
          </Text>
          <View style={styles.twoCol}>
            <View style={styles.halfCol}>
              <View style={styles.row}><Text>Statement Ending Balance</Text><Text>{formatPhpAscii(recon.statement_ending_balance_centavos)}</Text></View>
              <View style={styles.row}><Text>Add: Deposits in Transit</Text><Text>{formatPhpAscii(recon.deposits_in_transit_centavos)}</Text></View>
              <View style={styles.row}><Text>Less: Outstanding Payments</Text><Text>{formatPhpAscii(recon.outstanding_payments_centavos)}</Text></View>
              <View style={styles.rowBold}><Text>Adjusted Bank Balance</Text><Text>{formatPhpAscii(recon.adjusted_bank_balance_centavos)}</Text></View>
            </View>
            <View style={styles.halfCol}>
              <View style={styles.row}><Text>Book Ending Bank & E-Wallet</Text><Text>{formatPhpAscii(recon.book_ending_bank_ewallet_centavos)}</Text></View>
              <View style={styles.row}><Text>Add: Unrecorded Bank Credits</Text><Text>{formatPhpAscii(recon.unrecorded_bank_credits_centavos)}</Text></View>
              <View style={styles.row}><Text>Less: Unrecorded Bank Charges</Text><Text>{formatPhpAscii(recon.unrecorded_bank_charges_centavos)}</Text></View>
              <View style={styles.rowBold}><Text>Adjusted Book Balance</Text><Text>{formatPhpAscii(recon.adjusted_book_balance_centavos)}</Text></View>
            </View>
          </View>
          <View style={[styles.row, { marginTop: 4 }]}>
            <Text style={{ fontWeight: 'bold' }}>Reconciliation Difference</Text>
            <Text style={{ fontWeight: 'bold' }}>{formatPhpAscii(recon.reconciliation_difference_centavos)}</Text>
          </View>
        </View>

        <Text style={styles.footer}>{toPdfAscii(exec.disclaimer)}</Text>
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}
