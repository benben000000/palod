'use client';

import React from 'react';
import { RotateCcw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F4F6F9] text-[#0F1D30] font-sans antialiased">
        <div
          className="min-h-screen flex items-center justify-center px-4 py-10"
          data-testid="global-error-boundary"
        >
          <Card className="cattleya-sheet w-full max-w-md">
            <CardHeader className="border-b border-[#D5DFEC]">
              <CardTitle className="flex items-center gap-2 text-lg text-[#0F1D30]">
                <ShieldAlert className="h-5 w-5 shrink-0 text-[#A61E2A]" aria-hidden="true" />
                <span>Palod temporarily unavailable</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-5 space-y-4">
              <p className="text-sm text-[#52627A]">
                Your workspaces and prepaid credits are safe. Reload to restore your session.
              </p>
              {error.digest && (
                <p className="font-serial text-xs text-[#52627A]">Reference: {error.digest}</p>
              )}
              <Button onClick={() => reset()} className="w-full">
                <RotateCcw className="h-4 w-4" /> Reload Application
              </Button>
            </CardContent>
          </Card>
        </div>
      </body>
    </html>
  );
}
