import React from 'react';
import Link from 'next/link';
import { ArrowLeft, FileQuestion } from 'lucide-react';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function NotFound() {
  return (
    <div
      className="min-h-screen bg-[#F4F6F9] flex items-center justify-center px-4 py-10"
      data-testid="not-found-page"
    >
      <Card className="cattleya-sheet animate-fade-up w-full max-w-md">
        <CardHeader className="border-b border-[#D5DFEC] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <PalodLogo />
            <span className="font-serial text-xs font-semibold text-[#A61E2A]">
              HTTP 404 · NOT FOUND
            </span>
          </div>
          <CardTitle className="flex items-center gap-2 text-xl text-[#0F1D30]">
            <FileQuestion className="h-5 w-5 shrink-0 text-[#1D3557]" aria-hidden="true" />
            <span>Walang pahina dito — Page not found.</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          <p className="text-sm text-[#52627A] leading-relaxed">
            The ledger or page you requested does not exist or may have moved. Your workspaces and
            prepaid sachet credits remain safe.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button asChild className="w-full sm:w-auto" data-testid="not-found-home-btn">
              <Link href="/">
                <ArrowLeft className="h-4 w-4" /> Back to Home Desk
              </Link>
            </Button>
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/agents/accountant">Open Resibo</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
