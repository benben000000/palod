'use client';

import React from 'react';
import { LockOpen, Shield, Trash2 } from 'lucide-react';
import {
  BankTransactionsEditableTable,
  BookkeepingEntriesEditableTable,
  type BankTransactionView,
} from '@/components/action-cards/editable-data-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  BookkeepingDeliverables,
  BookkeepingEntryRecord,
  SpecialJournalKind,
  TrialBalanceSnapshot,
} from '@/lib/engines/bookkeeping-types';
import { formatPhp } from '@/lib/engines/centavos';
import type { TaxRegime } from '@/lib/engines/vat-pnl';
import { formatManilaShortDate } from '@/lib/time';

const REGIME_LABELS: Record<TaxRegime, string> = {
  VAT_12: '12% VAT Registered',
  NON_VAT_8: '8% Flat Non-VAT (Income Tax Option)',
  NON_VAT_PERCENTAGE: '3% Percentage Tax (Non-VAT)',
};

const JOURNAL_LABELS: Record<SpecialJournalKind, string> = {
  CASH_RECEIPTS: 'Cash Receipts Journal',
  CASH_DISBURSEMENTS: 'Cash Disbursements Journal',
  SALES: 'Sales Journal',
  PURCHASES: 'Purchases Journal',
  GENERAL: 'General Journal',
};

const JOURNAL_ORDER: SpecialJournalKind[] = [
  'CASH_RECEIPTS',
  'CASH_DISBURSEMENTS',
  'SALES',
  'PURCHASES',
  'GENERAL',
];

function MetricRow({
  label,
  value,
  highlight = false,
  doubleRule = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  doubleRule?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1.5 text-xs">
      <span className={highlight ? 'font-semibold text-[#0F1D30]' : 'text-[#52627A]'}>
        {label}
      </span>
      <span
        className={`tabular-nums shrink-0 ${
          doubleRule
            ? 'font-display text-sm font-extrabold text-[#0F1D30] ledger-double-rule'
            : highlight
              ? 'font-semibold text-[#0F1D30]'
              : 'font-medium text-[#0F1D30]'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function TrialBalanceCard({
  title,
  snapshot,
}: {
  title: string;
  snapshot: TrialBalanceSnapshot;
}) {
  return (
    <Card className="cattleya-sheet">
      <CardHeader className="border-b border-[#E3EAF3] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{title}</CardTitle>
          <Badge variant={snapshot.is_balanced ? 'default' : 'destructive'}>
            {snapshot.is_balanced ? 'Balanced' : 'Out of Balance'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="pt-3 space-y-2">
        {snapshot.rows.length === 0 ? (
          <p className="text-xs text-[#52627A]">No posted account balances for this snapshot.</p>
        ) : (
          <div className="divide-y divide-[#E3EAF3]">
            {snapshot.rows.map((row) => (
              <div
                key={`${title}-${row.coa_code}`}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-serial text-[#52627A] mr-1.5">{row.coa_code}</span>
                  <span className="font-medium text-[#0F1D30]">{row.account_name}</span>
                </div>
                <div className="flex items-baseline gap-3 tabular-nums shrink-0">
                  <span className="text-[#0F1D30]">
                    Dr {row.debit_balance_centavos > 0 ? formatPhp(row.debit_balance_centavos) : '—'}
                  </span>
                  <span className="text-[#1D3557]">
                    Cr {row.credit_balance_centavos > 0 ? formatPhp(row.credit_balance_centavos) : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-[#1D3557] pt-2 flex flex-wrap items-baseline justify-between gap-2 text-xs font-bold text-[#0F1D30] tabular-nums">
          <span>Trial Balance Totals</span>
          <div className="flex items-baseline gap-3">
            <span className="ledger-double-rule">
              Debit {formatPhp(snapshot.total_debits_centavos)}
            </span>
            <span className="ledger-double-rule">
              Credit {formatPhp(snapshot.total_credits_centavos)}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function DeliverablesView({
  workspaceId,
  deliverables,
  entries,
  bankTransactions,
  watermarkLocked = false,
  watermarkUnlockCredits = 0,
  unlocking = false,
  purging = false,
  ra10173Certificate,
  onUnlockKaliwaan,
  onPurgeArtifacts,
  onSelectBundle,
  onPatched,
}: {
  workspaceId: string;
  deliverables: BookkeepingDeliverables;
  entries: BookkeepingEntryRecord[];
  bankTransactions: BankTransactionView[];
  watermarkLocked?: boolean;
  watermarkUnlockCredits?: number;
  unlocking?: boolean;
  purging?: boolean;
  ra10173Certificate?: {
    certificate_code: string;
    purged_at_manila: string;
    purged_files_count: number;
  } | null;
  onUnlockKaliwaan?: () => void | Promise<void>;
  onPurgeArtifacts?: () => void | Promise<void>;
  onSelectBundle?: (promoCode: string) => void;
  onPatched: (resJson?: Record<string, unknown>) => void | Promise<void>;
}) {
  const exec = deliverables.executive_report;
  const leak = deliverables.payout_leak_summary;
  const fs = deliverables.financial_statements;
  const recon = deliverables.bank_reconciliation;
  const bir = deliverables.bir_tax_compliance;
  const tracker = bir.vat_threshold_tracker;

  return (
    <div className="space-y-3">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-white px-3 py-2 text-[11px] text-[#52627A]"
        data-testid="non-cas-banner"
      >
        <span className="flex items-center gap-1.5 font-medium text-[#1D3557]">
          <Shield className="h-3.5 w-3.5 shrink-0" />
          Pre-Filing Working Paper — Not a BIR-Accredited CAS or Official Sales Invoice
        </span>
        {ra10173Certificate?.certificate_code ? (
          <Badge variant="default" data-testid="ra10173-cert-badge">
            RA 10173 Purged · {ra10173Certificate.certificate_code}
          </Badge>
        ) : onPurgeArtifacts ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={purging}
            data-testid="ra10173-purge-btn"
            onClick={() => void onPurgeArtifacts()}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {purging ? 'Purging Raw Files...' : 'RA 10173: Delete Raw Files'}
          </Button>
        ) : null}
      </div>

      {watermarkLocked && (
        <Card
          className="cattleya-sheet border-l-[4px] border-l-[#E5A00D] bg-[#FFFDF5]"
          data-testid="kaliwaan-watermark-banner"
        >
          <CardContent className="pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-display text-sm font-bold text-[#0F1D30]">
                  Watermarked Kaliwaan Preview (0 Credits Spent)
                </p>
                <p className="text-xs text-[#52627A]">
                  Headline variance totals and tax cliff checks are live. Line-item names and exports
                  are masked until unlocked.
                </p>
              </div>
              {onUnlockKaliwaan && (
                <Button
                  type="button"
                  variant="stamp"
                  size="sm"
                  disabled={unlocking}
                  data-testid="unlock-kaliwaan-btn"
                  onClick={() => void onUnlockKaliwaan()}
                >
                  <LockOpen className="h-4 w-4" />
                  {unlocking
                    ? 'Unlocking Ledger...'
                    : `Unlock Full Ledger · ${watermarkUnlockCredits} Credits`}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {!watermarkLocked && onSelectBundle && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-[#FFFDF5] px-3 py-2.5"
          data-testid="post-unlock-bundle-card"
        >
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#0F1D30]">
              More stores or clients on your desktop?
            </p>
            <p className="text-[11px] text-[#52627A]">
              Roll over unused credits across separate Client TIN Folders under 1 shared wallet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="stamp"
              size="sm"
              data-testid="upsell-3client-btn"
              onClick={() => onSelectBundle('Bookkeeper3Client399_30d')}
            >
              Load 3-Client Desktop · ₱399
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="upsell-3store-btn"
              onClick={() => onSelectBundle('Seller3Store249_14d')}
            >
              Load 3-Store Seller · ₱249
            </Button>
          </div>
        </div>
      )}

      <Tabs defaultValue="executive" className="space-y-3">
      <TabsList className="flex flex-wrap h-auto gap-1 border-b border-[#D5DFEC] pb-1">
        <TabsTrigger
          value="executive"
          data-testid="deliverable-tab-executive"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Executive
        </TabsTrigger>
        <TabsTrigger
          value="journals"
          data-testid="deliverable-tab-journals"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Journals
        </TabsTrigger>
        <TabsTrigger
          value="ledger"
          data-testid="deliverable-tab-ledger"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Ledger & TB
        </TabsTrigger>
        <TabsTrigger
          value="statements"
          data-testid="deliverable-tab-statements"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Statements
        </TabsTrigger>
        <TabsTrigger
          value="recon"
          data-testid="deliverable-tab-recon"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Bank Recon
        </TabsTrigger>
        <TabsTrigger
          value="tax"
          data-testid="deliverable-tab-tax"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          BIR Tax
        </TabsTrigger>
        <TabsTrigger
          value="entries"
          data-testid="deliverable-tab-entries"
          className="flex-none min-w-[calc(33.33%-0.25rem)] sm:min-w-0 sm:flex-1 px-2 text-xs"
        >
          Entries ({entries.length})
        </TabsTrigger>
      </TabsList>

      {/* ================= 1. EXECUTIVE REPORT ================= */}
      <TabsContent value="executive" className="space-y-3">
        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>{exec.business_name}</CardTitle>
                <p className="text-xs text-[#52627A] mt-0.5">
                  Period: {formatManilaShortDate(exec.period_start)} to{' '}
                  {formatManilaShortDate(exec.period_end)} · {REGIME_LABELS[exec.tax_regime]}
                </p>
              </div>
              {exec.tin && (
                <span className="font-serial text-xs text-[#52627A] shrink-0">TIN {exec.tin}</span>
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 divide-y divide-[#E3EAF3]">
                <MetricRow
                  label="Gross Sales"
                  value={formatPhp(exec.headline_metrics.gross_sales_centavos)}
                  highlight
                />
                <MetricRow
                  label="Total Expenses"
                  value={formatPhp(exec.headline_metrics.total_expenses_centavos)}
                />
                <MetricRow
                  label="Net Income"
                  value={formatPhp(exec.headline_metrics.net_income_centavos)}
                  highlight
                  doubleRule
                />
                <MetricRow
                  label="Cumulative YTD Gross Sales"
                  value={formatPhp(exec.headline_metrics.cumulative_ytd_gross_sales_centavos)}
                />
              </div>

              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 divide-y divide-[#E3EAF3]">
                <MetricRow
                  label="Ending Cash, Bank & E-Wallet"
                  value={formatPhp(exec.headline_metrics.ending_cash_total_centavos)}
                  highlight
                />
                <MetricRow
                  label="Cash on Hand / Bank / E-Wallet"
                  value={`${formatPhp(exec.headline_metrics.cash_on_hand_centavos)} · ${formatPhp(exec.headline_metrics.cash_in_bank_centavos)} · ${formatPhp(exec.headline_metrics.ewallet_balance_centavos)}`}
                />
                <MetricRow
                  label="Accounts Receivable / Payable"
                  value={`AR ${formatPhp(exec.headline_metrics.accounts_receivable_centavos)} · AP ${formatPhp(exec.headline_metrics.accounts_payable_centavos)}`}
                />
                <MetricRow
                  label="Net VAT / Est. Income Tax"
                  value={`${formatPhp(exec.headline_metrics.net_vat_payable_centavos)} / ${formatPhp(exec.headline_metrics.estimated_income_pct_tax_centavos)}`}
                />
              </div>
            </div>

            {leak && (leak.marketplace_orders_count > 0 || leak.total_leak_centavos > 0) && (
              <div
                className="rounded-[5px] border border-[#D5DFEC] border-l-[3px] border-l-[#E5A00D] bg-[#FFFDF5] p-3 space-y-2"
                data-testid="payout-leak-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#0F1D30]">
                    Marketplace Payout Leak & Shipping Clawback
                  </h3>
                  <Badge variant="warning">{leak.leak_pct_of_gross.toFixed(2)}% leak</Badge>
                </div>
                <div className="divide-y divide-[#E3EAF3]">
                  <MetricRow
                    label={`Marketplace Gross Sales (${leak.marketplace_orders_count} orders)`}
                    value={formatPhp(leak.marketplace_gross_sales_centavos)}
                  />
                  <MetricRow
                    label="Platform Commissions & Fees"
                    value={formatPhp(leak.platform_fees_and_commissions_centavos)}
                  />
                  <MetricRow
                    label="Shipping Overcharge / Clawback"
                    value={formatPhp(leak.shipping_clawback_centavos)}
                  />
                  <MetricRow
                    label="RR 16-2023 Withholding Tax (CWT 1400)"
                    value={formatPhp(leak.withholding_tax_cwt_centavos)}
                  />
                  <MetricRow
                    label="Net Expected Marketplace Payout"
                    value={formatPhp(leak.net_expected_payout_centavos)}
                    highlight
                    doubleRule
                  />
                </div>
              </div>
            )}

            <div className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-2">
              <h3 className="font-display text-sm font-bold text-[#0F1D30]">
                Audit Checks & Anomalies
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                  <p className="text-[#52627A]">Included Entries</p>
                  <p className="font-bold text-[#0F1D30]">
                    {exec.anomalies.included_entries_count} / {exec.anomalies.total_entries_count}
                  </p>
                </div>
                <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                  <p className="text-[#52627A]">Entries to Check</p>
                  <p className="font-bold text-[#0F1D30]">{exec.anomalies.needs_review_count}</p>
                </div>
                <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                  <p className="text-[#52627A]">VAT Math Off</p>
                  <p className="font-bold text-[#A61E2A]">{exec.anomalies.math_mismatch_count}</p>
                </div>
                <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                  <p className="text-[#52627A]">Possible Duplicates</p>
                  <p className="font-bold text-[#5C3D00]">
                    {exec.anomalies.duplicate_suspect_count}
                  </p>
                </div>
              </div>

              {exec.anomalies.flag_summaries.length > 0 && (
                <ul className="space-y-1 text-xs text-[#5C3D00] bg-[#FFFDF5] border-l-[3px] border-l-[#E5A00D] px-3 py-2">
                  {exec.anomalies.flag_summaries.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            {exec.deterministic_highlights.length > 0 && (
              <div className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-1.5">
                <h3 className="font-display text-sm font-bold text-[#0F1D30]">Key Insights</h3>
                <ul className="space-y-1 text-xs text-[#0F1D30]">
                  {exec.deterministic_highlights.map((h, idx) => (
                    <li key={idx} className="leading-relaxed">
                      • {h}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-[11px] text-[#52627A] leading-relaxed">{exec.disclaimer}</p>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ================= 2. SPECIAL & GENERAL JOURNALS ================= */}
      <TabsContent value="journals" className="space-y-3">
        {JOURNAL_ORDER.map((kind) => {
          const list = deliverables.journals[kind] ?? [];
          return (
            <Card key={kind} className="cattleya-sheet">
              <CardHeader className="border-b border-[#E3EAF3] pb-2.5">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{JOURNAL_LABELS[kind]}</CardTitle>
                  <Badge variant="secondary">{list.length} entries</Badge>
                </div>
              </CardHeader>
              <CardContent className="pt-3 space-y-2.5">
                {list.length === 0 ? (
                  <p className="text-xs text-[#52627A]">No entries posted to this journal.</p>
                ) : (
                  list.map((je) => (
                    <div
                      key={je.id}
                      className="rounded-[4px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E3EAF3] pb-1.5">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#0F1D30] mr-2">
                            {je.counterparty}
                          </span>
                          <span className="text-[#52627A]">
                            {formatManilaShortDate(je.date)}
                          </span>
                        </div>
                        <span className="font-serial text-[11px] text-[#52627A]">
                          {je.reference}
                        </span>
                      </div>
                      <p className="text-[#52627A]">{je.description}</p>
                      <div className="divide-y divide-[#E3EAF3] bg-white rounded-[4px] border border-[#E3EAF3] px-2.5">
                        {je.lines.map((line, idx) => (
                          <div
                            key={`${je.id}-line-${idx}`}
                            className="flex flex-wrap items-baseline justify-between gap-2 py-1.5"
                          >
                            <span className="text-[#0F1D30] min-w-0 flex-1">
                              <span className="font-serial text-[#52627A] mr-1.5">
                                {line.coa_code}
                              </span>
                              {line.account_name}
                            </span>
                            <div className="flex items-baseline gap-3 tabular-nums shrink-0">
                              <span className="text-[#0F1D30]">
                                {line.debit_centavos > 0
                                  ? `Dr ${formatPhp(line.debit_centavos)}`
                                  : ''}
                              </span>
                              <span className="text-[#1D3557]">
                                {line.credit_centavos > 0
                                  ? `Cr ${formatPhp(line.credit_centavos)}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end gap-4 tabular-nums font-semibold text-[#1D3557]">
                        <span>Total Dr {formatPhp(je.total_debit_centavos)}</span>
                        <span>Total Cr {formatPhp(je.total_credit_centavos)}</span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          );
        })}
      </TabsContent>

      {/* ================= 3. GENERAL LEDGER & TRIAL BALANCE ================= */}
      <TabsContent value="ledger" className="space-y-3">
        <TrialBalanceCard
          title="Adjusted Trial Balance"
          snapshot={deliverables.trial_balance.adjusted}
        />
        <TrialBalanceCard
          title="Unadjusted Trial Balance"
          snapshot={deliverables.trial_balance.unadjusted}
        />

        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <CardTitle className="text-base">General Ledger Accounts</CardTitle>
          </CardHeader>
          <CardContent className="pt-3 space-y-2.5">
            {deliverables.general_ledger.length === 0 ? (
              <p className="text-xs text-[#52627A]">No general ledger postings recorded.</p>
            ) : (
              deliverables.general_ledger.map((acct) => (
                <div
                  key={acct.coa_code}
                  className="rounded-[4px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-1.5 text-xs"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-bold text-[#0F1D30]">
                      <span className="font-serial text-[#1D3557] mr-1.5">{acct.coa_code}</span>
                      {acct.account_name}
                    </span>
                    <span className="font-display font-extrabold tabular-nums text-[#0F1D30]">
                      Ending {formatPhp(acct.ending_balance_centavos)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 tabular-nums text-[#52627A]">
                    <span>Total Debits: {formatPhp(acct.total_debits_centavos)}</span>
                    <span>Total Credits: {formatPhp(acct.total_credits_centavos)}</span>
                    <span>Postings: {acct.postings.length}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* ================= 4. FINANCIAL STATEMENTS ================= */}
      <TabsContent value="statements" className="space-y-3">
        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <CardTitle className="text-base">Income Statement (P&L)</CardTitle>
          </CardHeader>
          <CardContent className="pt-3 divide-y divide-[#E3EAF3]">
            <MetricRow
              label="Sales & Service Revenue"
              value={formatPhp(fs.income_statement.sales_service_revenue_centavos)}
            />
            <MetricRow
              label="Marketplace Sales Revenue"
              value={formatPhp(fs.income_statement.marketplace_revenue_centavos)}
            />
            <MetricRow
              label="Less: Sales Discounts & Allowances"
              value={formatPhp(fs.income_statement.sales_discounts_centavos)}
            />
            <MetricRow
              label="Net Sales"
              value={formatPhp(fs.income_statement.net_sales_centavos)}
              highlight
            />
            <MetricRow
              label="Less: Cost of Goods Sold"
              value={formatPhp(fs.income_statement.cost_of_goods_sold_centavos)}
            />
            <MetricRow
              label="Gross Profit"
              value={formatPhp(fs.income_statement.gross_profit_centavos)}
              highlight
            />
            {fs.income_statement.operating_expenses_by_account.map((opex) => (
              <MetricRow
                key={opex.coa_code}
                label={`${opex.coa_code} · ${opex.account_name}`}
                value={formatPhp(opex.amount_centavos)}
              />
            ))}
            <MetricRow
              label="Total Operating Expenses"
              value={formatPhp(fs.income_statement.total_operating_expenses_centavos)}
              highlight
            />
            <MetricRow
              label="Operating Income"
              value={formatPhp(fs.income_statement.operating_income_centavos)}
            />
            <MetricRow
              label="Income / Percentage Tax Provision"
              value={formatPhp(fs.income_statement.tax_provision_centavos)}
            />
            <MetricRow
              label="Net Income"
              value={formatPhp(fs.income_statement.net_income_centavos)}
              highlight
              doubleRule
            />
          </CardContent>
        </Card>

        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Balance Sheet</CardTitle>
              <Badge variant={fs.balance_sheet.is_balanced ? 'default' : 'destructive'}>
                {fs.balance_sheet.is_balanced ? 'Balanced' : 'Out of Balance'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-3 space-y-3">
            <div className="divide-y divide-[#E3EAF3]">
              <p className="text-xs font-bold text-[#1D3557] pb-1">Assets</p>
              <MetricRow
                label="Cash on Hand"
                value={formatPhp(fs.balance_sheet.assets.cash_on_hand_centavos)}
              />
              <MetricRow
                label="Cash in Bank"
                value={formatPhp(fs.balance_sheet.assets.cash_in_bank_centavos)}
              />
              <MetricRow
                label="E-Wallet (GCash / Maya)"
                value={formatPhp(fs.balance_sheet.assets.ewallet_balance_centavos)}
              />
              <MetricRow
                label="Accounts Receivable"
                value={formatPhp(fs.balance_sheet.assets.accounts_receivable_centavos)}
              />
              <MetricRow
                label="Merchandise Inventory"
                value={formatPhp(fs.balance_sheet.assets.merchandise_inventory_centavos)}
              />
              <MetricRow
                label="Input VAT Claimable"
                value={formatPhp(fs.balance_sheet.assets.input_vat_claimable_centavos)}
              />
              <MetricRow
                label="Creditable Withholding Tax"
                value={formatPhp(fs.balance_sheet.assets.creditable_withholding_tax_centavos)}
              />
              <MetricRow
                label="Net Property & Equipment"
                value={formatPhp(fs.balance_sheet.assets.net_property_equipment_centavos)}
              />
              <MetricRow
                label="Total Assets"
                value={formatPhp(fs.balance_sheet.assets.total_assets_centavos)}
                highlight
                doubleRule
              />
            </div>

            <div className="divide-y divide-[#E3EAF3]">
              <p className="text-xs font-bold text-[#1D3557] pb-1">Liabilities & Equity</p>
              <MetricRow
                label="Accounts Payable"
                value={formatPhp(fs.balance_sheet.liabilities.accounts_payable_centavos)}
              />
              <MetricRow
                label="Output VAT Payable"
                value={formatPhp(fs.balance_sheet.liabilities.output_vat_payable_centavos)}
              />
              <MetricRow
                label="Income / Percentage Tax Payable"
                value={formatPhp(
                  fs.balance_sheet.liabilities.income_percentage_tax_payable_centavos,
                )}
              />
              <MetricRow
                label="Statutory Contributions Payable"
                value={formatPhp(
                  fs.balance_sheet.liabilities.statutory_contributions_payable_centavos,
                )}
              />
              <MetricRow
                label="Withholding Tax Payable"
                value={formatPhp(fs.balance_sheet.liabilities.withholding_tax_payable_centavos)}
              />
              <MetricRow
                label="Total Liabilities"
                value={formatPhp(fs.balance_sheet.liabilities.total_liabilities_centavos)}
                highlight
              />
              <MetricRow
                label="Owner's Capital"
                value={formatPhp(fs.balance_sheet.equity.owners_capital_centavos)}
              />
              <MetricRow
                label="Retained Earnings / Opening Equity"
                value={formatPhp(fs.balance_sheet.equity.retained_earnings_centavos)}
              />
              <MetricRow
                label="Current Period Net Income"
                value={formatPhp(fs.balance_sheet.equity.current_period_net_income_centavos)}
              />
              <MetricRow
                label="Total Liabilities & Equity"
                value={formatPhp(fs.balance_sheet.total_liabilities_and_equity_centavos)}
                highlight
                doubleRule
              />
            </div>
          </CardContent>
        </Card>

        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <CardTitle className="text-base">Cash Flow Summary</CardTitle>
          </CardHeader>
          <CardContent className="pt-3 divide-y divide-[#E3EAF3]">
            <MetricRow
              label="Beginning Cash, Bank & E-Wallet"
              value={formatPhp(fs.cash_flow.beginning_cash_total_centavos)}
            />
            <MetricRow
              label="Operating Cash Inflows"
              value={formatPhp(fs.cash_flow.operating_inflows_centavos)}
            />
            <MetricRow
              label="Operating Cash Outflows"
              value={formatPhp(fs.cash_flow.operating_outflows_centavos)}
            />
            <MetricRow
              label="Net Operating Cash Flow"
              value={formatPhp(fs.cash_flow.net_operating_cash_flow_centavos)}
              highlight
            />
            <MetricRow
              label="Investing Cash Flow"
              value={formatPhp(fs.cash_flow.investing_cash_flow_centavos)}
            />
            <MetricRow
              label="Financing Cash Flow"
              value={formatPhp(fs.cash_flow.financing_cash_flow_centavos)}
            />
            <MetricRow
              label="Ending Cash, Bank & E-Wallet"
              value={formatPhp(fs.cash_flow.ending_cash_total_centavos)}
              highlight
              doubleRule
            />
          </CardContent>
        </Card>
      </TabsContent>

      {/* ================= 5. BANK & E-WALLET RECONCILIATION ================= */}
      <TabsContent value="recon" className="space-y-3">
        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Bank & E-Wallet Reconciliation</CardTitle>
              <Badge variant={recon.is_reconciled ? 'default' : 'warning'}>
                {recon.is_reconciled ? 'Reconciled' : 'Variance Detected'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-3 space-y-3">
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                <p className="text-[#52627A]">Matched</p>
                <p className="font-bold text-[#1D3557]">{recon.matched_count}</p>
              </div>
              <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                <p className="text-[#52627A]">Unmatched Expense</p>
                <p className="font-bold text-[#5C3D00]">{recon.unmatched_expense_count}</p>
              </div>
              <div className="rounded-[4px] bg-[#F4F6F9] p-2">
                <p className="text-[#52627A]">Unmatched Deposit</p>
                <p className="font-bold text-[#0F1D30]">{recon.unmatched_deposit_count}</p>
              </div>
            </div>

            <div className="divide-y divide-[#E3EAF3]">
              <MetricRow
                label="Book Ending Bank & E-Wallet"
                value={formatPhp(recon.book_ending_bank_ewallet_centavos)}
              />
              <MetricRow
                label="Statement Ending Balance"
                value={formatPhp(recon.statement_ending_balance_centavos)}
              />
              <MetricRow
                label="Deposits in Transit"
                value={formatPhp(recon.deposits_in_transit_centavos)}
              />
              <MetricRow
                label="Outstanding Payments"
                value={formatPhp(recon.outstanding_payments_centavos)}
              />
              <MetricRow
                label="Adjusted Bank Balance"
                value={formatPhp(recon.adjusted_bank_balance_centavos)}
                highlight
              />
              <MetricRow
                label="Adjusted Book Balance"
                value={formatPhp(recon.adjusted_book_balance_centavos)}
                highlight
              />
              <MetricRow
                label="Reconciliation Difference"
                value={formatPhp(recon.reconciliation_difference_centavos)}
                highlight
                doubleRule
              />
            </div>

            {recon.lines.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <h3 className="text-xs font-bold text-[#1D3557]">Statement Line Matching</h3>
                <div className="divide-y divide-[#E3EAF3] rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC]">
                  {recon.lines.map((line) => (
                    <div
                      key={line.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[#0F1D30] break-words">
                          {line.description}
                        </p>
                        <p className="text-[11px] text-[#52627A]">
                          {formatManilaShortDate(line.transaction_date)}
                          {line.reference_no ? ` · ${line.reference_no}` : ''}
                          {line.matched_counterparty
                            ? ` · Matched to ${line.matched_counterparty}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="tabular-nums font-semibold text-[#0F1D30]">
                          {line.credit_centavos > 0
                            ? `+${formatPhp(line.credit_centavos)}`
                            : `-${formatPhp(line.debit_centavos)}`}
                        </span>
                        <Badge
                          variant={
                            line.match_status === 'MATCHED_RECEIPT'
                              ? 'default'
                              : line.match_status === 'UNMATCHED_DEPOSIT'
                                ? 'secondary'
                                : 'warning'
                          }
                        >
                          {line.match_status === 'MATCHED_RECEIPT'
                            ? 'Matched'
                            : line.match_status === 'UNMATCHED_DEPOSIT'
                              ? 'Unmatched Deposit'
                              : 'Unmatched Expense'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {bankTransactions.length > 0 && (
          <BankTransactionsEditableTable
            workspaceId={workspaceId}
            rows={bankTransactions}
            onReload={() => void onPatched()}
          />
        )}
      </TabsContent>

      {/* ================= 6. BIR RA 11976 TAX COMPLIANCE ================= */}
      <TabsContent value="tax" className="space-y-3">
        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#E3EAF3] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">BIR RA 11976 (EOPT Act) Tax Compliance</CardTitle>
              <Badge variant="default">{REGIME_LABELS[bir.tax_regime]}</Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-3 space-y-4">
            {tracker.vat_threshold_alert && (
              <Alert variant="warning">
                <AlertDescription>
                  Cumulative YTD gross sales ({formatPhp(tracker.cumulative_ytd_gross_sales_centavos)})
                  reached the ₱3,000,000.00 mandatory VAT registration threshold. Consult your
                  bookkeeper to transition to 12% VAT registration.
                </AlertDescription>
              </Alert>
            )}

            <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold text-[#1D3557]">
                  ₱3,000,000.00 VAT Registration Threshold Tracker
                </span>
                <span className="tabular-nums font-bold text-[#0F1D30]">
                  {tracker.utilization_pct.toFixed(1)}% used
                </span>
              </div>
              <Progress value={Math.min(100, tracker.utilization_pct)} />
              <div className="flex flex-wrap justify-between gap-2 text-[11px] tabular-nums text-[#52627A]">
                <span>YTD Gross: {formatPhp(tracker.cumulative_ytd_gross_sales_centavos)}</span>
                <span>Remaining: {formatPhp(tracker.remaining_before_threshold_centavos)}</span>
              </div>
            </div>

            <div className="divide-y divide-[#E3EAF3]">
              <p className="text-xs font-bold text-[#1D3557] pb-1">
                RA 11976 Document Substantiation
              </p>
              <MetricRow
                label="Primary Invoices (Sales / Service / Purchase)"
                value={String(bir.ra11976_summary.primary_invoice_count)}
              />
              <MetricRow
                label="Supplementary Receipts (OR / CR)"
                value={String(bir.ra11976_summary.supplementary_receipt_count)}
              />
              <MetricRow
                label="POS Z-Readings"
                value={String(bir.ra11976_summary.pos_z_reading_count)}
              />
              <MetricRow
                label="Disallowed Input VAT (Supplementary Receipts)"
                value={formatPhp(bir.ra11976_summary.disallowed_input_vat_centavos)}
              />
            </div>

            {bir.ra11976_summary.compliance_warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-[#5C3D00] bg-[#FFFDF5] border-l-[3px] border-l-[#E5A00D] px-3 py-2">
                {bir.ra11976_summary.compliance_warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}

            <div className="divide-y divide-[#E3EAF3]">
              <p className="text-xs font-bold text-[#1D3557] pb-1">VAT Computation</p>
              <MetricRow
                label="VATable Sales"
                value={formatPhp(bir.vat_summary.vatable_sales_centavos)}
              />
              <MetricRow
                label="VAT-Exempt Sales"
                value={formatPhp(bir.vat_summary.vat_exempt_sales_centavos)}
              />
              <MetricRow
                label="Zero-Rated Sales"
                value={formatPhp(bir.vat_summary.zero_rated_sales_centavos)}
              />
              <MetricRow
                label="Output VAT"
                value={formatPhp(bir.vat_summary.output_vat_centavos)}
                highlight
              />
              <MetricRow
                label="Claimable Input VAT"
                value={formatPhp(bir.vat_summary.claimable_input_vat_centavos)}
                highlight
              />
              <MetricRow
                label="Net VAT Payable"
                value={formatPhp(bir.vat_summary.net_vat_payable_centavos)}
                highlight
                doubleRule
              />
              <MetricRow
                label="Excess Input VAT Carryover"
                value={formatPhp(bir.vat_summary.excess_input_vat_centavos)}
              />
            </div>

            <div className="divide-y divide-[#E3EAF3]">
              <p className="text-xs font-bold text-[#1D3557] pb-1">
                Income & Percentage Tax Summary
              </p>
              <MetricRow
                label="Prior YTD Gross Sales"
                value={formatPhp(bir.income_tax_summary.prior_ytd_gross_sales_centavos)}
              />
              <MetricRow
                label="Period Gross Sales"
                value={formatPhp(bir.income_tax_summary.period_gross_sales_centavos)}
              />
              <MetricRow
                label="Cumulative YTD Gross Sales"
                value={formatPhp(bir.income_tax_summary.cumulative_ytd_gross_sales_centavos)}
                highlight
              />
              {bir.tax_regime === 'NON_VAT_8' && (
                <>
                  <MetricRow
                    label="8% Flat Non-VAT Annual Exemption"
                    value={formatPhp(bir.income_tax_summary.non_vat_8_exemption_centavos)}
                  />
                  <MetricRow
                    label="8% Flat Tax Due"
                    value={formatPhp(bir.income_tax_summary.eight_percent_tax_centavos)}
                    highlight
                  />
                </>
              )}
              {bir.tax_regime === 'NON_VAT_PERCENTAGE' && (
                <MetricRow
                  label="3% Percentage Tax Due"
                  value={formatPhp(bir.income_tax_summary.percentage_tax_3_pct_centavos)}
                  highlight
                />
              )}
              {bir.tax_regime === 'VAT_12' && (
                <MetricRow
                  label="Graduated Income Tax Estimate"
                  value={formatPhp(bir.income_tax_summary.graduated_income_tax_centavos)}
                  highlight
                />
              )}
              <MetricRow
                label="Total Income & Percentage Tax"
                value={formatPhp(bir.income_tax_summary.total_income_and_pct_tax_centavos)}
                highlight
              />
              <MetricRow
                label="Less: Creditable Withholding Tax"
                value={formatPhp(bir.income_tax_summary.creditable_withholding_tax_centavos)}
              />
              <MetricRow
                label="Net Tax Payable After CWT"
                value={formatPhp(bir.income_tax_summary.net_tax_payable_after_cwt_centavos)}
                highlight
                doubleRule
              />
              <MetricRow
                label="Withholding Tax Remittable"
                value={formatPhp(bir.income_tax_summary.withholding_tax_remittable_centavos)}
              />
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ================= 7. EDITABLE DOCUMENT ENTRIES (0 CREDITS) ================= */}
      <TabsContent value="entries" className="space-y-3">
        <BookkeepingEntriesEditableTable
          workspaceId={workspaceId}
          rows={entries}
          watermarkLocked={watermarkLocked}
          onPatched={onPatched}
        />
      </TabsContent>
    </Tabs>
    </div>
  );
}
