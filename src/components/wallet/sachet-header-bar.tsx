'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2, LogOut, Plus, Wallet } from 'lucide-react';
import { broadcastSignOutClient } from '@/components/auth/session-guard';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatCountdownHMS, formatManilaDateTime } from '@/lib/time';

export type ClientAgentCode = 'accountant' | 'socmed' | 'payroll' | 'legal';

export interface ClientWalletBucket {
  id: string;
  agent_code: ClientAgentCode;
  promo_code: string;
  credits_remaining: number;
  credits_total: number;
  expires_at: string;
  seconds_remaining: number;
}

export interface ClientWalletState {
  balances: Record<ClientAgentCode, number>;
  active_buckets: ClientWalletBucket[];
  expired_agents: ClientAgentCode[];
  sandbox_mode?: boolean;
}

const FOLDER_TABS: Array<{ code: ClientAgentCode; label: string }> = [
  { code: 'accountant', label: 'Resibo' },
  { code: 'socmed', label: 'Benta' },
  { code: 'payroll', label: 'Sweldo' },
  { code: 'legal', label: 'Singil' },
];

export function SachetHeaderBar({
  activeAgent,
  wallet,
  onOpenTopUp,
  onWalletUpdate,
  onSignedOut,
}: {
  activeAgent: ClientAgentCode;
  wallet: ClientWalletState | null;
  onOpenTopUp: (agent: ClientAgentCode, initialPromoCode?: string) => void;
  onWalletUpdate?: (next: ClientWalletState) => void;
  onSignedOut?: () => void;
}) {
  const [tickOffset, setTickOffset] = useState(0);
  const [timerBusy, setTimerBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setTickOffset(0);
    const id = setInterval(() => setTickOffset((prev) => prev + 1), 1000);
    return () => clearInterval(id);
  }, [wallet]);

  const agentBuckets = useMemo(
    () => (wallet?.active_buckets ?? []).filter((b) => b.agent_code === activeAgent),
    [wallet, activeAgent],
  );

  const balance = wallet?.balances?.[activeAgent] ?? 0;
  const soonestSeconds = agentBuckets.length > 0 ? Math.max(0, agentBuckets[0].seconds_remaining - tickOffset) : 0;
  const isExpired = Boolean(wallet?.expired_agents?.includes(activeAgent)) && balance === 0;
  const isLowTimer = soonestSeconds > 0 && soonestSeconds < 7200;

  const statusText = soonestSeconds > 0 ? formatCountdownHMS(soonestSeconds) : isExpired ? 'Expired' : 'No Load';

  async function runDemoTimer(action: 'set_low_time' | 'add_1h' | 'expire_now') {
    setTimerBusy(true);
    try {
      const res = await fetch('/api/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, agent_code: activeAgent }),
      });
      if (res.ok) {
        const nextWallet = (await res.json()) as ClientWalletState;
        onWalletUpdate?.(nextWallet);
      }
    } finally {
      setTimerBusy(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } finally {
      broadcastSignOutClient();
      onSignedOut?.();
      window.location.replace('/');
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[#D5DFEC] bg-white">
      {(signingOut || timerBusy) && <div className="top-loading-bar" aria-hidden="true" />}
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:px-6">
        <div className="flex items-end gap-5 min-w-0">
          <Link href="/" className="shrink-0 py-1">
            <PalodLogo />
          </Link>

          <nav className="hidden sm:flex items-end gap-1 -mb-[9px]">
            {FOLDER_TABS.map((tab) => {
              const isActive = activeAgent === tab.code;
              return (
                <Link
                  key={tab.code}
                  href={`/agents/${tab.code}`}
                  className={`inline-flex items-baseline rounded-t-[6px] border px-3.5 py-2 text-sm font-semibold transition-colors ${
                    isActive
                      ? 'border-[#D5DFEC] border-b-[#F4F6F9] bg-[#F4F6F9] text-[#1D3557]'
                      : 'border-transparent text-[#52627A] hover:bg-[#EBF0F7]/60 hover:text-[#0F1D30]'
                  }`}
                >
                  <span>{tab.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2 px-2.5" data-testid="sachet-pill">
                <span className="font-display font-bold tabular-nums text-[#1D3557]" data-testid="wallet-balance">
                  {balance} cr
                </span>
                <span className="h-3.5 w-[1px] bg-[#D5DFEC]" aria-hidden="true" />
                <span
                  className={`tabular-nums text-xs font-medium ${
                    isExpired ? 'text-[#A61E2A] font-semibold' : isLowTimer ? 'text-[#6B4400] bg-[#FFF3B0] px-1' : 'text-[#52627A]'
                  }`}
                >
                  {statusText}
                </span>
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Active Load</DialogTitle>
              </DialogHeader>
              <div className="space-y-2.5">
                {agentBuckets.length === 0 ? (
                  <p className="rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] p-3 text-sm text-[#52627A]">
                    No active load.
                  </p>
                ) : (
                  agentBuckets.map((b) => (
                    <div
                      key={b.id}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#0F1D30] break-words">{b.promo_code}</p>
                        <p className="tabular-nums text-xs text-[#52627A]">
                          Expires {formatManilaDateTime(b.expires_at)}
                        </p>
                      </div>
                      <span className="shrink-0 font-display tabular-nums text-sm font-bold text-[#1D3557]">
                        {b.credits_remaining}/{b.credits_total} cr
                      </span>
                    </div>
                  ))
                )}

                {wallet?.sandbox_mode && agentBuckets.length > 0 && (
                  <div className="space-y-1.5 border-t border-dashed border-[#C5D2E3] pt-2.5">
                    <p className="text-[11px] font-semibold text-[#52627A]">Demo Timer</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={timerBusy}
                        onClick={() => void runDemoTimer('set_low_time')}
                        data-testid="demo-timer-low-btn"
                      >
                        45m left
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={timerBusy}
                        onClick={() => void runDemoTimer('add_1h')}
                        data-testid="demo-timer-add1h-btn"
                      >
                        +1h
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={timerBusy}
                        onClick={() => void runDemoTimer('expire_now')}
                        data-testid="demo-timer-expire-btn"
                      >
                        Expire
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 border-t border-dashed border-[#C5D2E3] pt-2.5">
                  <p className="text-[11px] font-semibold text-[#52627A]">1-Tap Bundles</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <DialogClose asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenTopUp('accountant', 'Bookkeeper3Client399_30d')}
                        data-testid="header-bundle-3client-btn"
                      >
                        3-Client · ₱399
                      </Button>
                    </DialogClose>
                    <DialogClose asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenTopUp(activeAgent, 'NegosyoAllDesks199_7d')}
                        data-testid="header-bundle-alldesks-btn"
                      >
                        All-3-Desks · ₱199
                      </Button>
                    </DialogClose>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2 border-t border-dashed border-[#C5D2E3] pt-3">
                  <Button asChild variant="outline" size="sm" className="w-full sm:w-auto">
                    <Link href="/wallet">
                      <Wallet className="h-4 w-4" /> Ledger
                    </Link>
                  </Button>
                  <DialogClose asChild>
                    <Button variant="stamp" size="sm" className="w-full sm:w-auto" onClick={() => onOpenTopUp(activeAgent)}>
                      <Plus className="h-4 w-4" /> Pa-Load / Bundles
                    </Button>
                  </DialogClose>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Button variant="stamp" size="sm" onClick={() => onOpenTopUp(activeAgent)} data-testid="top-up-btn">
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Pa-Load · </span>₱50+
          </Button>

          <Button
            variant="ghost"
            size="icon"
            aria-label="Sign Out"
            title="Sign Out"
            disabled={signingOut}
            aria-busy={signingOut}
            onClick={() => void handleSignOut()}
            data-testid="sign-out-btn"
          >
            {signingOut ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#1D3557]" />
            ) : (
              <LogOut className="h-4 w-4 text-[#52627A]" />
            )}
          </Button>
        </div>
      </div>

      {/* Mobile folder-divider strip */}
      <div className="grid grid-cols-4 border-t border-[#E3EAF3] bg-[#EBF0F7] px-2 pt-1 sm:hidden">
        {FOLDER_TABS.map((tab) => {
          const isActive = activeAgent === tab.code;
          return (
            <Link
              key={tab.code}
              href={`/agents/${tab.code}`}
              className={`flex min-h-[38px] items-center justify-center rounded-t-[6px] border text-xs font-semibold ${
                isActive
                  ? 'border-[#D5DFEC] border-b-[#F4F6F9] bg-[#F4F6F9] text-[#1D3557] -mb-[1px]'
                  : 'border-transparent text-[#52627A]'
              }`}
            >
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </header>
  );
}
