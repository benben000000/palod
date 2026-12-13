'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { SessionGuard } from '@/components/auth/session-guard';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PalodPageLoader } from '@/components/ui/page-loader';
import { SachetHeaderBar, type ClientAgentCode, type ClientWalletState } from '@/components/wallet/sachet-header-bar';
import { TopUpModal } from '@/components/wallet/top-up-modal';
import { FEATURED_BUNDLES } from '@/lib/billing/promo-bundles';
import { formatManilaDateTime } from '@/lib/time';

interface WalletFullResponse extends ClientWalletState {
  recent_ledger: Array<{
    id: number;
    agent_code: ClientAgentCode;
    entry_type: string;
    delta_credits: number;
    note: string | null;
    created_at: string;
  }>;
}

const LEDGER_ENTRY_LABELS: Record<string, string> = {
  CREDIT_GRANT: 'Pa-Load Credit Grant',
  PURCHASE: 'Pa-Load Sachet',
  RESERVE: 'Card Hold',
  COMMIT: 'Action Card Run',
  PARTIAL_REFUND: 'Partial Auto-Refund',
  REFUND: 'Full Refund',
  REFUND_PARTIAL: 'Partial Auto-Refund',
  REFUND_FAILED: 'Full Auto-Refund',
  REFUND_ORPHAN: 'Orphan Auto-Refund',
  EXPIRE: '24h Sachet Expired',
};

const FOLDER_LABELS: Record<ClientAgentCode, string> = {
  accountant: 'Resibo',
  socmed: 'Presyo & Benta',
  payroll: 'Sweldo Pro',
  legal: 'Singil & Kontrata',
};

function WalletInner() {
  const router = useRouter();
  const params = useSearchParams();
  const intentId = params.get('intent');
  const returnAgent = (params.get('agent') as ClientAgentCode | null) ?? 'accountant';
  const returnWs = params.get('ws');

  const [wallet, setWallet] = useState<WalletFullResponse | null>(null);
  const [reconcileState, setReconcileState] = useState<'idle' | 'polling' | 'paid'>('idle');
  const [grantedCredits, setGrantedCredits] = useState<number>(60);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpAgent, setTopUpAgent] = useState<ClientAgentCode>(returnAgent);
  const [topUpInitialPromo, setTopUpInitialPromo] = useState<string | null>(null);

  const fetchWallet = useCallback(async () => {
    const res = await fetch('/api/wallet');
    if (res.status === 401) {
      router.replace('/login');
      return;
    }
    if (res.ok) {
      setWallet((await res.json()) as WalletFullResponse);
    }
  }, [router]);

  useEffect(() => {
    void fetchWallet();
  }, [fetchWallet]);

  useEffect(() => {
    if (!intentId) return;
    let active = true;
    let attempts = 0;

    async function poll() {
      if (!active) return;
      setReconcileState('polling');
      const res = await fetch('/api/payments/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payment_intent_id: intentId }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          status: string;
          credits_granted?: number;
          wallet: WalletFullResponse;
        };
        setWallet(json.wallet);
        if (json.credits_granted && json.credits_granted > 0) {
          setGrantedCredits(json.credits_granted);
        }
        if (json.status === 'PAID') {
          setReconcileState('paid');
          return;
        }
      }
      attempts++;
      if (attempts < 6 && active) {
        setTimeout(() => void poll(), 5200);
      }
    }

    void poll();
    return () => {
      active = false;
    };
  }, [intentId]);

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <SessionGuard requireAuth />
      <SachetHeaderBar
        activeAgent={returnAgent}
        wallet={wallet}
        onWalletUpdate={(next) => setWallet((prev) => (prev ? { ...prev, ...next } : null))}
        onOpenTopUp={(agent, promo) => {
          setTopUpAgent(agent);
          setTopUpInitialPromo(promo ?? null);
          setTopUpOpen(true);
        }}
      />

      <main className="animate-fade-up mx-auto max-w-4xl px-3 py-5 sm:px-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={returnWs ? `/agents/${returnAgent}?ws=${returnWs}` : `/agents/${returnAgent}`}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Link>
          </Button>
          <Button
            variant="stamp"
            size="sm"
            onClick={() => {
              setTopUpAgent(returnAgent);
              setTopUpInitialPromo(null);
              setTopUpOpen(true);
            }}
          >
            Pa-Load / Bundles
          </Button>
        </div>

        {reconcileState === 'polling' && (
          <Alert>
            <AlertDescription className="flex items-center gap-2 font-medium">
              <Loader2 className="h-4 w-4 animate-spin text-[#1D3557]" /> Confirming payment...
            </AlertDescription>
          </Alert>
        )}

        {reconcileState === 'paid' && (
          <Alert variant="success">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold" data-testid="reconcile-credits-added">
                {grantedCredits} credits added
              </span>
              <Button asChild size="sm" data-testid="resume-workspace-btn">
                <Link href={returnWs ? `/agents/${returnAgent}?ws=${returnWs}` : `/agents/${returnAgent}`}>
                  Continue
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {wallet && (
          <div
            className="grid grid-cols-2 sm:grid-cols-4 gap-2"
            data-testid="wallet-4desk-balances"
          >
            {(['accountant', 'socmed', 'payroll', 'legal'] as ClientAgentCode[]).map((code) => (
              <div
                key={code}
                className="cattleya-sheet rounded-[5px] px-3 py-2.5 flex items-baseline justify-between gap-2"
              >
                <span className="text-xs font-semibold text-[#52627A] truncate">
                  {FOLDER_LABELS[code]}
                </span>
                <span
                  className="font-display text-sm font-extrabold tabular-nums text-[#1D3557]"
                  data-testid={`wallet-balance-${code}`}
                >
                  {wallet.balances?.[code] ?? 0} cr
                </span>
              </div>
            ))}
          </div>
        )}

        <Card className="cattleya-sheet" data-testid="wallet-bundle-shelf">
          <CardHeader className="border-b border-[#D5DFEC] pb-3">
            <CardTitle className="text-base">Multi-Client, Store & All-Desk Bundles</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3">
            {FEATURED_BUNDLES.map((bundle) => (
              <div
                key={bundle.promo_code}
                className="flex items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0F1D30] truncate">{bundle.shortTitle}</p>
                  <p className="text-[11px] text-[#52627A] tabular-nums">
                    {bundle.credits} cr · {bundle.validity_label} · {bundle.savingsBadge}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="stamp"
                  className="shrink-0"
                  onClick={() => {
                    setTopUpAgent(
                      bundle.agent_code === 'all_desks' ? 'accountant' : bundle.agent_code,
                    );
                    setTopUpInitialPromo(bundle.promo_code);
                    setTopUpOpen(true);
                  }}
                  data-testid={`wallet-buy-${bundle.promo_code}`}
                >
                  {bundle.price_php}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="cattleya-sheet">
          <CardHeader className="border-b border-[#D5DFEC]">
            <CardTitle>Credit Ledger</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-[#E3EAF3] pt-0">
            {(wallet?.recent_ledger ?? []).length === 0 ? (
              <p className="py-4 text-sm text-[#52627A]">No transactions yet.</p>
            ) : (
              wallet?.recent_ledger.map((row) => (
                <div key={row.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#0F1D30]">
                      {LEDGER_ENTRY_LABELS[row.entry_type] ?? row.entry_type} ·{' '}
                      {FOLDER_LABELS[row.agent_code] ?? row.agent_code}
                    </p>
                    <p className="tabular-nums text-[#52627A]">{formatManilaDateTime(row.created_at)}</p>
                  </div>
                  <Badge variant={row.delta_credits >= 0 ? 'default' : 'secondary'}>
                    <span className="tabular-nums">
                      {row.delta_credits > 0 ? `+${row.delta_credits}` : row.delta_credits} cr
                    </span>
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </main>

      <TopUpModal
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        agent={topUpAgent}
        initialPromoCode={topUpInitialPromo}
      />
    </div>
  );
}

export default function WalletPage() {
  return (
    <Suspense fallback={<PalodPageLoader label="Loading credit ledger..." />}>
      <WalletInner />
    </Suspense>
  );
}
