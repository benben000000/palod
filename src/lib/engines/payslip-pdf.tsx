import React from 'react';
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { formatPhpAscii } from './centavos';
import type { PayrollRunItemRecord, PayrollRunRecord } from '@/lib/bouncer/data-adapter';

const styles = StyleSheet.create({
  page: {
    padding: 24,
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: '#0F1D30',
  },
  slip: {
    border: '1pt solid #D5DFEC',
    borderRadius: 4,
    padding: 12,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottom: '1pt solid #D5DFEC',
    paddingBottom: 6,
    marginBottom: 8,
  },
  company: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  sectionGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  col: {
    width: '48%',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  netBox: {
    marginTop: 8,
    paddingTop: 6,
    borderTop: '1pt solid #1D3557',
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 11,
    fontWeight: 'bold',
  },
  footerNote: {
    marginTop: 6,
    fontSize: 7.5,
    color: '#52627A',
  },
});

export async function renderTwoUpPayslipsPdf(params: {
  businessName: string;
  tin: string | null;
  run: PayrollRunRecord;
  items: PayrollRunItemRecord[];
}): Promise<Buffer> {
  const pairs: PayrollRunItemRecord[][] = [];
  for (let i = 0; i < params.items.length; i += 2) {
    pairs.push(params.items.slice(i, i + 2));
  }

  const doc = (
    <Document>
      {pairs.map((pair, pageIdx) => (
        <Page key={pageIdx} size="A4" style={styles.page}>
          {pair.map((emp) => {
            const vale = emp.cash_advance_centavos ?? 0;
            const totalDeductions =
              emp.sss_ee_centavos +
              emp.philhealth_ee_centavos +
              emp.pagibig_ee_centavos +
              emp.withholding_tax_centavos +
              vale;
            return (
              <View key={emp.id} style={styles.slip}>
                <View style={styles.headerRow}>
                  <View>
                    <Text style={styles.company}>{params.businessName}</Text>
                    <Text>TIN: {params.tin ?? 'N/A'} | Cutoff: {params.run.cutoff_label}</Text>
                  </View>
                  <View>
                    <Text style={{ fontWeight: 'bold' }}>PAYSLIP — {emp.employee_name}</Text>
                    <Text>Period: {params.run.period_start} to {params.run.period_end}</Text>
                  </View>
                </View>

                <View style={styles.sectionGrid}>
                  <View style={styles.col}>
                    <Text style={{ fontWeight: 'bold', marginBottom: 4 }}>EARNINGS</Text>
                    <View style={styles.row}><Text>Regular Pay</Text><Text>{formatPhpAscii(emp.regular_pay_centavos)}</Text></View>
                    <View style={styles.row}><Text>Overtime Pay</Text><Text>{formatPhpAscii(emp.overtime_pay_centavos)}</Text></View>
                    <View style={styles.row}><Text>Night Differential</Text><Text>{formatPhpAscii(emp.night_diff_centavos)}</Text></View>
                    <View style={styles.row}><Text>Holiday / Rest Pay</Text><Text>{formatPhpAscii(emp.holiday_pay_centavos)}</Text></View>
                    <View style={styles.row}><Text style={{ fontWeight: 'bold' }}>Gross Pay</Text><Text style={{ fontWeight: 'bold' }}>{formatPhpAscii(emp.gross_pay_centavos)}</Text></View>
                  </View>

                  <View style={styles.col}>
                    <Text style={{ fontWeight: 'bold', marginBottom: 4 }}>DEDUCTIONS</Text>
                    <View style={styles.row}><Text>SSS (EE)</Text><Text>{formatPhpAscii(emp.sss_ee_centavos)}</Text></View>
                    <View style={styles.row}><Text>PhilHealth (EE)</Text><Text>{formatPhpAscii(emp.philhealth_ee_centavos)}</Text></View>
                    <View style={styles.row}><Text>Pag-IBIG (EE)</Text><Text>{formatPhpAscii(emp.pagibig_ee_centavos)}</Text></View>
                    <View style={styles.row}><Text>BIR Withholding Tax</Text><Text>{formatPhpAscii(emp.withholding_tax_centavos)}</Text></View>
                    {vale > 0 ? (
                      <View style={styles.row}><Text>Vale / Cash Advance</Text><Text>{formatPhpAscii(vale)}</Text></View>
                    ) : null}
                    <View style={styles.row}><Text style={{ fontWeight: 'bold' }}>Total Deductions</Text><Text style={{ fontWeight: 'bold' }}>{formatPhpAscii(totalDeductions)}</Text></View>
                  </View>
                </View>

                <View style={styles.netBox}>
                  <Text>NET TAKE-HOME PAY ({emp.payout_account ?? 'CASH'})</Text>
                  <Text>{formatPhpAscii(emp.net_pay_centavos)}</Text>
                </View>
                <Text style={styles.footerNote}>
                  Employer Shares: SSS {formatPhpAscii(emp.sss_er_centavos)} | PhilHealth {formatPhpAscii(emp.philhealth_er_centavos)} | Pag-IBIG {formatPhpAscii(emp.pagibig_er_centavos)} — Employee Signature: _______________________
                </Text>
              </View>
            );
          })}
        </Page>
      ))}
    </Document>
  );

  return renderToBuffer(doc);
}
