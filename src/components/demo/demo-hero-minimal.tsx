'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Loader2 } from 'lucide-react';
import { PalodLogo, PalodMark } from '@/components/brand/palod-logo';
import { Button } from '@/components/ui/button';

export function DemoHeroMinimal() {
  const router = useRouter();
  const [navigating, setNavigating] = useState(false);

  function handleLaunchDemo() {
    if (navigating) return;
    setNavigating(true);
    setTimeout(() => {
      router.push('/demo/try');
    }, 240);
  }

  return (
    <div
      className="demo-animated-bg flex min-h-screen flex-col"
      data-testid="demo-hero-landing"
    >
      <header className="sticky top-0 z-40 border-b border-[#D5DFEC] bg-white/90 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="shrink-0">
            <PalodLogo />
          </Link>
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Sign In</Link>
          </Button>
        </div>
      </header>

      <main
        className={`flex flex-1 flex-col items-center justify-center px-4 text-center transition-all duration-300 ${
          navigating ? 'opacity-0 -translate-y-3 scale-[0.98]' : 'opacity-100 translate-y-0 scale-100'
        }`}
      >
        <div className="demo-stage-enter flex flex-col items-center gap-6">
          <PalodMark className="h-20 w-20 sm:h-24 sm:w-24" />
          <h1 className="font-display text-5xl sm:text-7xl font-extrabold tracking-[0.06em] text-[#0F1D30]">
            PALOD
          </h1>
          <Button
            type="button"
            variant="stamp"
            size="lg"
            disabled={navigating}
            onClick={handleLaunchDemo}
            className="px-8 py-6 text-base font-bold transition-transform duration-150 active:scale-95"
            data-testid="hero-start-demo-btn"
          >
            {navigating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Opening Demo...
              </>
            ) : (
              <>
                Try Demo <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </main>
    </div>
  );
}
