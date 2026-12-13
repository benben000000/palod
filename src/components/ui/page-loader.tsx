'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { PalodLogo } from '@/components/brand/palod-logo';

export function PalodPageLoader({
  label = 'Loading your desk...',
}: {
  label?: string;
}) {
  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col" data-testid="palod-page-loader">
      <div className="top-loading-bar" aria-hidden="true" />
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="cattleya-sheet animate-fade-up w-full max-w-md rounded-[6px] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E3EAF3] pb-3">
            <PalodLogo />
            <Loader2 className="h-4 w-4 animate-spin text-[#1D3557]" aria-hidden="true" />
          </div>
          <p className="text-xs font-semibold text-[#1D3557]">{label}</p>
          <div className="space-y-2.5" aria-hidden="true">
            <div className="ledger-skeleton h-3.5 w-3/4" />
            <div className="ledger-skeleton h-3 w-full" />
            <div className="ledger-skeleton h-3 w-5/6" />
          </div>
        </div>
      </main>
    </div>
  );
}
