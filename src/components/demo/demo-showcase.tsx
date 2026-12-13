'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calculator,
  FileText,
  Loader2,
  Play,
  RotateCcw,
  Scale,
  Shield,
  UploadCloud,
  Users,
} from 'lucide-react';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FileInput } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { BirShieldDeliverables } from '@/lib/engines/bir-shield';
import type { BookkeepingDeliverables } from '@/lib/engines/bookkeeping-types';
import { formatPhp } from '@/lib/engines/centavos';
import type { LegalShieldDeliverables, LegalWorkflowMode } from '@/lib/engines/legal-shield';
import type { PayrollProSummary } from '@/lib/engines/ph-payroll';
import type { PresyoDeliverables } from '@/lib/engines/presyo-costing';

type DemoDesk = 'accountant' | 'payroll' | 'legal' | 'socmed';

interface DemoRunResponse {
  ok: boolean;
  desk: DemoDesk;
  runs_used: number;
  runs_remaining: number;
  max_runs: number;
  gemini_live: boolean;
  files_processed: string[];
  result: {
    mode?: 'bookkeeping' | 'bir_shield';
    deliverables?:
      | BirShieldDeliverables
      | BookkeepingDeliverables
      | LegalShieldDeliverables
      | PresyoDeliverables;
    entries?: Array<{
      merchant_or_counterparty: string;
      coa_code: string;
      gross_centavos: number;
      vat_amount_centavos: number;
    }>;
    summary?: PayrollProSummary;
  };
}

const DESK_DESCRIPTIONS: Record<DemoDesk, { title: string; subtitle: string; docHint: string }> = {
  accountant: {
    title: 'Resibo & BIR Tax Shield',
    subtitle: 'Extracts PH receipts, BIR Form 2307s, CMS Open-Cases, or BPLS bills into balanced tax & SAWT summaries.',
    docHint: 'Upload a real receipt/invoice photo, BIR 2307 PDF, or bank CSV (max 2 files, 3 pages).',
  },
  payroll: {
    title: 'Sweldo & DOLE HR Pro',
    subtitle: 'Reads DTR timecards or runs multi-rate payroll with 2025 SSS MPF, PhilHealth 5%, Pag-IBIG & 13th-Month.',
    docHint: 'Upload a real DTR photo/PDF/CSV or test the 1-Click PH multi-rate roster sample.',
  },
  legal: {
    title: 'Singil & Kontrata Legal Shield',
    subtitle: 'Computes Nacar 6% interest, BP 22 5-banking-day deadlines, KP Form 7 vs 1-SCC & DOLE NTE-1.',
    docHint: 'Upload a real invoice, bounced check photo, incident report, or lease contract scan.',
  },
  socmed: {
    title: 'Presyo & Profit-Locked Benta',
    subtitle: 'Calculates true AP-to-EP yield cost, exposes Shopee/TikTok/GrabFood margin bleed & RMC 8-2024 Annex A.',
    docHint: 'Upload a real supplier receipt or recipe sheet to see true break-even SRPs.',
  },
};

export function DemoShowcase() {
  const [activeDesk, setActiveDesk] = useState<DemoDesk>('accountant');
  const [accountantMode, setAccountantMode] = useState<'bookkeeping' | 'bir_shield'>('bookkeeping');
  const [legalWorkflow, setLegalWorkflow] = useState<LegalWorkflowMode>('SINGIL_COLLECTION');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [runsRemaining, setRunsRemaining] = useState<number>(3);
  const [maxRuns, setMaxRuns] = useState<number>(3);
  const [geminiLive, setGeminiLive] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<DemoRunResponse | null>(null);
  const [fileInputKey, setFileInputKey] = useState<number>(0);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/demo/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        runs_remaining: number;
        max_runs: number;
        gemini_live: boolean;
      };
      setRunsRemaining(data.runs_remaining);
      setMaxRuns(data.max_runs);
      setGeminiLive(data.gemini_live);
    } catch {
      // ignore transient network check errors
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function runDemo(useSample: boolean) {
    setLoading(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('desk', activeDesk);
      form.append('use_sample', useSample ? 'true' : 'false');
      form.append('accountant_mode', accountantMode);
      form.append('legal_workflow', legalWorkflow);
      if (!useSample) {
        for (const f of selectedFiles.slice(0, 2)) {
          form.append('files', f);
        }
      }

      const res = await fetch('/api/demo/run', {
        method: 'POST',
        body: form,
      });
      const json = (await res.json()) as DemoRunResponse & {
        error?: { code?: string; message?: string };
      };
      if (!res.ok) {
        throw new Error(json.error?.message || 'Demo run could not complete.');
      }
      setLastResult(json);
      setRunsRemaining(json.runs_remaining);
      setMaxRuns(json.max_runs);
      setGeminiLive(json.gemini_live);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run demo.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetDemo() {
    setResetting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/demo/reset', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { runs_remaining: number; max_runs: number };
        setRunsRemaining(data.runs_remaining);
        setMaxRuns(data.max_runs);
      }
      setLastResult(null);
      setSelectedFiles([]);
      setFileInputKey((k) => k + 1);
    } finally {
      setResetting(false);
    }
  }

  const quotaPct = Math.round((runsRemaining / Math.max(1, maxRuns)) * 100);
  const deskInfo = DESK_DESCRIPTIONS[activeDesk];

  return (
    <div className="min-h-screen bg-[#F4F6F9]" data-testid="demo-landing-page">
      <header className="sticky top-0 z-40 border-b border-[#D5DFEC] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link href="/demo" className="shrink-0">
              <PalodLogo />
            </Link>
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <Link href="/demo">Overview</Link>
            </Button>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleResetDemo()}
              disabled={resetting || loading}
              data-testid="demo-reset-btn"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </Button>
            <Button asChild variant="stamp" size="sm" data-testid="demo-signup-cta">
              <Link href="/login?mode=signup">
                Full App <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="demo-stage-enter mx-auto max-w-5xl px-3 py-6 sm:px-6 space-y-5 pb-16">
        <section className="cattleya-sheet rounded-[6px] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#1D3557]">
                No Sign-Up · No Credit Loading · Live PH AI Back-Office
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F1D30]">
                Try Palod 4-Desk PH Negosyo OS in 30 Seconds
              </h1>
              <p className="text-xs sm:text-sm text-[#52627A] leading-relaxed">
                Test real receipts, BIR 2307s, DTR sheets, overdue invoices, or supplier recipes — or
                launch a 1-click Philippine sample across all 4 Desks.
              </p>
            </div>

            <div className="w-full sm:w-56 rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-3 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold text-[#1D3557]">
                <span>Free Teaser Runs</span>
                <span className="tabular-nums font-bold" data-testid="demo-quota-remaining">
                  {runsRemaining} / {maxRuns} left
                </span>
              </div>
              <Progress value={quotaPct} />
              <p className="text-[11px] text-[#52627A]">
                {geminiLive ? 'Live Gemini OCR Active' : 'Deterministic Demo Mode'} · Max 2 files / 3 PDF pgs
              </p>
            </div>
          </div>
        </section>

        {errorMsg && (
          <Alert variant="destructive" data-testid="demo-error-banner">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>{errorMsg}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleResetDemo()}
              >
                Reset Demo
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <Tabs
          value={activeDesk}
          onValueChange={(v) => {
            setActiveDesk(v as DemoDesk);
            setErrorMsg(null);
            setSelectedFiles([]);
            setFileInputKey((k) => k + 1);
          }}
        >
          <TabsList className="w-full overflow-x-auto">
            <TabsTrigger value="accountant" data-testid="demo-tab-accountant" className="gap-1.5">
              <Shield className="h-3.5 w-3.5" /> Resibo &amp; BIR
            </TabsTrigger>
            <TabsTrigger value="payroll" data-testid="demo-tab-payroll" className="gap-1.5">
              <Users className="h-3.5 w-3.5" /> Sweldo Pro
            </TabsTrigger>
            <TabsTrigger value="legal" data-testid="demo-tab-legal" className="gap-1.5">
              <Scale className="h-3.5 w-3.5" /> Singil &amp; Legal
            </TabsTrigger>
            <TabsTrigger value="socmed" data-testid="demo-tab-socmed" className="gap-1.5">
              <Calculator className="h-3.5 w-3.5" /> Presyo &amp; Benta
            </TabsTrigger>
          </TabsList>

          {(['accountant', 'payroll', 'legal', 'socmed'] as DemoDesk[]).map((deskKey) => (
            <TabsContent key={deskKey} value={deskKey}>
              <Card className="cattleya-sheet rounded-t-none border-t-0">
                <CardHeader className="border-b border-[#E3EAF3]">
                  <CardTitle className="text-base">{deskInfo.title}</CardTitle>
                  <p className="text-xs text-[#52627A]">{deskInfo.subtitle}</p>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {activeDesk === 'accountant' && (
                    <div className="space-y-1 max-w-sm">
                      <Label className="text-xs">Real Document Mode</Label>
                      <Select
                        value={accountantMode}
                        onValueChange={(v) => setAccountantMode(v as 'bookkeeping' | 'bir_shield')}
                      >
                        <SelectTrigger data-testid="demo-accountant-mode">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="bookkeeping">
                            Receipt / Invoice / Bank CSV -&gt; Double-Entry Books
                          </SelectItem>
                          <SelectItem value="bir_shield">
                            BIR 2307 / CMS Open-Case / City Hall BPLS Audit
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {activeDesk === 'legal' && (
                    <div className="space-y-1 max-w-sm">
                      <Label className="text-xs">Legal Document Type</Label>
                      <Select
                        value={legalWorkflow}
                        onValueChange={(v) => setLegalWorkflow(v as LegalWorkflowMode)}
                      >
                        <SelectTrigger data-testid="demo-legal-workflow">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SINGIL_COLLECTION">
                            Unpaid Invoice / Bounced Check (BP 22 &amp; 1-SCC)
                          </SelectItem>
                          <SelectItem value="DOLE_HR_SHIELD">
                            Employee Incident / NTE-1 &amp; Probation KPI
                          </SelectItem>
                          <SelectItem value="KONTRATA_SCAN">
                            Commercial Lease &amp; Contract Red-Flag Scan
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="rounded-[5px] border border-dashed border-[#8EA4C4] bg-[#F4F6F9] p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1D3557]">
                      <UploadCloud className="h-4 w-4" />
                      <span>Upload Real Document (Optional · JPG, PNG, WEBP, PDF, CSV)</span>
                    </div>
                    <p className="text-[11px] text-[#52627A]">{deskInfo.docHint}</p>
                    <FileInput
                      key={fileInputKey}
                      multiple
                      accept="image/jpeg,image/png,image/webp,application/pdf,text/csv"
                      data-testid="demo-file-input"
                      disabled={loading}
                      onChange={(e) => {
                        const list = Array.from(e.target.files ?? []).slice(0, 2);
                        setSelectedFiles(list);
                      }}
                    />
                    {selectedFiles.length > 0 && (
                      <p className="text-[11px] font-medium text-[#1D3557]">
                        Ready: {selectedFiles.map((f) => f.name).join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Button
                      type="button"
                      disabled={loading || selectedFiles.length === 0 || runsRemaining <= 0}
                      onClick={() => void runDemo(false)}
                      data-testid="demo-run-real-btn"
                    >
                      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                      Run With My Real Document
                    </Button>
                    <Button
                      type="button"
                      variant="stamp"
                      disabled={loading || runsRemaining <= 0}
                      onClick={() => void runDemo(true)}
                      data-testid="demo-run-sample-btn"
                    >
                      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                      Try 1-Click PH Sample
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>

        {lastResult && (
          <Card className="cattleya-sheet border-[#1D3557]" data-testid="demo-result-card">
            <CardHeader className="border-b border-[#E3EAF3]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#1D3557]" />
                  <CardTitle className="text-base">
                    Demo Output — {DESK_DESCRIPTIONS[lastResult.desk].title}
                  </CardTitle>
                </div>
                <Badge variant="default">
                  {lastResult.files_processed.length > 0
                    ? `${lastResult.files_processed.length} Real Doc(s)`
                    : 'PH Sample Output'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 pt-4 text-xs">
              {lastResult.desk === 'accountant' && lastResult.result.mode === 'bookkeeping' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Extracted Lines</p>
                      <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                        {lastResult.result.entries?.length ?? 0} entries
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Total Expenses</p>
                      <p className="font-display font-bold tabular-nums text-[#1D3557]">
                        {formatPhp(
                          (lastResult.result.deliverables as BookkeepingDeliverables)?.executive_report
                            ?.headline_metrics?.total_expenses_centavos ?? 0,
                        )}
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5 col-span-2 sm:col-span-1">
                      <p className="text-[#52627A]">Net Income</p>
                      <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                        {formatPhp(
                          (lastResult.result.deliverables as BookkeepingDeliverables)?.executive_report
                            ?.headline_metrics?.net_income_centavos ?? 0,
                        )}
                      </p>
                    </div>
                  </div>
                  {(lastResult.result.entries ?? []).map((entry, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-white px-3 py-2"
                    >
                      <span className="font-semibold text-[#0F1D30]">
                        {entry.merchant_or_counterparty} (COA {entry.coa_code})
                      </span>
                      <span className="tabular-nums font-bold text-[#1D3557]">
                        {formatPhp(entry.gross_centavos)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.desk === 'accountant' && lastResult.result.mode === 'bir_shield' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                    <p className="text-[#52627A]">EOPT Tier</p>
                    <p className="font-display font-bold text-[#0F1D30]">
                      {(lastResult.result.deliverables as BirShieldDeliverables).eopt_taxpayer_tier}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                    <p className="text-[#52627A]">2307 Credits Claimed</p>
                    <p className="font-display font-bold tabular-nums text-[#1D3557]">
                      {formatPhp(
                        (lastResult.result.deliverables as BirShieldDeliverables)
                          .total_2307_credit_claimed_centavos,
                      )}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                    <p className="text-[#52627A]">CMS Open Exposure</p>
                    <p className="font-display font-bold tabular-nums text-[#A61E2A]">
                      {formatPhp(
                        (lastResult.result.deliverables as BirShieldDeliverables)
                          .cms_total_exposure_centavos,
                      )}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                    <p className="text-[#52627A]">LGU Overcharge</p>
                    <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                      {formatPhp(
                        (lastResult.result.deliverables as BirShieldDeliverables).lgu_bpls_summary
                          .over_assessment_variance_centavos,
                      )}
                    </p>
                  </div>
                </div>
              )}

              {lastResult.desk === 'payroll' && lastResult.result.summary && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Total Gross</p>
                      <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                        {formatPhp(lastResult.result.summary.total_gross_centavos)}
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">De Minimis Exempt</p>
                      <p className="font-display font-bold tabular-nums text-[#1D3557]">
                        {formatPhp(lastResult.result.summary.total_deminimis_exempt_centavos)}
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">1601-C WHT</p>
                      <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                        {formatPhp(lastResult.result.summary.total_withholding_tax_1601c_centavos)}
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Net + Final Pay</p>
                      <p className="font-display font-bold tabular-nums text-[#1D3557]">
                        {formatPhp(lastResult.result.summary.total_net_payout_centavos)}
                      </p>
                    </div>
                  </div>
                  {lastResult.result.summary.items.map((emp, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-white px-3 py-2"
                    >
                      <span className="font-semibold text-[#0F1D30]">
                        {emp.employee_name} ({emp.pay_type})
                      </span>
                      <span className="tabular-nums font-bold text-[#1D3557]">
                        {formatPhp(emp.net_pay_centavos + emp.thirteenth_month_centavos)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.desk === 'legal' && lastResult.result.deliverables && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Total Collectible (w/ 6%)</p>
                      <p className="font-display font-bold tabular-nums text-[#1D3557]">
                        {formatPhp(
                          (lastResult.result.deliverables as LegalShieldDeliverables)
                            .total_collectible_centavos,
                        )}
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Small Claims (&lt;= ₱1M)</p>
                      <p className="font-display font-bold text-[#0F1D30]">
                        {(lastResult.result.deliverables as LegalShieldDeliverables).small_claims_eligible_count}{' '}
                        eligible
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5 col-span-2 sm:col-span-1">
                      <p className="text-[#52627A]">Red Flags / DOLE Gates</p>
                      <p className="font-display font-bold text-[#A61E2A]">
                        {(lastResult.result.deliverables as LegalShieldDeliverables).dole_high_risk_count +
                          (lastResult.result.deliverables as LegalShieldDeliverables).contract_red_flags_count}{' '}
                        flagged
                      </p>
                    </div>
                  </div>
                  {(lastResult.result.deliverables as LegalShieldDeliverables).items.map((it, idx) => (
                    <div
                      key={idx}
                      className="rounded-[5px] border border-[#D5DFEC] bg-white p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#0F1D30]">
                          {it.workflow_mode} · {it.counterparty_name}
                        </span>
                        <Badge variant={it.risk_severity === 'HIGH' || it.risk_severity === 'CRITICAL' ? 'destructive' : 'secondary'}>
                          {it.risk_severity}
                        </Badge>
                      </div>
                      <p className="text-[#52627A]">{it.recommended_action_text}</p>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.desk === 'socmed' && lastResult.result.deliverables && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Margin-Bleed Alerts</p>
                      <p className="font-display font-bold tabular-nums text-[#A61E2A]">
                        {(lastResult.result.deliverables as PresyoDeliverables).margin_bleed_count} SKUs
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                      <p className="text-[#52627A]">Cost Spikes</p>
                      <p className="font-display font-bold text-[#0F1D30]">
                        {(lastResult.result.deliverables as PresyoDeliverables).price_spike_count} items
                      </p>
                    </div>
                    <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5 col-span-2 sm:col-span-1">
                      <p className="text-[#52627A]">RMC 8-2024 Annex A</p>
                      <p className="font-display font-bold text-[#1D3557]">
                        {(lastResult.result.deliverables as PresyoDeliverables).annex_a_sworn_declaration
                          .exempt_under_500k
                          ? 'Exempt Eligible'
                          : '0.5% CWT'}
                      </p>
                    </div>
                  </div>
                  {(lastResult.result.deliverables as PresyoDeliverables).items.map((sku, idx) => (
                    <div
                      key={idx}
                      className="rounded-[5px] border border-[#D5DFEC] bg-white p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#0F1D30]">{sku.sku_or_dish_name}</span>
                        {sku.margin_bleed_alert && <Badge variant="destructive">MARGIN BLEED</Badge>}
                      </div>
                      <p className="tabular-nums text-[#1D3557]">
                        Walk-In {formatPhp(sku.walkin_srp_centavos)} · Shopee{' '}
                        {formatPhp(sku.shopee_srp_centavos)} · GrabFood{' '}
                        {formatPhp(sku.grabfood_srp_centavos)} · Floor{' '}
                        {formatPhp(sku.live_floor_price_centavos)}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="ticket-stub rounded-[5px] p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-bold text-[#0F1D30]">
                    Ready to download the auto-filled PDF, Excel (.XLSX), &amp; BIR .DAT files?
                  </p>
                  <p className="text-[11px] text-[#52627A]">
                    Unlock full Palod OS from ₱50 (60 credits, 0-credit edits &amp; forever-free exports).
                  </p>
                </div>
                <Button asChild size="sm" variant="stamp">
                  <Link href="/login?mode=signup">
                    Unlock Full App <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
