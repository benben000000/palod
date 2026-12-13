'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { SessionGuard } from '@/components/auth/session-guard';
import { PalodLogo, PalodMark } from '@/components/brand/palod-logo';
import { Button } from '@/components/ui/button';
import { PalodPageLoader } from '@/components/ui/page-loader';
import { SachetHeaderBar, type ClientAgentCode, type ClientWalletState } from '@/components/wallet/sachet-header-bar';
import { TopUpModal } from '@/components/wallet/top-up-modal';
import { FEATURED_BUNDLES } from '@/lib/billing/promo-bundles';

interface FolderSpec {
  code: ClientAgentCode;
  folderName: string;
  headline: string;
  rows: Array<{ action: string; rate: string }>;
}

const FOLDERS: FolderSpec[] = [
  {
    code: 'accountant',
    folderName: 'Resibo',
    headline: 'PH MSME Bookkeeping & BIR Shield',
    rows: [
      { action: '11-Category Bookkeeping + Double-Entry FS', rate: '1 cr / img or pg' },
      { action: 'BIR 2307 SAWT (.DAT), CMS Open-Case & LGU Audit', rate: '2 cr+ / run' },
      { action: 'Auto-Filled 1701Q/2550Q/2551Q & BPLS PDFs', rate: '0 cr edits & exports' },
    ],
  },
  {
    code: 'socmed',
    folderName: 'Benta',
    headline: 'Presyo & Profit-Locked Benta',
    rows: [
      { action: 'AP-to-EP Yield BOM & Shopee/TikTok/Grab Pricer', rate: '2 cr+ / batch' },
      { action: 'Auto-Filled BIR Annex "A" Sworn Declaration PDF', rate: '0 cr export' },
      { action: '7-Day Product Posts, Ad Hooks & 30-Day Calendar', rate: '2–5 cr / run' },
    ],
  },
  {
    code: 'payroll',
    folderName: 'Sweldo',
    headline: 'DOLE Payroll Pro & Statutory Forms',
    rows: [
      { action: 'DTR Scan & Multi-Rate Payroll (Daily/Monthly/Piece)', rate: '2–5 cr+ / run' },
      { action: '2025 SSS (MPF+EC), PhilHealth 5%, Pag-IBIG & RR 4-2025', rate: '0 cr tax & 13th-mo' },
      { action: 'Auto-Filled BIR 2316, 1601-C, COE & 2-Up Payslips PDF', rate: '0 cr export' },
    ],
  },
  {
    code: 'legal',
    folderName: 'Singil',
    headline: 'Singil, DOLE NTE & Kontrata Shield',
    rows: [
      { action: 'Nacar 6% Interest, BP 22 (5-Day) & Small Claims 1-SCC', rate: '2 cr+ / claim' },
      { action: 'DOLE D.O. 147-15 Twin-Notice NTE-1 & Art. 296 KPIs', rate: '2 cr+ / case' },
      { action: 'Auto-Filled KP Form 7, 1-SCC & Blank-Jurat Settlement PDF', rate: '0 cr export' },
    ],
  },
];

export default function DashboardHomePage() {
  const router = useRouter();
  const [viewState, setViewState] = useState<'loading' | 'guest' | 'authenticated'>('loading');
  const [businessName, setBusinessName] = useState<string>('');
  const [wallet, setWallet] = useState<ClientWalletState | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<ClientAgentCode>('accountant');
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpAgent, setTopUpAgent] = useState<ClientAgentCode>('accountant');
  const [topUpInitialPromo, setTopUpInitialPromo] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);

  const load = useCallback(async () => {
    const profRes = await fetch('/api/profile');
    if (profRes.status === 401) {
      setViewState('guest');
      return;
    }
    const profJson = (await profRes.json()) as { profile?: { business_name: string } | null };
    if (!profJson.profile) {
      router.replace('/onboarding');
      return;
    }
    setBusinessName(profJson.profile.business_name);
    setViewState('authenticated');

    const wRes = await fetch('/api/wallet');
    if (wRes.ok) {
      setWallet((await wRes.json()) as ClientWalletState);
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUnauthenticated = useCallback(() => {
    setWallet(null);
    setBusinessName('');
    setViewState('guest');
  }, []);

  async function handleLandingDemo() {
    const isLocalSandbox =
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes('your-project-ref.supabase.co') ||
      !(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);

    if (!isLocalSandbox) {
      router.push('/demo/try');
      return;
    }

    setDemoLoading(true);
    try {
      const res = await fetch('/api/auth/sandbox-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'demo', email: 'demo-msme@tingi.test' }),
      });
      const data = (await res.json()) as { has_profile?: boolean };
      if (res.ok) {
        if (data.has_profile) {
          await load();
        } else {
          router.push('/onboarding');
        }
      }
    } finally {
      setDemoLoading(false);
    }
  }

  const activeFolder = FOLDERS.find((f) => f.code === selectedFolder) ?? FOLDERS[0];
  const activeBalance = wallet?.balances?.[activeFolder.code] ?? 0;

  if (viewState === 'loading') {
    return <PalodPageLoader label="Opening Palod desk..." />;
  }

  if (viewState === 'guest') {
    return (
      <div className="demo-animated-bg flex min-h-screen flex-col" data-testid="landing-page">
        <header className="sticky top-0 z-40 border-b border-[#D5DFEC] bg-white/90 backdrop-blur-sm">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-3 py-2.5 sm:px-6">
            <PalodLogo />
            <div className="flex items-center gap-2">
              <Button asChild variant="outline" size="sm" data-testid="landing-signin-btn">
                <Link href="/login">Sign In</Link>
              </Button>
              <Button asChild variant="stamp" size="sm" data-testid="landing-signup-btn">
                <Link href="/login?mode=signup">Create Account</Link>
              </Button>
            </div>
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
          <div className="demo-stage-enter flex max-w-xl flex-col items-center gap-5">
            <PalodMark className="h-20 w-20 sm:h-24 sm:w-24" />
            <h1 className="font-display text-5xl sm:text-7xl font-extrabold tracking-[0.06em] text-[#0F1D30]">
              PALOD
            </h1>
            <p className="text-sm sm:text-base text-[#52627A] leading-relaxed">
              Your 4-Desk PH Negosyo OS for BIR, DOLE Payroll, Legal Shield &amp; Seller Costing. Pa-load lang pag may gawa.
            </p>
            <Button
              asChild
              variant="stamp"
              size="lg"
              className="px-8 py-6 text-base font-bold transition-transform duration-150 active:scale-95"
              data-testid="landing-teaser-demo-btn"
            >
              <Link href="/demo/try">
                Try Demo <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <SessionGuard requireAuth={false} onUnauthenticated={handleUnauthenticated} />
      <SachetHeaderBar
        activeAgent={selectedFolder}
        wallet={wallet}
        onWalletUpdate={setWallet}
        onSignedOut={handleUnauthenticated}
        onOpenTopUp={(agent, promo) => {
          setTopUpAgent(agent);
          setTopUpInitialPromo(promo ?? null);
          setTopUpOpen(true);
        }}
      />

      <main className="animate-fade-up mx-auto max-w-6xl px-3 py-6 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5DFEC] pb-4">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F1D30]">
            Kumusta, {businessName || 'Ka-Negosyo'}
          </h1>
          <Button asChild variant="outline" size="sm" data-testid="edit-profile-btn">
            <Link href="/onboarding">Business Profile</Link>
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT 7 COLS: Tindahan Folder Tabs + Cattleya Columnar Workbook */}
          <section className="lg:col-span-7">
            <div className="flex items-end gap-1 pl-1 overflow-x-auto">
              {FOLDERS.map((folder) => {
                const isSelected = folder.code === selectedFolder;
                return (
                  <Button
                    key={folder.code}
                    variant="ghost"
                    onClick={() => setSelectedFolder(folder.code)}
                    className={`rounded-b-none rounded-t-[6px] border px-2.5 sm:px-4 py-2 text-left min-h-[42px] text-xs sm:text-sm shrink-0 ${isSelected
                        ? 'border-[#D5DFEC] border-b-white bg-white text-[#1D3557] -mb-[1px] z-10 hover:bg-white'
                        : 'border-transparent bg-[#EBF0F7]/70 text-[#52627A] hover:bg-[#EBF0F7]'
                      }`}
                  >
                    <span className="font-bold">{folder.folderName}</span>
                  </Button>
                );
              })}
            </div>

            <div className="cattleya-sheet rounded-b-[6px] rounded-tr-[6px] p-5 sm:p-6 space-y-5">
              <div className="flex items-baseline justify-between gap-3 border-b border-[#E3EAF3] pb-4">
                <h2 className="font-display text-xl font-bold text-[#0F1D30]">{activeFolder.headline}</h2>
                <p className="font-display tabular-nums text-lg font-extrabold text-[#1D3557] shrink-0">
                  {activeBalance} cr
                </p>
              </div>

              <div className="divide-y divide-[#E3EAF3]">
                {activeFolder.rows.map((r) => (
                  <div key={r.action} className="flex items-baseline justify-between gap-4 py-3">
                    <p className="text-sm font-medium text-[#0F1D30]">{r.action}</p>
                    <span className="tabular-nums text-xs font-semibold text-[#1D3557] shrink-0">
                      {r.rate}
                    </span>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-[#C5D2E3] pt-4">
                <Button asChild className="w-full sm:w-auto" data-testid={`open-agent-${activeFolder.code}`}>
                  <Link href={`/agents/${activeFolder.code}`}>
                    Open {activeFolder.folderName} <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            </div>
          </section>

          {/* RIGHT 5 COLS: Tear-Off Prepaid Passbook Stubs */}
          <aside className="lg:col-span-5 ticket-stub rounded-[6px] p-5 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-dashed border-[#C5D2E3] pb-3">
              <h2 className="font-display text-lg font-bold text-[#0F1D30]">Pa-Load</h2>
              <span className="tabular-nums text-xs font-medium text-[#52627A]">₱50 · 60 cr · 24h</span>
            </div>

            <div className="divide-y divide-[#E3EAF3]">
              {FOLDERS.map((f) => {
                const bal = wallet?.balances?.[f.code] ?? 0;
                return (
                  <div key={f.code} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0F1D30]">{f.folderName}</p>
                      <p className="tabular-nums text-xs font-medium text-[#52627A]">{bal} cr</p>
                    </div>
                    <Button
                      variant="stamp"
                      size="sm"
                      onClick={() => {
                        setTopUpAgent(f.code);
                        setTopUpInitialPromo(null);
                        setTopUpOpen(true);
                      }}
                      data-testid={`buy-${f.code}`}
                    >
                      Pa-Load ₱50
                    </Button>
                  </div>
                );
              })}
            </div>

            <div
              className="border-t border-dashed border-[#C5D2E3] pt-3 space-y-2"
              data-testid="home-bundle-shelf"
            >
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-bold text-[#1D3557]">Multi-Client & All-Desk Bundles</p>
                <span className="text-[11px] text-[#52627A]">1-tap rollover</span>
              </div>
              <div className="space-y-2">
                {FEATURED_BUNDLES.slice(0, 3).map((bundle) => (
                  <div
                    key={bundle.promo_code}
                    className="flex items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0F1D30] truncate">{bundle.shortTitle}</p>
                      <p className="text-[11px] text-[#52627A] tabular-nums truncate">
                        {bundle.savingsBadge} · {bundle.credits} cr · {bundle.validity_label}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      onClick={() => {
                        setTopUpAgent(
                          bundle.agent_code === 'all_desks' ? 'accountant' : bundle.agent_code,
                        );
                        setTopUpInitialPromo(bundle.promo_code);
                        setTopUpOpen(true);
                      }}
                      data-testid={`buy-bundle-${bundle.promo_code}`}
                    >
                      {bundle.price_php}
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-dashed border-[#C5D2E3] pt-3 flex justify-end">
              <Button asChild variant="link" className="text-xs font-semibold">
                <Link href="/wallet">Credit Ledger</Link>
              </Button>
            </div>
          </aside>
        </div>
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
