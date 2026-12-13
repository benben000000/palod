'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { SessionGuard } from '@/components/auth/session-guard';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatPhp } from '@/lib/engines/centavos';
import { formatManilaShortDate } from '@/lib/time';

interface ProfileBookkeepingSummary {
  ytd_gross_sales_centavos: number;
  ytd_expenses_centavos: number;
  ytd_net_income_centavos: number;
  cash_on_hand_centavos: number;
  bank_balance_centavos: number;
  ewallet_balance_centavos: number;
  ar_balance_centavos: number;
  ap_balance_centavos: number;
  last_closed_period: string | null;
  vat_threshold_alert: boolean;
}

export default function OnboardingPage() {
  const router = useRouter();
  const [businessName, setBusinessName] = useState('');
  const [tin, setTin] = useState('');
  const [industry, setIndustry] = useState('online_seller');
  const [taxRegime, setTaxRegime] = useState<'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE'>('NON_VAT_8');
  const [payFrequency, setPayFrequency] = useState<'SEMI_MONTHLY' | 'WEEKLY' | 'MONTHLY'>('SEMI_MONTHLY');
  const [splitMode, setSplitMode] = useState<'HALF_ON_15TH_30TH' | 'FULL_ON_30TH'>('HALF_ON_15TH_30TH');
  const [brandVoice, setBrandVoice] = useState<'TAGLISH_FRIENDLY' | 'ENGLISH_PROFESSIONAL' | 'TAGALOG_WARM'>('TAGLISH_FRIENDLY');
  const [targetAudience, setTargetAudience] = useState('Filipino value-conscious shoppers');
  const [primaryPlatform, setPrimaryPlatform] = useState<'FACEBOOK' | 'TIKTOK' | 'INSTAGRAM'>('FACEBOOK');
  const [hasExistingProfile, setHasExistingProfile] = useState(false);
  const [bookkeepingSummary, setBookkeepingSummary] = useState<ProfileBookkeepingSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      const res = await fetch('/api/profile');
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      if (!res.ok || !active) return;
      const json = (await res.json()) as {
        profile?: {
          business_name: string;
          tin: string | null;
          industry: string;
          tax_regime: 'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE';
          pay_frequency: 'SEMI_MONTHLY' | 'WEEKLY' | 'MONTHLY';
          statutory_split_mode: 'HALF_ON_15TH_30TH' | 'FULL_ON_30TH';
          brand_voice: 'TAGLISH_FRIENDLY' | 'ENGLISH_PROFESSIONAL' | 'TAGALOG_WARM';
          target_audience: string;
          primary_platform: 'FACEBOOK' | 'TIKTOK' | 'INSTAGRAM';
          ytd_gross_sales_centavos?: number;
          ytd_expenses_centavos?: number;
          ytd_net_income_centavos?: number;
          cash_on_hand_centavos?: number;
          bank_balance_centavos?: number;
          ewallet_balance_centavos?: number;
          ar_balance_centavos?: number;
          ap_balance_centavos?: number;
          last_closed_period?: string | null;
          vat_threshold_alert?: boolean;
        } | null;
      };
      if (json.profile && active) {
        setHasExistingProfile(true);
        setBusinessName(json.profile.business_name);
        setTin(json.profile.tin ?? '');
        setIndustry(json.profile.industry);
        setTaxRegime(json.profile.tax_regime);
        setPayFrequency(json.profile.pay_frequency);
        setSplitMode(json.profile.statutory_split_mode);
        setBrandVoice(json.profile.brand_voice);
        setTargetAudience(json.profile.target_audience);
        setPrimaryPlatform(json.profile.primary_platform);
        setBookkeepingSummary({
          ytd_gross_sales_centavos: Number(json.profile.ytd_gross_sales_centavos ?? 0),
          ytd_expenses_centavos: Number(json.profile.ytd_expenses_centavos ?? 0),
          ytd_net_income_centavos: Number(json.profile.ytd_net_income_centavos ?? 0),
          cash_on_hand_centavos: Number(json.profile.cash_on_hand_centavos ?? 0),
          bank_balance_centavos: Number(json.profile.bank_balance_centavos ?? 0),
          ewallet_balance_centavos: Number(json.profile.ewallet_balance_centavos ?? 0),
          ar_balance_centavos: Number(json.profile.ar_balance_centavos ?? 0),
          ap_balance_centavos: Number(json.profile.ap_balance_centavos ?? 0),
          last_closed_period: json.profile.last_closed_period ?? null,
          vat_threshold_alert: Boolean(json.profile.vat_threshold_alert),
        });
      }
    }
    void loadProfile();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_name: businessName,
          tin: tin.trim() || null,
          industry,
          tax_regime: taxRegime,
          pay_frequency: payFrequency,
          statutory_split_mode: splitMode,
          brand_voice: brandVoice,
          target_audience: targetAudience,
          primary_platform: primaryPlatform,
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(data.error?.message || 'Unable to save profile');
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
      setLoading(false);
    }
  }

  const totalLiquidCash = bookkeepingSummary
    ? bookkeepingSummary.cash_on_hand_centavos +
      bookkeepingSummary.bank_balance_centavos +
      bookkeepingSummary.ewallet_balance_centavos
    : 0;

  return (
    <main className="animate-fade-up mx-auto max-w-xl px-4 py-6 sm:py-10 space-y-4">
      <SessionGuard requireAuth />
      <Card className="cattleya-sheet">
        <CardHeader className="border-b border-[#D5DFEC] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <PalodLogo />
            {hasExistingProfile && (
              <Button asChild variant="outline" size="sm">
                <Link href="/">
                  <ArrowLeft className="h-4 w-4" /> Back
                </Link>
              </Button>
            )}
          </div>
          <CardTitle className="text-xl">Business Profile</CardTitle>
        </CardHeader>

        <CardContent className="pt-5">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="business_name">Business name</Label>
              <Input
                id="business_name"
                data-testid="onboarding-business-name"
                placeholder="e.g. Ate Bea Online Shop"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tin">BIR TIN (Optional)</Label>
                <Input
                  id="tin"
                  className="font-serial"
                  placeholder="123-456-789-000"
                  value={tin}
                  onChange={(e) => setTin(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Industry</Label>
                <Select value={industry} onValueChange={setIndustry}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="online_seller">Online Seller</SelectItem>
                    <SelectItem value="retail_sarisari">Sari-Sari / Retail</SelectItem>
                    <SelectItem value="food_beverage">Food & Carinderia</SelectItem>
                    <SelectItem value="clinic_salon">Clinic / Salon</SelectItem>
                    <SelectItem value="services_contractor">Services</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="border-t border-dashed border-[#C5D2E3] pt-4 space-y-3">
              <div className="space-y-1.5">
                <Label>BIR tax regime</Label>
                <Select value={taxRegime} onValueChange={(v) => setTaxRegime(v as typeof taxRegime)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NON_VAT_8">8% Flat Non-VAT</SelectItem>
                    <SelectItem value="VAT_12">12% VAT</SelectItem>
                    <SelectItem value="NON_VAT_PERCENTAGE">3% Percentage Tax</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Payroll schedule</Label>
                  <Select value={payFrequency} onValueChange={(v) => setPayFrequency(v as typeof payFrequency)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SEMI_MONTHLY">15th & 30th</SelectItem>
                      <SelectItem value="WEEKLY">Weekly</SelectItem>
                      <SelectItem value="MONTHLY">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Deduction split</Label>
                  <Select value={splitMode} onValueChange={(v) => setSplitMode(v as typeof splitMode)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="HALF_ON_15TH_30TH">Split 50/50</SelectItem>
                      <SelectItem value="FULL_ON_30TH">Full on 30th</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="border-t border-dashed border-[#C5D2E3] pt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Brand voice</Label>
                  <Select value={brandVoice} onValueChange={(v) => setBrandVoice(v as typeof brandVoice)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TAGLISH_FRIENDLY">Taglish</SelectItem>
                      <SelectItem value="ENGLISH_PROFESSIONAL">English</SelectItem>
                      <SelectItem value="TAGALOG_WARM">Tagalog</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Main platform</Label>
                  <Select value={primaryPlatform} onValueChange={(v) => setPrimaryPlatform(v as typeof primaryPlatform)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FACEBOOK">Facebook</SelectItem>
                      <SelectItem value="TIKTOK">TikTok</SelectItem>
                      <SelectItem value="INSTAGRAM">Instagram</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="audience">Target audience</Label>
                <Input
                  id="audience"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                />
              </div>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Button type="submit" className="w-full" disabled={loading} data-testid="save-onboarding-btn">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              Save & Continue
            </Button>
          </form>
        </CardContent>
      </Card>

      {hasExistingProfile && bookkeepingSummary && (
        <Card className="cattleya-sheet" data-testid="profile-bookkeeping-summary">
          <CardHeader className="border-b border-[#D5DFEC] pb-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <CardTitle className="text-lg">Cumulative Bookkeeping Rollforward</CardTitle>
              <span
                className="text-xs font-medium text-[#52627A]"
                data-testid="profile-last-closed-period"
              >
                {bookkeepingSummary.last_closed_period
                  ? `Closed ${formatManilaShortDate(bookkeepingSummary.last_closed_period)}`
                  : 'No closed period yet'}
              </span>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-3">
            {bookkeepingSummary.vat_threshold_alert && (
              <Alert variant="warning" data-testid="profile-vat-threshold-alert">
                <AlertDescription>
                  YTD Gross Sales exceeded the ₱3,000,000.00 VAT registration threshold. Prepare to
                  transition to 12% VAT registration under BIR rules.
                </AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-1">
                <p className="text-[#52627A]">YTD Gross Sales</p>
                <p
                  className="font-display text-base font-extrabold tabular-nums text-[#0F1D30]"
                  data-testid="profile-ytd-gross-sales"
                >
                  {formatPhp(bookkeepingSummary.ytd_gross_sales_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-1">
                <p className="text-[#52627A]">YTD Expenses</p>
                <p
                  className="font-display text-base font-extrabold tabular-nums text-[#0F1D30]"
                  data-testid="profile-ytd-expenses"
                >
                  {formatPhp(bookkeepingSummary.ytd_expenses_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-1">
                <p className="text-[#52627A]">YTD Net Income</p>
                <p
                  className="font-display text-base font-extrabold tabular-nums text-[#1D3557] ledger-double-rule inline-block"
                  data-testid="profile-ytd-net-income"
                >
                  {formatPhp(bookkeepingSummary.ytd_net_income_centavos)}
                </p>
              </div>
              <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3 space-y-1">
                <p className="text-[#52627A]">Cash, Bank & E-Wallet</p>
                <p
                  className="font-display text-base font-extrabold tabular-nums text-[#0F1D30]"
                  data-testid="profile-cash-bank-ewallet"
                >
                  {formatPhp(totalLiquidCash)}
                </p>
                <p className="tabular-nums text-[11px] text-[#52627A]">
                  Cash {formatPhp(bookkeepingSummary.cash_on_hand_centavos)} · Bank{' '}
                  {formatPhp(bookkeepingSummary.bank_balance_centavos)} · E-Wallet{' '}
                  {formatPhp(bookkeepingSummary.ewallet_balance_centavos)}
                </p>
              </div>
            </div>

            <div className="rounded-[5px] border border-[#D5DFEC] bg-white px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#52627A]">Open Receivables & Payables</span>
              <span
                className="tabular-nums font-bold text-[#0F1D30]"
                data-testid="profile-ar-ap"
              >
                AR {formatPhp(bookkeepingSummary.ar_balance_centavos)} · AP{' '}
                {formatPhp(bookkeepingSummary.ap_balance_centavos)}
              </span>
            </div>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
