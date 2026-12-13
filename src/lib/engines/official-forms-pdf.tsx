import React from 'react';
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { BIR_NON_TAX_AGENT_DISCLAIMER, type BirShieldDeliverables } from './bir-shield';
import { formatPhpAscii } from './centavos';
import { LEGAL_UPL_SELF_HELP_DISCLAIMER, type LegalShieldDeliverables } from './legal-shield';
import type { ComputedPayrollProItem, PayrollProSummary } from './ph-payroll';
import type { PresyoDeliverables } from './presyo-costing';
import type { PayrollRunItemRecord, PayrollRunRecord } from '@/lib/bouncer/data-adapter';

const s = StyleSheet.create({
  page: {
    padding: 26,
    fontFamily: 'Helvetica',
    fontSize: 8.8,
    color: '#0F1D30',
    lineHeight: 1.35,
  },
  banner: {
    border: '1pt solid #1D3557',
    backgroundColor: '#F4F6F9',
    padding: 8,
    marginBottom: 10,
  },
  h1: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#1D3557',
    marginBottom: 2,
  },
  h2: {
    fontSize: 10.5,
    fontWeight: 'bold',
    color: '#1D3557',
    marginTop: 8,
    marginBottom: 4,
    borderBottom: '1pt solid #D5DFEC',
    paddingBottom: 2,
  },
  box: {
    border: '1pt solid #CBD5E1',
    padding: 8,
    marginBottom: 8,
    borderRadius: 3,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 2.5,
  },
  tblHead: {
    flexDirection: 'row',
    backgroundColor: '#E8EFF7',
    borderBottom: '1pt solid #1D3557',
    padding: 4,
    fontWeight: 'bold',
    fontSize: 8,
  },
  tblRow: {
    flexDirection: 'row',
    borderBottom: '0.5pt solid #E2E8F0',
    padding: 4,
    fontSize: 8,
  },
  muted: {
    fontSize: 7.5,
    color: '#52627A',
  },
  warn: {
    border: '1pt solid #A61E2A',
    backgroundColor: '#FEF2F2',
    padding: 7,
    marginBottom: 8,
    color: '#7F1D1D',
    fontSize: 8,
  },
  jurat: {
    border: '1pt dashed #64748B',
    padding: 8,
    marginTop: 8,
    fontSize: 8,
  },
});

// -----------------------------------------------------------------------------
// 1. DESK 1: Auto-Filled BIR Form 1701Q/2550Q/2551Q, SAWT/eAFS, CMS & BPLS PDF
// -----------------------------------------------------------------------------
export async function renderBirShieldFormsPdf(params: {
  businessName: string;
  businessAddress?: string;
  tin: string | null;
  deliverables: BirShieldDeliverables;
}): Promise<Buffer> {
  const { deliverables } = params;
  const ret = deliverables.prefilled_return_summary;
  const form2307s = deliverables.items.filter((i) => i.item_kind === 'FORM_2307');
  const cmsItems = deliverables.items.filter((i) => i.item_kind === 'CMS_OPEN_CASE');
  const lgu = deliverables.lgu_bpls_summary;

  const doc = (
    <Document>
      <Page size="A4" style={s.page}>
        <View style={s.banner}>
          <Text style={s.h1}>AUTO-FILLED BIR FORM {ret.form_code} — WORKING COPY</Text>
          <Text>
            {params.businessName} | TIN: {params.tin ?? '000-000-000-000'} | {ret.period_label}
          </Text>
          <Text style={s.muted}>{BIR_NON_TAX_AGENT_DISCLAIMER}</Text>
        </View>

        {deliverables.cpa_handoff_triggered ? (
          <View style={s.warn}>
            <Text style={{ fontWeight: 'bold' }}>CRITICAL ESCALATION: LICENSED CPA / TAX COUNSEL REQUIRED</Text>
            {deliverables.cpa_handoff_reasons.map((r, i) => (
              <Text key={i}>- {r}</Text>
            ))}
          </View>
        ) : null}

        <Text style={s.h2}>Part I — Taxpayer Background Information (Pre-Filled for eBIRForms)</Text>
        <View style={s.box}>
          <View style={s.row}><Text>1. TIN:</Text><Text>{ret.tin}</Text></View>
          <View style={s.row}><Text>2. Registered Name:</Text><Text>{ret.taxpayer_name}</Text></View>
          <View style={s.row}><Text>3. Address:</Text><Text>{params.businessAddress ?? 'Metro Manila, Philippines'}</Text></View>
          <View style={s.row}><Text>4. Tax Regime / EOPT Tier:</Text><Text>{ret.tax_regime} ({deliverables.eopt_taxpayer_tier})</Text></View>
        </View>

        <Text style={s.h2}>Part II — Tax Computation &amp; Less: SAWT BIR Form 2307 Credits</Text>
        <View style={s.box}>
          <View style={s.row}><Text>Gross Sales / Receipts (Tax Base):</Text><Text>{formatPhpAscii(ret.gross_sales_centavos)}</Text></View>
          <View style={s.row}><Text>Less: 8% Allowable PHP 250,000 Deduction:</Text><Text>{formatPhpAscii(ret.allowable_250k_deduction_centavos)}</Text></View>
          <View style={s.row}><Text>Tax Due Before Creditable Withholding Tax:</Text><Text>{formatPhpAscii(ret.tax_due_before_2307_centavos)}</Text></View>
          <View style={s.row}><Text>Less: Creditable WHT (BIR Form 2307 / SAWT):</Text><Text>{formatPhpAscii(ret.less_2307_sawt_credits_centavos)}</Text></View>
          <View style={{ ...s.row, borderTop: '1pt solid #1D3557', paddingTop: 4, fontWeight: 'bold' }}>
            <Text>NET TAX PAYABLE (COPY TO eBIRForms {ret.form_code}):</Text>
            <Text>{formatPhpAscii(ret.net_tax_payable_centavos)}</Text>
          </View>
        </View>

        <Text style={s.h2}>RMC 43-2021 BIR eAFS Mandatory PDF Naming Manifest</Text>
        <View style={s.box}>
          <View style={s.row}><Text>File 1 (Income Tax Return):</Text><Text>{deliverables.eafs_filenames.itr}</Text></View>
          <View style={s.row}><Text>File 2 (Financial Statements):</Text><Text>{deliverables.eafs_filenames.afs}</Text></View>
          <View style={s.row}><Text>File 3 (BIR Form 2307 Credits):</Text><Text>{deliverables.eafs_filenames.tax_credits_2307}</Text></View>
          <View style={s.row}><Text>File 4 (SAWT &amp; eBIR Confirmations):</Text><Text>{deliverables.eafs_filenames.other_sawt}</Text></View>
        </View>
      </Page>

      <Page size="A4" style={s.page}>
        <Text style={s.h1}>SAWT (2307) SCHEDULE &amp; RDO CMS OPEN-CASE TRIAGE</Text>
        <Text style={s.h2}>Summary Alphalist of Withholding Tax at Source (BIR Form 2307s)</Text>
        <View style={s.tblHead}>
          <Text style={{ width: '28%' }}>Withholding Agent</Text>
          <Text style={{ width: '18%' }}>TIN</Text>
          <Text style={{ width: '10%' }}>ATC</Text>
          <Text style={{ width: '20%', textAlign: 'right' }}>Income Base</Text>
          <Text style={{ width: '14%', textAlign: 'right' }}>Tax Claimed</Text>
          <Text style={{ width: '10%', textAlign: 'right' }}>Status</Text>
        </View>
        {form2307s.map((row, idx) => (
          <View key={idx} style={s.tblRow}>
            <Text style={{ width: '28%' }}>{row.counterparty_or_agency}</Text>
            <Text style={{ width: '18%' }}>{row.tin ?? 'MISSING'}</Text>
            <Text style={{ width: '10%' }}>{row.atc_code ?? 'WI640'}</Text>
            <Text style={{ width: '20%', textAlign: 'right' }}>{formatPhpAscii(row.income_payment_centavos)}</Text>
            <Text style={{ width: '14%', textAlign: 'right' }}>{formatPhpAscii(row.tax_withheld_centavos)}</Text>
            <Text style={{ width: '10%', textAlign: 'right' }}>{row.math_mismatch ? 'CHECK' : 'OK'}</Text>
          </View>
        ))}

        <Text style={s.h2}>RDO Case Monitoring System (CMS) &amp; RR 6-2024 EOPT Reduced Penalties</Text>
        {cmsItems.length === 0 ? (
          <Text style={s.muted}>No RDO Open-Case items uploaded in this run.</Text>
        ) : (
          cmsItems.map((c, idx) => (
            <View key={idx} style={s.box}>
              <View style={s.row}>
                <Text style={{ fontWeight: 'bold' }}>Form {c.form_code} ({c.period_end})</Text>
                <Text style={{ fontWeight: 'bold' }}>{c.status_code}</Text>
              </View>
              <View style={s.row}>
                <Text>Basic {formatPhpAscii(c.basic_tax_due_centavos)} | Surcharge {formatPhpAscii(c.surcharge_centavos)} | Interest {formatPhpAscii(c.interest_centavos)} | Compromise {formatPhpAscii(c.compromise_centavos)}</Text>
                <Text style={{ fontWeight: 'bold' }}>Exposure: {formatPhpAscii(c.total_exposure_centavos)}</Text>
              </View>
              <Text style={s.muted}>{c.notes}</Text>
            </View>
          ))
        )}

        <Text style={s.h2}>Q1 LGU Business Permit (BPLS / RA 7160 LBT Audit) &amp; Unexecuted Affidavit Shell</Text>
        <View style={s.box}>
          <View style={s.row}><Text>Declared Annual Gross Receipts:</Text><Text>{formatPhpAscii(lgu.declared_gross_receipts_centavos)}</Text></View>
          <View style={s.row}><Text>Expected RA 7160 LBT Baseline:</Text><Text>{formatPhpAscii(lgu.expected_lbt_centavos)}</Text></View>
          <View style={s.row}><Text>City Hall Billed LBT Assessment:</Text><Text>{formatPhpAscii(lgu.billed_lbt_centavos)}</Text></View>
          <View style={s.row}><Text style={{ fontWeight: 'bold' }}>Potential Over-Assessment Variance:</Text><Text style={{ fontWeight: 'bold' }}>{formatPhpAscii(lgu.over_assessment_variance_centavos)}</Text></View>
        </View>

        <View style={s.jurat}>
          <Text style={{ fontWeight: 'bold' }}>UNEXECUTED AFFIDAVIT OF ANNUAL GROSS RECEIPTS (BLANK JURAT)</Text>
          <Text>
            I, authorized representative of {params.businessName} (TIN: {ret.tin}), declare under oath that the gross sales/receipts for the preceding calendar year amounted to {formatPhpAscii(lgu.declared_gross_receipts_centavos || ret.gross_sales_centavos)} per attached BIR returns and Resibo summaries.
          </Text>
          <Text style={{ marginTop: 10 }}>Affiant: __________________________   SUBSCRIBED AND SWORN before me this ___ day of ______, 20__. Notary Public: Doc.___ Page___ Book___ Series___</Text>
        </View>
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}

// -----------------------------------------------------------------------------
// 2. DESK 2: Auto-Filled DOLE HR Pro Payslips, BIR 2316, 1601-C, SSS/PH & Quitclaim
// -----------------------------------------------------------------------------
export async function renderPayrollProFormsPdf(params: {
  businessName: string;
  tin: string | null;
  run: PayrollRunRecord;
  items: Array<PayrollRunItemRecord & Partial<ComputedPayrollProItem>>;
  proSummary?: PayrollProSummary;
}): Promise<Buffer> {
  const pairs: Array<Array<PayrollRunItemRecord & Partial<ComputedPayrollProItem>>> = [];
  for (let i = 0; i < params.items.length; i += 2) {
    pairs.push(params.items.slice(i, i + 2));
  }
  const separatingItems = params.items.filter((i) => i.is_separating || (i.final_backpay_net_centavos ?? 0) > 0);
  const totalWht1601c = params.items.reduce((acc, i) => acc + i.withholding_tax_centavos, 0);
  const totalSss = params.items.reduce((acc, i) => acc + i.sss_ee_centavos + i.sss_er_centavos, 0);
  const totalPh = params.items.reduce((acc, i) => acc + i.philhealth_ee_centavos + i.philhealth_er_centavos, 0);
  const totalPi = params.items.reduce((acc, i) => acc + i.pagibig_ee_centavos + i.pagibig_er_centavos, 0);

  const doc = (
    <Document>
      {pairs.map((pair, pageIdx) => (
        <Page key={`slip-${pageIdx}`} size="A4" style={s.page}>
          {pair.map((emp) => {
            const vale = emp.cash_advance_centavos ?? 0;
            const loan = emp.loan_deduction_centavos ?? 0;
            const totalDed =
              emp.sss_ee_centavos +
              emp.philhealth_ee_centavos +
              emp.pagibig_ee_centavos +
              emp.withholding_tax_centavos +
              vale +
              loan;
            return (
              <View key={emp.id} style={s.box}>
                <View style={{ ...s.row, borderBottom: '1pt solid #D5DFEC', paddingBottom: 4, marginBottom: 4 }}>
                  <View>
                    <Text style={{ fontWeight: 'bold', fontSize: 10 }}>{params.businessName}</Text>
                    <Text>TIN: {params.tin ?? 'N/A'} | {params.run.cutoff_label}</Text>
                  </View>
                  <View>
                    <Text style={{ fontWeight: 'bold' }}>PAYSLIP - {emp.employee_name} ({emp.pay_type ?? 'DAILY'})</Text>
                    <Text>{params.run.period_start} to {params.run.period_end}</Text>
                  </View>
                </View>
                <View style={s.row}><Text>Regular / Base Pay:</Text><Text>{formatPhpAscii(emp.regular_pay_centavos)}</Text></View>
                <View style={s.row}><Text>OT / Holiday / Night Diff:</Text><Text>{formatPhpAscii(emp.overtime_pay_centavos + emp.holiday_pay_centavos + emp.night_diff_centavos)}</Text></View>
                {(emp.commission_centavos ?? 0) > 0 ? (
                  <View style={s.row}><Text>Commissions / Piece Bonus:</Text><Text>{formatPhpAscii(emp.commission_centavos ?? 0)}</Text></View>
                ) : null}
                {(emp.deminimis_exempt_centavos ?? 0) > 0 ? (
                  <View style={s.row}><Text>De Minimis Allowances (RR 4-2025 Exempt):</Text><Text>{formatPhpAscii(emp.deminimis_exempt_centavos ?? 0)}</Text></View>
                ) : null}
                {(emp.thirteenth_month_centavos ?? 0) > 0 ? (
                  <View style={s.row}><Text>PD 851 13th-Month Pay (Exempt up to PHP 90k):</Text><Text>{formatPhpAscii(emp.thirteenth_month_centavos ?? 0)}</Text></View>
                ) : null}
                <View style={{ ...s.row, fontWeight: 'bold' }}><Text>GROSS COMPENSATION:</Text><Text>{formatPhpAscii(emp.gross_pay_centavos)}</Text></View>
                <View style={s.row}>
                  <Text>Deductions: SSS {formatPhpAscii(emp.sss_ee_centavos)} | PH {formatPhpAscii(emp.philhealth_ee_centavos)} | HDMF {formatPhpAscii(emp.pagibig_ee_centavos)} | Tax {formatPhpAscii(emp.withholding_tax_centavos)} | Vale {formatPhpAscii(vale)} | Loans {formatPhpAscii(loan)}</Text>
                  <Text>-{formatPhpAscii(totalDed)}</Text>
                </View>
                <View style={{ ...s.row, borderTop: '1pt solid #1D3557', paddingTop: 4, fontWeight: 'bold', fontSize: 10 }}>
                  <Text>NET TAKE-HOME ({emp.payout_account ?? 'CASH'}):</Text>
                  <Text>{formatPhpAscii(emp.net_pay_centavos + (emp.thirteenth_month_centavos ?? 0))}</Text>
                </View>
                <Text style={s.muted}>
                  ER Shares: SSS (Reg+MPF+EC) {formatPhpAscii(emp.sss_er_centavos)} | PhilHealth {formatPhpAscii(emp.philhealth_er_centavos)} | Pag-IBIG {formatPhpAscii(emp.pagibig_er_centavos)} | Sig: ________________
                </Text>
              </View>
            );
          })}
        </Page>
      ))}

      <Page size="A4" style={s.page}>
        <View style={s.banner}>
          <Text style={s.h1}>AUTO-FILLED BIR FORM 1601-C &amp; STATUTORY REMITTANCE PACK</Text>
          <Text>{params.businessName} | TIN: {params.tin ?? '000-000-000-000'} | Period: {params.run.period_end}</Text>
        </View>
        <Text style={s.h2}>BIR Form 1601-C Monthly Remittance Return of Income Taxes Withheld on Compensation</Text>
        <View style={s.box}>
          <View style={s.row}><Text>Total Gross Compensation (Period):</Text><Text>{formatPhpAscii(params.run.total_gross_centavos)}</Text></View>
          <View style={s.row}><Text>Statutory Mandatory Contributions + MWE + De Minimis Exempt:</Text><Text>{formatPhpAscii(params.items.reduce((a, i) => a + i.sss_ee_centavos + i.philhealth_ee_centavos + i.pagibig_ee_centavos + (i.deminimis_exempt_centavos ?? 0), 0))}</Text></View>
          <View style={s.row}><Text style={{ fontWeight: 'bold' }}>Tax Required to be Withheld (Line 25 / 1601-C):</Text><Text style={{ fontWeight: 'bold' }}>{formatPhpAscii(totalWht1601c)}</Text></View>
        </View>

        <Text style={s.h2}>SSS R-3 (15% + MPF + EC), PhilHealth RF-1 &amp; Pag-IBIG MCRF Schedule</Text>
        <View style={s.box}>
          <View style={s.row}><Text>SSS Total Remittance (EE 5% + ER 10% + EC):</Text><Text>{formatPhpAscii(totalSss)}</Text></View>
          <View style={s.row}><Text>PhilHealth Total Premium (2.5% EE + 2.5% ER):</Text><Text>{formatPhpAscii(totalPh)}</Text></View>
          <View style={s.row}><Text>Pag-IBIG HDMF Total (2% EE + 2% ER capped PHP 200 each):</Text><Text>{formatPhpAscii(totalPi)}</Text></View>
        </View>

        <Text style={s.h2}>Auto-Filled BIR Form 2316 Working Data (Per Employee Annualization)</Text>
        <View style={s.tblHead}>
          <Text style={{ width: '26%' }}>Employee</Text>
          <Text style={{ width: '18%' }}>TIN</Text>
          <Text style={{ width: '18%', textAlign: 'right' }}>YTD Basic</Text>
          <Text style={{ width: '19%', textAlign: 'right' }}>13th-Mo Exempt</Text>
          <Text style={{ width: '19%', textAlign: 'right' }}>WHT Remitted</Text>
        </View>
        {params.items.map((emp, idx) => (
          <View key={idx} style={s.tblRow}>
            <Text style={{ width: '26%' }}>{emp.employee_name}</Text>
            <Text style={{ width: '18%' }}>{emp.tin ?? 'ON FILE'}</Text>
            <Text style={{ width: '18%', textAlign: 'right' }}>{formatPhpAscii(emp.ytd_basic_earned_centavos ?? emp.regular_pay_centavos)}</Text>
            <Text style={{ width: '19%', textAlign: 'right' }}>{formatPhpAscii(emp.thirteenth_month_centavos ?? Math.round((emp.ytd_basic_earned_centavos ?? emp.regular_pay_centavos) / 12))}</Text>
            <Text style={{ width: '19%', textAlign: 'right' }}>{formatPhpAscii(emp.withholding_tax_centavos)}</Text>
          </View>
        ))}
      </Page>

      {separatingItems.map((sep, idx) => (
        <Page key={`sep-${idx}`} size="A4" style={s.page}>
          <View style={s.banner}>
            <Text style={s.h1}>DOLE LABOR ADVISORY 06-20 FINAL PAY, COE &amp; QUITCLAIM PACK</Text>
            <Text>Employer: {params.businessName} | Separating Employee: {sep.employee_name}</Text>
          </View>
          <Text style={s.h2}>1. Itemized Final Backpay Computation (Mandatory 30-Day Release)</Text>
          <View style={s.box}>
            <View style={s.row}><Text>Unpaid Final Cutoff Net Salary:</Text><Text>{formatPhpAscii(sep.net_pay_centavos)}</Text></View>
            <View style={s.row}><Text>Prorated PD 851 13th-Month Pay:</Text><Text>{formatPhpAscii(sep.thirteenth_month_centavos ?? 0)}</Text></View>
            <View style={s.row}><Text>Unused Service Incentive Leave ({sep.unused_sil_days ?? 0} days):</Text><Text>{formatPhpAscii(sep.sil_payout_centavos ?? 0)}</Text></View>
            <View style={{ ...s.row, borderTop: '1pt solid #1D3557', paddingTop: 4, fontWeight: 'bold' }}>
              <Text>TOTAL FINAL PAY RELEASE:</Text>
              <Text>{formatPhpAscii(sep.final_backpay_net_centavos ?? sep.net_pay_centavos)}</Text>
            </View>
          </View>

          <Text style={s.h2}>2. Certificate of Employment (DOLE 06-20 — Mandatory 3-Day Issuance)</Text>
          <View style={s.box}>
            <Text>
              This certifies that {sep.employee_name} was employed by {params.businessName} ({sep.pay_type ?? 'DAILY'} staff) up to {params.run.period_end}. Issued upon request for employment verification pursuant to DOLE Labor Advisory No. 06-20.
            </Text>
          </View>

          <Text style={s.h2}>3. Bilingual Release, Waiver &amp; Quitclaim (Blank Jurat)</Text>
          <View style={s.jurat}>
            <Text>
              I, {sep.employee_name}, acknowledge receipt of the full Final Pay of {formatPhpAscii(sep.final_backpay_net_centavos ?? sep.net_pay_centavos)} from {params.businessName} as full, voluntary settlement of all earned wages, 13th-month pay, and leave conversions.
            </Text>
            <Text style={{ marginTop: 12 }}>Employee: _________________________ Date: _________  Notary Public Jurat: Doc.___ Page___ Book___</Text>
          </View>
        </Page>
      ))}
    </Document>
  );

  return renderToBuffer(doc);
}

// -----------------------------------------------------------------------------
// 3. DESK 3: Auto-Filled Singil (BP 22, KP Form 7, Small Claims 1-SCC), NTE & Leases
// -----------------------------------------------------------------------------
export async function renderLegalShieldFormsPdf(params: {
  complainantName: string;
  complainantAddress?: string;
  tin?: string | null;
  deliverables: LegalShieldDeliverables;
}): Promise<Buffer> {
  const { deliverables } = params;
  const singilItems = deliverables.items.filter((i) => i.workflow_mode === 'SINGIL_COLLECTION');
  const doleItems = deliverables.items.filter((i) => i.workflow_mode === 'DOLE_HR_SHIELD');
  const scanItems = deliverables.items.filter((i) => i.workflow_mode === 'KONTRATA_SCAN');

  const doc = (
    <Document>
      <Page size="A4" style={s.page}>
        <View style={s.banner}>
          <Text style={s.h1}>SINGIL &amp; KONTRATA LEGAL SHIELD — SELF-HELP FORMS BINDER</Text>
          <Text>Issued by: {params.complainantName} | Date (Asia/Manila): {deliverables.generated_at_manila}</Text>
          <Text style={s.muted}>{LEGAL_UPL_SELF_HELP_DISCLAIMER}</Text>
        </View>

        <Text style={s.h2}>Executive Summary — Recoverable Cash &amp; Legal/Labor Risk Shield</Text>
        <View style={s.box}>
          <View style={s.row}><Text>Total Collectible Receivables (Principal + Interest):</Text><Text>{formatPhpAscii(deliverables.total_collectible_centavos)}</Text></View>
          <View style={s.row}><Text>BP 22 Active 5-Banking-Day Notices:</Text><Text>{deliverables.bp22_active_count}</Text></View>
          <View style={s.row}><Text>Small Claims Form 1-SCC Eligible (&lt;= PHP 1,000,000):</Text><Text>{deliverables.small_claims_eligible_count}</Text></View>
          <View style={s.row}><Text>DOLE D.O. 147-15 / Art. 296 Cases:</Text><Text>{deliverables.dole_high_risk_count}</Text></View>
        </View>

        {singilItems.map((it, idx) => (
          <View key={idx} style={s.box}>
            <Text style={{ fontWeight: 'bold', fontSize: 10, color: '#1D3557' }}>
              {it.bp22_five_day_deadline ? 'CREDITOR NOTICE OF DISHONOR (BP 22) & FINAL DEMAND' : 'CREDITOR FORMAL FINAL DEMAND LETTER'} — {it.counterparty_name}
            </Text>
            <Text>Address: {it.counterparty_address ?? 'ON FILE'} | Ref: {it.document_ref} | Overdue Since: {it.due_or_dishonor_date}</Text>
            <Text>Principal Net of Partial Payments: {formatPhpAscii(Math.max(0, it.principal_centavos - it.partial_paid_centavos))} + Accrued Interest ({(it.stipulated_interest_bps / 100).toFixed(2)}% p.a.): {formatPhpAscii(it.accrued_interest_centavos)} = TOTAL DEMAND: {formatPhpAscii(it.total_collectible_centavos)}</Text>
            {it.bp22_five_day_deadline ? (
              <Text style={{ fontWeight: 'bold', marginTop: 3 }}>
                STATUTORY BP 22 NOTICE: Pursuant to Batas Pambansa Blg. 22, please settle {formatPhpAscii(it.total_collectible_centavos)} in full within FIVE (5) BANKING DAYS from actual receipt (Deadline: {it.bp22_five_day_deadline}). Serve personally with signed Receiving Copy or Registered Mail w/ Return Card.
              </Text>
            ) : (
              <Text style={{ marginTop: 3 }}>Demand payment within five (5) calendar days before escalating to {it.barangay_kp_required ? 'Barangay Lupon (KP Form No. 7)' : 'First Level Court Small Claims (Form 1-SCC)'}.</Text>
            )}
            <Text style={{ marginTop: 8 }}>Creditor Signature: _______________________   Received By (Name/Date/Sig): _______________________</Text>
          </View>
        ))}
      </Page>

      {singilItems.filter((i) => i.barangay_kp_required || i.small_claims_eligible).map((it, idx) => (
        <Page key={`court-${idx}`} size="A4" style={s.page}>
          {it.barangay_kp_required ? (
            <View style={s.box}>
              <Text style={s.h1}>AUTO-FILLED KATARUNGANG PAMBARANGAY KP FORM NO. 7 (COMPLAINANT FORM)</Text>
              <Text>Office of the Punong Barangay | City/Municipality: {it.complainant_city ?? '____________'}</Text>
              <Text style={{ marginTop: 4 }}>COMPLAINANT: {params.complainantName} ({params.complainantAddress ?? 'On File'})</Text>
              <Text>RESPONDENT: {it.counterparty_name} ({it.counterparty_address ?? 'On File'})</Text>
              <Text style={{ marginTop: 4 }}>CAUSE OF ACTION: Respondent failed to pay overdue balance under {it.document_ref} dated {it.issue_date} totaling {formatPhpAscii(it.total_collectible_centavos)} despite repeated demands.</Text>
              <Text style={{ marginTop: 4 }}>PRAYER: Order Respondent to pay {formatPhpAscii(it.total_collectible_centavos)} plus agreed legal interest. Signed this {deliverables.generated_at_manila}.</Text>
            </View>
          ) : null}

          {it.small_claims_eligible ? (
            <View style={s.box}>
              <Text style={s.h1}>AUTO-FILLED SMALL CLAIMS FORM 1-SCC (A.M. No. 08-8-7-SC STATEMENT OF CLAIM)</Text>
              <Text>First Level Court (MeTC / MTCC / MTC) | City: {it.respondent_city ?? it.complainant_city ?? '____________'} | Claim &lt;= PHP 1,000,000</Text>
              <View style={s.row}><Text>1. Plaintiff:</Text><Text>{params.complainantName}</Text></View>
              <View style={s.row}><Text>2. Defendant:</Text><Text>{it.counterparty_name} ({it.is_corporate_counterparty ? 'Corporation' : 'Individual'})</Text></View>
              <View style={s.row}><Text>3. Basis &amp; Ref:</Text><Text>{it.document_ref} ({it.clause_or_charge_summary})</Text></View>
              <View style={s.row}><Text>4. Amount Demanded (Principal + Interest):</Text><Text>{formatPhpAscii(it.total_collectible_centavos)}</Text></View>
              <View style={s.row}><Text>5. Barangay Conciliation Status:</Text><Text>{it.barangay_kp_required ? 'Attach Certificate to File Action (CFA)' : 'Exempt (Corp / Different Cities)'}</Text></View>
              <Text style={s.muted}>Verification &amp; Certification Against Non-Forum Shopping (Form 1-A-SCC): Sign personally and notarize or swear before Clerk of Court. Attach invoices, DRs &amp; signed demand receipt.</Text>
            </View>
          ) : null}

          <View style={s.jurat}>
            <Text style={{ fontWeight: 'bold' }}>KASUNDUAN SA PAGBABAYAD / PROMISSORY SETTLEMENT NOTE (BLANK JURAT)</Text>
            <Text>
              I, {it.counterparty_name}, acknowledge owing {params.complainantName} the sum of {formatPhpAscii(it.total_collectible_centavos)} and undertake to settle via scheduled installments on ___________. Failure to pay renders the full remaining balance immediately due.
            </Text>
            <Text style={{ marginTop: 10 }}>Debtor: _______________________  Creditor: _______________________  Notary: Doc.__ Page__ Book__ Series__</Text>
          </View>
        </Page>
      ))}

      {(doleItems.length > 0 || scanItems.length > 0) ? (
        <Page size="A4" style={s.page}>
          <Text style={s.h1}>DOLE TWIN-NOTICE NTE / ART. 296 &amp; KONTRATA RED-FLAG REPORT</Text>
          {doleItems.map((d, idx) => (
            <View key={`dole-${idx}`} style={s.box}>
              <Text style={{ fontWeight: 'bold', color: '#1D3557' }}>
                {d.nte_five_day_deadline ? 'DOLE D.O. 147-15 FIRST NOTICE (NOTICE TO EXPLAIN - NTE-1)' : 'LABOR CODE ART. 296 PROBATIONARY CONTRACT & KPI STANDARDS'} — {d.counterparty_name}
              </Text>
              <Text>Date Issued: {d.issue_date} | Charge / KPI: {d.clause_or_charge_summary}</Text>
              {d.nte_five_day_deadline ? (
                <>
                  <Text style={{ marginTop: 3 }}>
                    Pursuant to DOLE D.O. No. 147-15 Sec. 5.1(a), you are given at least FIVE (5) CALENDAR DAYS from receipt (until {d.nte_five_day_deadline}) to submit your written explanation and attend an Administrative Conference.
                  </Text>
                  <Text style={{ color: '#A61E2A', fontWeight: 'bold', marginTop: 3 }}>
                    HANDOFF GATE: Consult licensed PH Labor Counsel BEFORE issuing a 2nd Notice of Termination Decision.
                  </Text>
                </>
              ) : (
                <Text style={{ marginTop: 3 }}>
                  180-Day Probationary Expiry: {d.probationary_end_date}. Communicate written standards on Day 1 and complete Month-3 &amp; Month-5 KPI reviews before Day 180.
                </Text>
              )}
              <Text style={{ marginTop: 8 }}>Employer: _______________________  Employee Receipt (Date/Time/Sig): _______________________</Text>
            </View>
          ))}
          {scanItems.map((k, idx) => (
            <View key={`scan-${idx}`} style={s.box}>
              <Text style={{ fontWeight: 'bold' }}>CONTRACT RISK SCORECARD — {k.counterparty_name} ({k.document_ref})</Text>
              <Text>Severity: {k.risk_severity} | Clause Summary: {k.clause_or_charge_summary}</Text>
              <Text>Compounded Financial Exposure: {formatPhpAscii(k.total_collectible_centavos)}</Text>
              <Text style={s.muted}>Counter-Proposal Action: {k.recommended_action_text}</Text>
            </View>
          ))}
        </Page>
      ) : null}
    </Document>
  );

  return renderToBuffer(doc);
}

// -----------------------------------------------------------------------------
// 4. DESK 4: Presyo Margin Guard — Auto-Filled BIR Annex "A" + BOM & Live Cues
// -----------------------------------------------------------------------------
export async function renderPresyoBentaFormsPdf(params: {
  deliverables: PresyoDeliverables;
}): Promise<Buffer> {
  const { deliverables } = params;
  const annex = deliverables.annex_a_sworn_declaration;

  const doc = (
    <Document>
      <Page size="A4" style={s.page}>
        <View style={s.banner}>
          <Text style={s.h1}>BIR RMC 8-2024 ANNEX &quot;A&quot; — SWORN DECLARATION OF GROSS REMITTANCES</Text>
          <Text style={s.muted}>Pre-filled from your Palod Business Profile &amp; YTD Gross Remittances for Shopee / TikTok / Lazada / GCash CWT Exemption (&lt;= PHP 500,000).</Text>
        </View>

        <View style={s.box}>
          <View style={s.row}><Text>Registered Name of Seller / Merchant:</Text><Text style={{ fontWeight: 'bold' }}>{annex.seller_registered_name}</Text></View>
          <View style={s.row}><Text>Registered Business Address:</Text><Text>{annex.business_address}</Text></View>
          <View style={s.row}><Text>Taxpayer Identification Number (TIN):</Text><Text style={{ fontWeight: 'bold' }}>{annex.tin}</Text></View>
          <View style={s.row}><Text>Taxable Period Covered:</Text><Text>{annex.taxable_period}</Text></View>
          <View style={s.row}><Text>1. Active E-Marketplaces / DFSPs:</Text><Text>{annex.marketplaces_listed.join(', ')}</Text></View>
          <View style={{ marginTop: 6 }}>
            <Text style={{ fontWeight: 'bold' }}>2. Gross Remittance Threshold Declaration:</Text>
            <Text>[{annex.exempt_under_500k ? 'X' : ' '}] Do NOT exceed Five Hundred Thousand Pesos (PHP 500,000.00)</Text>
            <Text>[{!annex.exempt_under_500k ? 'X' : ' '}] EXCEED Five Hundred Thousand Pesos (PHP 500,000.00)</Text>
          </View>
          <Text style={{ marginTop: 6, fontSize: 8 }}>
            3-5. Acknowledgment &amp; Perjury Declaration: I acknowledge that if cumulative gross remittances exceed PHP 500,000.00 at any time during the taxable period, the e-marketplace operator / DFSP is mandated under RR 16-2023 to automatically withhold 1% CWT on one-half (1/2) of gross remittances. Declared under penalties of perjury on {annex.execution_date}.
          </Text>
          <View style={s.jurat}>
            <View style={s.row}>
              <Text>Affiant Signature: ___________________________</Text>
              <Text>Affix {annex.dst_amount_php} BIR Documentary Stamp (DST)</Text>
            </View>
            <Text style={{ marginTop: 8 }}>
              NOTARY ACKNOWLEDGMENT: Subscribed &amp; sworn before me this ___ day of ______, 20__. Gov ID: __________ Doc.__ Page__ Book__ Series__
            </Text>
          </View>
        </View>

        <Text style={s.h2}>Kitchen / SKU BOM &amp; Multi-Channel SRP Matrix ({deliverables.tax_regime})</Text>
        <View style={s.tblHead}>
          <Text style={{ width: '24%' }}>SKU / Dish</Text>
          <Text style={{ width: '14%', textAlign: 'right' }}>True BOM</Text>
          <Text style={{ width: '14%', textAlign: 'right' }}>Walk-In SRP</Text>
          <Text style={{ width: '14%', textAlign: 'right' }}>Shopee SRP</Text>
          <Text style={{ width: '14%', textAlign: 'right' }}>TikTok SRP</Text>
          <Text style={{ width: '20%', textAlign: 'right' }}>Live Floor / Max Voucher</Text>
        </View>
        {deliverables.items.map((it, idx) => (
          <View key={idx} style={s.tblRow}>
            <Text style={{ width: '24%' }}>{it.sku_or_dish_name}{it.margin_bleed_alert ? ' [BLEED]' : ''}</Text>
            <Text style={{ width: '14%', textAlign: 'right' }}>{formatPhpAscii(it.total_unit_bom_centavos)}</Text>
            <Text style={{ width: '14%', textAlign: 'right' }}>{formatPhpAscii(it.walkin_srp_centavos)}</Text>
            <Text style={{ width: '14%', textAlign: 'right' }}>{formatPhpAscii(it.shopee_srp_centavos)}</Text>
            <Text style={{ width: '14%', textAlign: 'right' }}>{formatPhpAscii(it.tiktok_srp_centavos)}</Text>
            <Text style={{ width: '20%', textAlign: 'right' }}>{formatPhpAscii(it.live_floor_price_centavos)} / {formatPhpAscii(it.max_safe_voucher_centavos)}</Text>
          </View>
        ))}

        <Text style={s.h2}>Live-Selling Host Cue Sheet &amp; Profit-Locked Offer Guard</Text>
        {deliverables.items.map((it, idx) => (
          <View key={`cue-${idx}`} style={s.box}>
            <Text style={{ fontWeight: 'bold' }}>{it.live_host_cue}</Text>
            <Text style={s.muted}>Safe Bundle Offer: {it.promo_bundle_copy}</Text>
          </View>
        ))}
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}
