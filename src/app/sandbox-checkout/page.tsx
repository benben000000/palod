'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, QrCode } from 'lucide-react';
import { SessionGuard } from '@/components/auth/session-guard';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PalodPageLoader } from '@/components/ui/page-loader';
import { PROMO_UI_MAP, type PromoCode } from '@/lib/billing/promo-bundles';

type Channel = 'QR Ph' | 'GCash' | 'Maya';

function SandboxCheckoutInner() {
  const router = useRouter();
  const params = useSearchParams();
  const intent = params.get('intent') ?? '';
  const promo = params.get('promo') ?? 'AiAccountant50';
  const promoMeta = promo in PROMO_UI_MAP ? PROMO_UI_MAP[promo as PromoCode] : undefined;
  const agent = params.get('agent') ?? 'accountant';
  const ws = params.get('ws') ?? '';
  const amountCentavos = Number(params.get('amount') ?? '5000');
  const creditsGranted = Number(params.get('credits') ?? '60');
  const validityHours = Number(params.get('hours') ?? '24');
  const pesoLabel = `₱${((Number.isFinite(amountCentavos) ? amountCentavos : 5000) / 100).toFixed(2)}`;
  const validityLabel =
    Number.isFinite(validityHours) && validityHours >= 24 && validityHours % 24 === 0 && validityHours > 24
      ? `${validityHours / 24}d`
      : `${Number.isFinite(validityHours) ? validityHours : 24}h`;

  const [channel, setChannel] = useState<Channel>('QR Ph');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirmPayment() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/payments/sandbox-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payment_intent_id: intent }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(data.error?.message || 'Sandbox payment failed');
      const nextParams = new URLSearchParams({ intent, agent, ...(ws ? { ws } : {}) }).toString();
      router.push(`/wallet?${nextParams}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment error');
      setLoading(false);
    }
  }

  return (
    <main className="animate-fade-up mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-8">
      <SessionGuard requireAuth />
      <Card className="ticket-stub">
        <CardHeader className="border-b border-dashed border-[#C5D2E3] space-y-2">
          <div className="flex items-center justify-between">
            <PalodLogo />
            <span className="text-xs font-medium text-[#52627A]">Demo Pay</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <CardTitle>{promoMeta?.shortTitle ?? promo} · {pesoLabel}</CardTitle>
            <span className="tabular-nums text-xs font-semibold text-[#1D3557]">
              {Number.isFinite(creditsGranted) ? creditsGranted : 60} cr · {validityLabel}
            </span>
          </div>
          {promoMeta?.checkoutSubtitle && (
            <p className="text-xs font-medium text-[#52627A]">{promoMeta.checkoutSubtitle}</p>
          )}
        </CardHeader>
        <CardContent className="space-y-4 pt-5 text-center">
          <div className="grid grid-cols-3 gap-1.5">
            {(['QR Ph', 'GCash', 'Maya'] as Channel[]).map((ch) => (
              <Button
                key={ch}
                type="button"
                variant={channel === ch ? 'default' : 'outline'}
                size="sm"
                onClick={() => setChannel(ch)}
              >
                {ch}
              </Button>
            ))}
          </div>

          <div className="mx-auto flex h-32 w-32 items-center justify-center rounded-[6px] border border-[#D5DFEC] bg-[#F4F6F9]">
            <QrCode className="h-20 w-20 text-[#1D3557]" />
          </div>
          <p className="tabular-nums text-xs font-medium text-[#52627A]">
            {channel} · {pesoLabel}
          </p>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Button
              variant="stamp"
              className="w-full"
              onClick={handleConfirmPayment}
              disabled={loading || !intent}
              data-testid="sandbox-confirm-pay-btn"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Pay {pesoLabel} via {channel}
            </Button>
            <Button asChild variant="ghost" size="sm" className="w-full">
              <Link href={ws ? `/agents/${agent}?ws=${ws}` : `/agents/${agent}`}>Cancel</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

export default function SandboxCheckoutPage() {
  return (
    <Suspense fallback={<PalodPageLoader label="Opening QR Ph checkout..." />}>
      <SandboxCheckoutInner />
    </Suspense>
  );
}
