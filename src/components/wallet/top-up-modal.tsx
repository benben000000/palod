'use client';

import React, { useEffect, useState } from 'react';
import { CreditCard, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getAgentModalOptions,
  getAgentQuickPicks,
  type PromoBundleOption,
} from '@/lib/billing/promo-bundles';
import type { ClientAgentCode } from './sachet-header-bar';

const AGENT_MODAL_META: Record<
  ClientAgentCode,
  { title: string; summary: string; defaultPromo: string }
> = {
  accountant: {
    title: 'Resibo Sachets & Bundles',
    summary: '11-Category Checklist · Double-Entry FS · BIR RA 11976',
    defaultPromo: 'AiAccountant50',
  },
  socmed: {
    title: 'Benta Sachets & Bundles',
    summary: '7-Day Posts · Ad Hooks · 30-Day Calendar',
    defaultPromo: 'AiSocMed50',
  },
  payroll: {
    title: 'Sweldo Pro Sachets & Bundles',
    summary: 'Multi-Rate Payroll · 2025 SSS/PH · BIR 2316 & 1601-C PDF',
    defaultPromo: 'AiPayroll50',
  },
  legal: {
    title: 'Singil & Kontrata Sachets',
    summary: 'Demand Letters · KP Form 7 · Small Claims 1-SCC · DOLE NTE',
    defaultPromo: 'AiLegal50',
  },
};

export function TopUpModal({
  open,
  onOpenChange,
  agent,
  reasonMessage,
  workspaceId,
  initialPromoCode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: ClientAgentCode;
  reasonMessage?: string | null;
  workspaceId?: string;
  initialPromoCode?: string | null;
}) {
  const meta = AGENT_MODAL_META[agent];
  const options = getAgentModalOptions(agent);
  const quickPicks = getAgentQuickPicks(agent);

  const [selectedPromo, setSelectedPromo] = useState<string>(meta.defaultPromo);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const validInitial =
      initialPromoCode && options.some((o) => o.promo_code === initialPromoCode)
        ? initialPromoCode
        : null;
    setSelectedPromo(validInitial ?? meta.defaultPromo);
  }, [agent, initialPromoCode, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentTier: PromoBundleOption =
    options.find((o) => o.promo_code === selectedPromo) ?? options[0];

  async function handleCheckout() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/payments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          promo_code: currentTier.promo_code,
          return_agent: agent,
          return_workspace_id: workspaceId,
        }),
      });
      const data = (await res.json()) as { checkout_url?: string; error?: { message?: string } };
      if (!res.ok || !data.checkout_url) {
        throw new Error(data.error?.message || 'Unable to start PayMongo checkout.');
      }
      window.location.href = data.checkout_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="topup-modal" className="gap-3 p-4 sm:p-5">
        <DialogHeader>
          <DialogTitle>{meta.title}</DialogTitle>
        </DialogHeader>

        {reasonMessage && (
          <Alert variant="warning">
            <AlertDescription className="text-xs">{reasonMessage}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-1.5" data-testid="topup-quick-picks">
          {quickPicks.map((opt) => {
            const active = currentTier.promo_code === opt.promo_code;
            return (
              <Button
                key={opt.promo_code}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="sm"
                data-testid={`quick-tier-${opt.promo_code}`}
                onClick={() => setSelectedPromo(opt.promo_code)}
                className="min-h-[40px] h-auto py-1.5 px-2.5 flex flex-col items-start gap-0.5 text-left"
              >
                <span className="w-full flex items-center justify-between gap-1 text-[11px] font-bold">
                  <span className="truncate">{opt.shortTitle}</span>
                  <span className="tabular-nums shrink-0">{opt.price_php}</span>
                </span>
                <span
                  className={`text-[10px] font-medium tabular-nums ${
                    active ? 'text-[#DCE5F2]' : 'text-[#52627A]'
                  }`}
                >
                  {opt.credits} cr · {opt.validity_label}
                </span>
              </Button>
            );
          })}
        </div>

        <div className="cattleya-sheet rounded-[6px] p-2.5 space-y-2 text-sm">
          <Select value={currentTier.promo_code} onValueChange={setSelectedPromo}>
            <SelectTrigger className="h-9 text-xs" data-testid="topup-tier-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((opt) => (
                <SelectItem key={opt.promo_code} value={opt.promo_code}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-display font-bold text-[#0F1D30] min-w-0 text-xs">
              {currentTier.promo_code}
            </span>
            <span className="shrink-0 rounded-none border-b-2 border-[#E5A00D] bg-[#FFF3B0] px-2 py-0.5 font-display text-[11px] font-bold tabular-nums text-[#111E32]">
              {currentTier.credits} credits · {currentTier.validity_label}
              {currentTier.savingsBadge ? ` · ${currentTier.savingsBadge}` : ''}
            </span>
          </div>
          <p className="text-[11px] text-[#52627A] leading-snug">
            {currentTier.rollover_note ? `${currentTier.rollover_note} · ` : ''}
            {meta.summary}
          </p>

          <div className="border-t border-dashed border-[#C5D2E3] pt-1.5 space-y-1 text-xs text-[#52627A]">
            <div className="flex flex-wrap justify-between gap-2">
              <span>Pay via</span>
              <span className="font-medium text-[#0F1D30]">QR Ph · GCash · Maya</span>
            </div>
            <div className="flex flex-wrap justify-between items-baseline gap-2">
              <span>Total</span>
              <span className="font-display text-base font-extrabold tabular-nums text-[#0F1D30]">
                {currentTier.price_php}
              </span>
            </div>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Button
          variant="stamp"
          onClick={handleCheckout}
          disabled={loading}
          className="w-full"
          data-testid="paymongo-checkout-btn"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
          Pay {currentTier.price_php}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
