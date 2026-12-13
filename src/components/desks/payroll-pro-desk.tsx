'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, FileText, Play, Users } from 'lucide-react';
import { BatchDropzone, type QueuedFileItem } from '@/components/action-cards/batch-dropzone';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { PayrollProSummary } from '@/lib/engines/ph-payroll';
import { formatPhp } from '@/lib/engines/centavos';

export function PayrollProDesk({
  workspaceId,
  availableCredits,
  running,
  proSummary,
  hasPayrollItems,
  onExecuteCard,
}: {
  workspaceId?: string;
  availableCredits: number;
  running: boolean;
  proSummary?: PayrollProSummary | null;
  hasPayrollItems: boolean;
  onExecuteCard: (
    cardSlug: string,
    uploadList: QueuedFileItem[],
    buildBody: (wsId: string | undefined, artifactIds: string[]) => Record<string, unknown>,
  ) => Promise<void>;
}) {
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const [includeThirteenthMonth, setIncludeThirteenthMonth] = useState(true);
  const [isSecondCutoff, setIsSecondCutoff] = useState(true);

  return (
    <Card className="cattleya-sheet rounded-t-none border-t-0" data-testid="payroll-pro-desk">
      <CardHeader className="border-b border-[#E3EAF3]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#1D3557]" />
            <CardTitle>Sweldo &amp; DOLE HR Pro (1-Click Full Statutory Pack)</CardTitle>
          </div>
          <span className="tabular-nums text-xs font-semibold text-[#1D3557]">
            From 5 cr · BIR 2316, 1601-C, SSS MPF &amp; Backpay
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <p className="text-xs text-[#52627A] leading-relaxed">
          Computes mixed Daily / Monthly / Commission rates, DOLE Holiday + OT + NSD compounding,
          2025 SSS 15% (Regular + MPF + EC), PhilHealth 5%, Pag-IBIG, RR 4-2025 De Minimis exempt caps,
          PD 851 13th-Month Pay, and DOLE Labor Advisory 06-20 Final Backpay + COE + Quitclaim in 1 click.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex items-center justify-between rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2">
            <Label className="text-xs">Include PD 851 13th-Month Accrual</Label>
            <Switch
              checked={includeThirteenthMonth}
              onCheckedChange={setIncludeThirteenthMonth}
            />
          </div>
          <div className="flex items-center justify-between rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2">
            <Label className="text-xs">Katapusan (2nd Cutoff) Statutory Remittance</Label>
            <Switch
              checked={isSecondCutoff}
              onCheckedChange={setIsSecondCutoff}
            />
          </div>
        </div>

        <BatchDropzone
          accept="image/jpeg,image/png,image/webp,application/pdf,text/csv"
          allowCsv
          maxFiles={10}
          samplePreset="dtr"
          unitLabel="optional DTR"
          estimateCredits={(q) => Math.max(5, 6 + q.length * 2)}
          availableCredits={availableCredits}
          queuedFiles={files}
          onFilesChange={setFiles}
          disabled={running}
        />

        <Button
          type="button"
          className="w-full"
          disabled={running}
          data-testid="run-payroll-pro-btn"
          onClick={() =>
            void onExecuteCard('run-payroll-pro', files, (wsId, artifactIds) => ({
              workspace_id: wsId,
              use_sample: true,
              save_to_roster: true,
              is_second_cutoff: isSecondCutoff,
              include_thirteenth_month: includeThirteenthMonth,
              artifact_ids: artifactIds,
            })).then(() => setFiles([]))
          }
        >
          <Play className="h-4 w-4" /> Run 1-Click Sweldo Pro &amp; Auto-Fill 2316 / 1601-C · 6+ cr
        </Button>

        {proSummary && (
          <div className="space-y-3 border-t border-dashed border-[#C5D2E3] pt-4" data-testid="payroll-pro-results">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">Total Gross Comp</p>
                <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                  {formatPhp(proSummary.total_gross_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">De Minimis Exempt</p>
                <p className="font-display font-bold tabular-nums text-[#1D3557]">
                  {formatPhp(proSummary.total_deminimis_exempt_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">1601-C WHT + Gov Share</p>
                <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                  {formatPhp(
                    proSummary.total_withholding_tax_1601c_centavos +
                      proSummary.total_sss_ee_centavos +
                      proSummary.total_sss_er_centavos +
                      proSummary.total_philhealth_centavos +
                      proSummary.total_pagibig_centavos,
                  )}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">Total Net + Final Pay</p>
                <p className="font-display font-bold tabular-nums text-[#1D3557]">
                  {formatPhp(proSummary.total_net_payout_centavos)}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              {proSummary.items.map((emp, idx) => (
                <div
                  key={`${emp.employee_name}-${idx}`}
                  className="rounded-[5px] border border-[#D5DFEC] border-l-[3px] border-l-[#1D3557] bg-white p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-display font-bold text-[#0F1D30]">
                      {emp.employee_name} · {emp.pay_type}
                      {emp.is_separating ? ' (Final Backpay)' : ''}
                    </span>
                    <span className="font-display font-extrabold tabular-nums text-[#1D3557]">
                      {formatPhp(emp.net_pay_centavos + emp.thirteenth_month_centavos + emp.sil_payout_centavos)}
                    </span>
                  </div>
                  <p className="tabular-nums text-[#52627A]">
                    Gross {formatPhp(emp.gross_pay_centavos)} · SSS {formatPhp(emp.sss_ee_centavos)} (MPF {formatPhp(emp.sss_mpf_ee_centavos)}) · PH {formatPhp(emp.philhealth_ee_centavos)} · HDMF {formatPhp(emp.pagibig_ee_centavos)} · 1601-C Tax {formatPhp(emp.withholding_tax_centavos)} · 13th-Mo {formatPhp(emp.thirteenth_month_centavos)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {workspaceId && (proSummary || hasPayrollItems) && (
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              asChild
              size="sm"
              variant="stamp"
              data-testid="download-payroll-statutory-pdf-btn"
            >
              <a href={`/api/workspaces/${workspaceId}/export?format=pdf&doc=statutory`}>
                <FileText className="h-4 w-4" /> Auto-Filled BIR 2316, 1601-C &amp; COE (.PDF)
              </a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={`/api/workspaces/${workspaceId}/export?format=xlsx`}>
                <FileSpreadsheet className="h-4 w-4" /> Payroll &amp; Gov Register (.XLSX)
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
