'use client';

import React, { useState } from 'react';
import { Calculator, FileText, Play } from 'lucide-react';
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
import type { PresyoComputedBomItem, PresyoDeliverables, SalesChannelCode } from '@/lib/engines/presyo-costing';
import { centavosToPesosNumber, formatPhp, pesosToCentavos } from '@/lib/engines/centavos';

export function PresyoBentaDesk({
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
  items: PresyoComputedBomItem[];
  deliverables?: PresyoDeliverables | null;
  onExecuteCard: (
    cardSlug: string,
    uploadList: QueuedFileItem[],
    buildBody: (wsId: string | undefined, artifactIds: string[]) => Record<string, unknown>,
  ) => Promise<void>;
  onPatched: () => void | Promise<void>;
}) {
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const [primaryChannel, setPrimaryChannel] = useState<SalesChannelCode>('SHOPEE');
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId ?? 'pending', onPatched);

  return (
    <Card className="cattleya-sheet border-[#D5DFEC]" data-testid="presyo-benta-desk">
      <CardHeader className="border-b border-[#E3EAF3]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-[#1D3557]" />
            <CardTitle>Presyo &amp; Profit-Locked Benta (BOM + Channel Reverse-Pricer)</CardTitle>
          </div>
          <span className="tabular-nums text-xs font-semibold text-[#1D3557]">
            From 2 cr · Walk-In, Shopee, TikTok, GrabFood &amp; Annex &quot;A&quot; PDF
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div className="space-y-1">
            <Label className="text-xs">Primary Sales Channel (2025/2026 Fee Stack)</Label>
            <Select
              value={primaryChannel}
              onValueChange={(v) => setPrimaryChannel(v as SalesChannelCode)}
            >
              <SelectTrigger data-testid="presyo-channel-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="SHOPEE">Shopee (6% + 2.24% + PHP 5 OPF + CWT)</SelectItem>
                <SelectItem value="TIKTOK">TikTok Shop (5.5% + 2.24% + Live Affiliate)</SelectItem>
                <SelectItem value="GRABFOOD">GrabFood (28% VAT-Inc Commission)</SelectItem>
                <SelectItem value="LAZADA">Lazada Marketplace</SelectItem>
                <SelectItem value="WALK_IN">Walk-In / Direct COD (0% Platform Fee)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-[#52627A]">
            Converts raw AP cost -&gt; trimmed EP cost, alerts on hidden Margin Bleed, and auto-fills
            BIR RMC 8-2024 Annex &quot;A&quot; Sworn Declaration.
          </p>
        </div>

        <BatchDropzone
          accept="image/jpeg,image/png,image/webp,application/pdf"
          maxFiles={10}
          samplePreset="product-photos"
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
              void onExecuteCard('run-presyo-benta', files, (wsId, artifactIds) => ({
                workspace_id: wsId,
                artifact_ids: artifactIds,
                primary_channel: primaryChannel,
                active_marketplaces: ['Shopee', 'TikTok Shop', 'GrabFood'],
              })).then(() => setFiles([]))
            }
            data-testid="run-presyo-upload-btn"
          >
            <Play className="h-4 w-4" /> Price Uploaded Supplier Receipts
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={running}
            onClick={() =>
              void onExecuteCard('run-presyo-benta', [], (wsId) => ({
                workspace_id: wsId,
                use_sample: true,
                primary_channel: primaryChannel,
                active_marketplaces: ['Shopee', 'TikTok Shop', 'GrabFood'],
              }))
            }
            data-testid="run-presyo-benta-btn"
          >
            <Play className="h-4 w-4" /> 1-Click PH Menu &amp; Marketplace Sample · 6 cr
          </Button>
        </div>

        {deliverables && (
          <div className="space-y-3 border-t border-dashed border-[#C5D2E3] pt-4" data-testid="presyo-results">
            {deliverables.margin_bleed_count > 0 && (
              <Alert variant="warning">
                <AlertDescription className="text-xs">
                  <strong>Margin-Bleed Alert:</strong> {deliverables.margin_bleed_count} SKU(s) are
                  selling below break-even after marketplace commissions, AP-to-EP shrinkage, and CWT!
                </AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">SKUs Bleeding Cash</p>
                <p className="font-display font-bold tabular-nums text-[#A61E2A]">
                  {deliverables.margin_bleed_count} SKUs
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5">
                <p className="text-[#52627A]">Supplier Cost Spikes</p>
                <p className="font-display font-bold tabular-nums text-[#0F1D30]">
                  {deliverables.price_spike_count} alerts
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-2.5 col-span-2 sm:col-span-1">
                <p className="text-[#52627A]">RR 16-2023 CWT (&lt;= ₱500k Exempt)</p>
                <p className="font-display font-bold text-[#1D3557]">
                  {deliverables.annex_a_sworn_declaration.exempt_under_500k
                    ? 'Exempt Eligible'
                    : '0.5% Effective CWT'}
                </p>
              </div>
            </div>

            {workspaceId && (
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="stamp" data-testid="download-annex-a-pdf-btn">
                  <a href={`/api/workspaces/${workspaceId}/export?format=pdf`}>
                    <FileText className="h-4 w-4" /> Auto-Filled BIR Annex &quot;A&quot; &amp; Menu Costing (.PDF)
                  </a>
                </Button>
              </div>
            )}

            {workspaceId && items.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#1D3557]">
                    0-Credit Costing &amp; Live Floor Tuner ({items.length} SKUs)
                  </p>
                  <SaveStatusBadge state={saveState} />
                </div>
                {items.map((sku) => (
                  <div
                    key={sku.id}
                    className="rounded-[5px] border border-[#D5DFEC] bg-white p-3 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#0F1D30]">{sku.sku_or_dish_name}</span>
                      <div className="flex gap-1.5">
                        {sku.margin_bleed_alert && <Badge variant="destructive">MARGIN BLEED</Badge>}
                        {sku.price_spike_alert && <Badge variant="warning">COST SPIKE</Badge>}
                      </div>
                    </div>
                    <p className="text-[11px] text-[#52627A]">{sku.ingredient_summary}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#52627A]">AP Cost (₱)</Label>
                        <Input
                          type="number"
                          step="0.01"
                          className="tabular-nums"
                          data-testid={`presyo-ap-${sku.id}`}
                          defaultValue={centavosToPesosNumber(sku.ap_raw_cost_centavos).toFixed(2)}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n) && n >= 0) {
                              patchRow('presyo_bom_items', sku.id, {
                                ap_raw_cost_centavos: pesosToCentavos(n),
                              });
                            }
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#52627A]">Yield %</Label>
                        <Input
                          type="number"
                          min="1"
                          max="100"
                          className="tabular-nums"
                          defaultValue={String(sku.yield_pct)}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n) && n >= 1 && n <= 100) {
                              patchRow('presyo_bom_items', sku.id, {
                                yield_pct: Math.trunc(n),
                              });
                            }
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#52627A]">Current Price (₱)</Label>
                        <Input
                          type="number"
                          step="0.01"
                          className="tabular-nums"
                          data-testid={`presyo-price-${sku.id}`}
                          defaultValue={centavosToPesosNumber(sku.current_selling_price_centavos).toFixed(2)}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n) && n >= 0) {
                              patchRow('presyo_bom_items', sku.id, {
                                current_selling_price_centavos: pesosToCentavos(n),
                              });
                            }
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#52627A]">Floor / Max Voucher</Label>
                        <p className="font-display font-bold tabular-nums pt-2 text-[#1D3557]">
                          {formatPhp(sku.live_floor_price_centavos)} / {formatPhp(sku.max_safe_voucher_centavos)}
                        </p>
                      </div>
                    </div>
                    <p className="tabular-nums text-[11px] text-[#0F1D30]">
                      EP True Cost {formatPhp(sku.ep_true_cost_centavos)} · Recommended SRP — Walk-In{' '}
                      <strong>{formatPhp(sku.walkin_srp_centavos)}</strong> · Shopee{' '}
                      <strong>{formatPhp(sku.shopee_srp_centavos)}</strong> · TikTok{' '}
                      <strong>{formatPhp(sku.tiktok_srp_centavos)}</strong> · GrabFood{' '}
                      <strong>{formatPhp(sku.grabfood_srp_centavos)}</strong>
                    </p>
                    <p className="rounded-[4px] bg-[#F4F6F9] px-2.5 py-1.5 text-[11px] text-[#1D3557]">
                      Live Host Cue: {sku.live_host_cue}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
