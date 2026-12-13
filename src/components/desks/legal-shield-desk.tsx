'use client';

import React, { useState } from 'react';
import { FileText, Play, Scale } from 'lucide-react';
import { BatchDropzone, type QueuedFileItem } from '@/components/action-cards/batch-dropzone';
import { SaveStatusBadge, useDebouncedRowPatch } from '@/components/action-cards/editable-data-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  LEGAL_UPL_SELF_HELP_DISCLAIMER,
  type LegalShieldComputedItem,
  type LegalShieldDeliverables,
  type LegalWorkflowMode,
} from '@/lib/engines/legal-shield';
import { centavosToPesosNumber, formatPhp, pesosToCentavos } from '@/lib/engines/centavos';

export function LegalShieldDesk({
  workspaceId,
  availableCredits,
  running,
  items,
  deliverables,
  initialZeroTin,
  onExecuteCard,
  onPatched,
}: {
  workspaceId?: string;
  availableCredits: number;
  running: boolean;
  items: LegalShieldComputedItem[];
  deliverables?: LegalShieldDeliverables | null;
  initialZeroTin?: boolean;
  onExecuteCard: (
    cardSlug: string,
    uploadList: QueuedFileItem[],
    buildBody: (wsId: string | undefined, artifactIds: string[]) => Record<string, unknown>,
  ) => Promise<void>;
  onPatched: () => void | Promise<void>;
}) {
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const [zeroTinMode, setZeroTinMode] = useState(Boolean(initialZeroTin));
  const [workflowHint, setWorkflowHint] = useState<LegalWorkflowMode>('SINGIL_COLLECTION');
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId ?? 'pending', onPatched);

  return (
    <div className="space-y-4" data-testid="legal-shield-desk">
      <Alert variant="warning">
        <AlertDescription className="text-xs leading-relaxed">
          {LEGAL_UPL_SELF_HELP_DISCLAIMER}
        </AlertDescription>
      </Alert>

      <Card className="cattleya-sheet">
        <CardHeader className="border-b border-[#E3EAF3]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[#1D3557]" />
              <CardTitle>Singil, DOLE HR Twin-Notice &amp; Kontrata Shield</CardTitle>
            </div>
            <span className="tabular-nums text-xs font-semibold text-[#1D3557]">
              From 2 cr · KP Form 7, Small Claims 1-SCC, BP 22 &amp; NTE-1
            </span>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Document Workflow Mode</Label>
              <Select
                value={workflowHint}
                onValueChange={(v) => setWorkflowHint(v as LegalWorkflowMode)}
              >
                <SelectTrigger data-testid="legal-workflow-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SINGIL_COLLECTION">
                    Utang &amp; Bounced PDC (Nacar 6%, BP 22, 1-SCC)
                  </SelectItem>
                  <SelectItem value="DOLE_HR_SHIELD">
                    DOLE HR Shield (D.O. 147-15 NTE-1 &amp; Art. 296)
                  </SelectItem>
                  <SelectItem value="KONTRATA_SCAN">
                    Commercial Lease &amp; Contract Red-Flag Scanner
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2">
              <div className="pr-2">
                <Label className="text-xs font-semibold text-[#0F1D30]">
                  Zero-TIN Anonymous Mode
                </Label>
                <p className="text-[11px] text-[#52627A]">
                  Omit personal TIN from generated demand/contract PDFs
                </p>
              </div>
              <Switch
                checked={zeroTinMode}
                onCheckedChange={setZeroTinMode}
                data-testid="zero-tin-switch"
              />
            </div>
          </div>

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
                void onExecuteCard('run-legal-shield', files, (wsId, artifactIds) => ({
                  workspace_id: wsId,
                  artifact_ids: artifactIds,
                  workflow_hint: workflowHint,
                  zero_tin_mode: zeroTinMode,
                })).then(() => setFiles([]))
              }
              data-testid="run-legal-upload-btn"
            >
              <Play className="h-4 w-4" /> Scan Uploaded Contracts / Invoices
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={running}
              onClick={() =>
                void onExecuteCard('run-legal-shield', [], (wsId) => ({
                  workspace_id: wsId,
                  use_sample: true,
                  workflow_hint: workflowHint,
                  zero_tin_mode: zeroTinMode,
                }))
              }
              data-testid="run-legal-shield-btn"
            >
              <Play className="h-4 w-4" /> 1-Click PH Singil + DOLE + Lease Sample · 8 cr
            </Button>
          </div>

          {deliverables && (
            <div className="space-y-4 border-t border-dashed border-[#C5D2E3] pt-4" data-testid="legal-shield-results">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                  <p className="text-[#52627A]">Total Collectible</p>
                  <p className="font-display font-bold tabular-nums text-[#1D3557]">
                    {formatPhp(deliverables.total_collectible_centavos)}
                  </p>
                </div>
                <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                  <p className="text-[#52627A]">Small Claims (&lt;= ₱1M)</p>
                  <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                    {deliverables.small_claims_eligible_count} cases
                  </p>
                </div>
                <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                  <p className="text-[#52627A]">BP 22 5-Day / KP Form 7</p>
                  <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                    {deliverables.bp22_active_count} BP 22 · {deliverables.barangay_kp_required_count} KP
                  </p>
                </div>
                <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                  <p className="text-[#52627A]">DOLE &amp; Contract Red Flags</p>
                  <p className="font-display font-bold tabular-nums text-[#A61E2A]">
                    {deliverables.dole_high_risk_count + deliverables.contract_red_flags_count} flagged
                  </p>
                </div>
              </div>

              {workspaceId && (
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="stamp" data-testid="download-legal-forms-pdf-btn">
                    <a href={`/api/workspaces/${workspaceId}/export?format=pdf`}>
                      <FileText className="h-4 w-4" /> Auto-Filled KP Form 7, 1-SCC, BP 22 &amp; NTE-1 (.PDF)
                    </a>
                  </Button>
                </div>
              )}

              {deliverables.escalation_scripts.length > 0 && (
                <div className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-2 text-xs">
                  <p className="font-semibold text-[#1D3557]">3-Stage Taglish Collection Scripts</p>
                  {deliverables.escalation_scripts.map((sc, idx) => (
                    <div key={idx} className="border-t border-[#E3EAF3] pt-2 first:border-t-0 first:pt-0 space-y-1">
                      <p className="font-bold text-[#0F1D30]">{sc.counterparty}</p>
                      <p className="text-[#52627A]">1. Friendly Viber: {sc.stage_1_friendly_viber}</p>
                      <p className="text-[#52627A]">2. Formal SOA: {sc.stage_2_firm_soa}</p>
                    </div>
                  ))}
                </div>
              )}

              {workspaceId && items.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#1D3557]">
                      0-Credit Case &amp; Principal Editing ({items.length} items)
                    </p>
                    <SaveStatusBadge state={saveState} />
                  </div>
                  {items.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#0F1D30]">
                          {row.workflow_mode} · {row.counterparty_name}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={row.risk_severity === 'HIGH' || row.risk_severity === 'CRITICAL' ? 'destructive' : 'secondary'}>
                            {row.risk_severity}
                          </Badge>
                          {row.small_claims_eligible && <Badge variant="default">1-SCC Eligible</Badge>}
                          {row.barangay_kp_required && <Badge variant="warning">KP Form 7 First</Badge>}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">Counterparty</Label>
                          <Input
                            defaultValue={row.counterparty_name}
                            onChange={(e) => {
                              if (e.target.value.trim()) {
                                patchRow('legal_shield_items', row.id, {
                                  counterparty_name: e.target.value,
                                });
                              }
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">Principal / Rent (₱)</Label>
                          <Input
                            type="number"
                            step="0.01"
                            className="tabular-nums"
                            data-testid={`legal-principal-${row.id}`}
                            defaultValue={centavosToPesosNumber(row.principal_centavos).toFixed(2)}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (Number.isFinite(n) && n >= 0) {
                                patchRow('legal_shield_items', row.id, {
                                  principal_centavos: pesosToCentavos(n),
                                });
                              }
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-[#52627A]">Total Collectible (w/ 6% Int)</Label>
                          <p className="font-display font-bold tabular-nums pt-2 text-[#1D3557]">
                            {formatPhp(row.total_collectible_centavos)}
                          </p>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#52627A]">{row.recommended_action_text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
