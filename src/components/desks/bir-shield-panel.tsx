'use client';

import React, { useState } from 'react';
import { Download, FileText, Play, Shield } from 'lucide-react';
import { BatchDropzone, type QueuedFileItem } from '@/components/action-cards/batch-dropzone';
import { SaveStatusBadge, useDebouncedRowPatch } from '@/components/action-cards/editable-data-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { BirShieldComputedItem, BirShieldDeliverables } from '@/lib/engines/bir-shield';
import { centavosToPesosNumber, formatPhp, pesosToCentavos } from '@/lib/engines/centavos';

export function BirShieldPanel({
  workspaceId,
  availableCredits,
  running,
  items,
  deliverables,
  onExecuteCard,
  onPatched,
}: {
  workspaceId?: string;
  availableCredits: number;
  running: boolean;
  items: BirShieldComputedItem[];
  deliverables?: BirShieldDeliverables | null;
  onExecuteCard: (
    cardSlug: string,
    uploadList: QueuedFileItem[],
    buildBody: (wsId: string | undefined, artifactIds: string[]) => Record<string, unknown>,
  ) => Promise<void>;
  onPatched: () => void | Promise<void>;
}) {
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId ?? 'pending', onPatched);

  return (
    <Card className="cattleya-sheet border-[#D5DFEC]" data-testid="bir-shield-panel">
      <CardHeader className="border-b border-[#E3EAF3]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#1D3557]" />
            <CardTitle className="text-base">
              BIR 2307 SAWT, Open-Case CMS &amp; Q1 BPLS Shield
            </CardTitle>
          </div>
          <span className="tabular-nums text-xs font-semibold text-[#1D3557]">
            From 2 cr · Auto-Filled 1701Q/2550Q/2551Q &amp; SAWT .DAT
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <p className="text-xs text-[#52627A] leading-relaxed">
          Upload BIR Form 2307 CWT PDFs/scans, eBIRForms confirmations, RDO CMS Open-Case printouts,
          or City Hall January BPLS assessments — or run the 1-Click PH Audit Sample below.
        </p>

        <BatchDropzone
          accept="image/jpeg,image/png,image/webp,application/pdf"
          maxFiles={15}
          samplePreset="receipts"
          unitLabel="2 cr / doc"
          estimateCredits={(q) => Math.max(2, q.length * 2)}
          availableCredits={availableCredits}
          queuedFiles={files}
          onFilesChange={setFiles}
          disabled={running}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Button
            type="button"
            disabled={running || files.length === 0}
            onClick={() =>
              void onExecuteCard('run-bir-shield', files, (wsId, artifactIds) => ({
                workspace_id: wsId,
                artifact_ids: artifactIds,
              })).then(() => setFiles([]))
            }
            data-testid="run-bir-shield-upload-btn"
          >
            <Play className="h-4 w-4" /> Audit Uploaded 2307 / CMS
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={running}
            onClick={() =>
              void onExecuteCard('run-bir-shield', [], (wsId) => ({
                workspace_id: wsId,
                use_sample: true,
              }))
            }
            data-testid="run-bir-shield-btn"
          >
            <Play className="h-4 w-4" /> 1-Click PH 2307 + CMS + BPLS Sample · 6 cr
          </Button>
        </div>

        {deliverables && (
          <div className="space-y-3 border-t border-dashed border-[#C5D2E3] pt-4" data-testid="bir-shield-results">
            {deliverables.cpa_handoff_triggered && (
              <Alert variant="warning">
                <AlertDescription className="text-xs">
                  <strong>CPA Handoff Recommended:</strong>{' '}
                  {deliverables.cpa_handoff_reasons.join(' ')}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">EOPT Tier</p>
                <p className="font-display font-bold text-[#0F1D30]">
                  {deliverables.eopt_taxpayer_tier}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">2307 Credits Claimed</p>
                <p className="font-display font-bold tabular-nums text-[#1D3557]">
                  {formatPhp(deliverables.total_2307_credit_claimed_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">CMS Exposure (Cleared: {deliverables.cms_cleared_count})</p>
                <p className="font-display font-bold tabular-nums text-[#A61E2A]">
                  {formatPhp(deliverables.cms_total_exposure_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">LGU LBT Overcharge</p>
                <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                  {formatPhp(deliverables.lgu_bpls_summary.over_assessment_variance_centavos)}
                </p>
              </div>
            </div>

            <div className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 text-xs space-y-1">
              <p className="font-semibold text-[#1D3557]">
                RMC 43-2021 eAFS Standard Naming Manifest
              </p>
              <p className="font-mono text-[11px] text-[#0F1D30] break-all">
                ITR: {deliverables.eafs_filenames.itr} · 2307: {deliverables.eafs_filenames.tax_credits_2307}
              </p>
              <p className="text-[11px] text-[#52627A]">
                Auto-Filled Form {deliverables.prefilled_return_summary.form_code}: Gross{' '}
                {formatPhp(deliverables.prefilled_return_summary.gross_sales_centavos)} · Net Due{' '}
                {formatPhp(deliverables.prefilled_return_summary.net_tax_payable_centavos)}
              </p>
            </div>

            {workspaceId && (
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="stamp" data-testid="download-bir-forms-pdf-btn">
                  <a href={`/api/workspaces/${workspaceId}/export?format=pdf&doc=bir-forms`}>
                    <FileText className="h-4 w-4" /> Auto-Filled {deliverables.prefilled_return_summary.form_code} &amp; BPLS (.PDF)
                  </a>
                </Button>
                <Button asChild size="sm" variant="outline" data-testid="download-sawt-dat-btn">
                  <a href={`/api/workspaces/${workspaceId}/export?format=sawt_dat`}>
                    <Download className="h-4 w-4" /> BIR SAWT (.DAT)
                  </a>
                </Button>
              </div>
            )}

            {workspaceId && items.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#1D3557]">
                    0-Credit Inline Verification ({items.length} items)
                  </p>
                  <SaveStatusBadge state={saveState} />
                </div>
                <div className="space-y-2">
                  {items.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#0F1D30]">{row.counterparty_or_agency}</span>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={row.status_code.includes('CLEARED') ? 'secondary' : row.math_mismatch || row.total_exposure_centavos > 0 ? 'destructive' : 'default'}>
                            {row.status_code}
                          </Badge>
                          <Switch
                            checked={row.include_in_run}
                            onCheckedChange={(checked) =>
                              patchRow('bir_shield_items', row.id, { include_in_run: checked }, true)
                            }
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">TIN</Label>
                          <Input
                            defaultValue={row.tin ?? ''}
                            placeholder="000-000-000-000"
                            onChange={(e) =>
                              patchRow('bir_shield_items', row.id, { tin: e.target.value || null })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">Income / Base (₱)</Label>
                          <Input
                            type="number"
                            step="0.01"
                            className="tabular-nums"
                            data-testid={`bir-income-${row.id}`}
                            defaultValue={centavosToPesosNumber(row.income_payment_centavos).toFixed(2)}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (Number.isFinite(n) && n >= 0) {
                                patchRow('bir_shield_items', row.id, {
                                  income_payment_centavos: pesosToCentavos(n),
                                });
                              }
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">Withheld / Due (₱)</Label>
                          <Input
                            type="number"
                            step="0.01"
                            className="tabular-nums"
                            data-testid={`bir-withheld-${row.id}`}
                            defaultValue={centavosToPesosNumber(row.tax_withheld_centavos).toFixed(2)}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (Number.isFinite(n) && n >= 0) {
                                patchRow('bir_shield_items', row.id, {
                                  tax_withheld_centavos: pesosToCentavos(n),
                                });
                              }
                            }}
                          />
                        </div>
                      </div>
                      {row.notes && <p className="text-[11px] text-[#52627A]">{row.notes}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
