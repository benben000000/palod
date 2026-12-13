'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, RotateCcw, ShieldAlert } from 'lucide-react';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Palod Route Error]', error.digest ?? error.message);
  }, [error]);

  return (
    <div
      className="min-h-screen bg-[#F4F6F9] flex items-center justify-center px-4 py-10"
      data-testid="app-error-boundary"
    >
      <Card className="cattleya-sheet animate-fade-up w-full max-w-md">
        <CardHeader className="border-b border-[#D5DFEC] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <PalodLogo />
            <span className="font-serial text-xs font-semibold text-[#A61E2A]">
              SERVICE RECOVERY
            </span>
          </div>
          <CardTitle className="flex items-center gap-2 text-xl text-[#0F1D30]">
            <ShieldAlert className="h-5 w-5 shrink-0 text-[#A61E2A]" aria-hidden="true" />
            <span>Something paused unexpectedly.</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          <p className="text-sm text-[#52627A] leading-relaxed">
            No sachet credits were deducted for interrupted actions. Retry loading this desk or
            return safely to your home folder.
          </p>
          {error.digest && (
            <p className="rounded-[4px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2 font-serial text-xs text-[#52627A]">
              Reference ID: {error.digest}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button onClick={() => reset()} className="w-full sm:w-auto" data-testid="error-retry-btn">
              <RotateCcw className="h-4 w-4" /> Try Again
            </Button>
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/">
                <ArrowLeft className="h-4 w-4" /> Back to Home Desk
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
