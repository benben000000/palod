import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  getBusinessProfile,
  requireAuthenticatedUser,
  upsertBusinessProfile,
} from '@/lib/bouncer/data-adapter';

export const runtime = 'nodejs';

const CarriedForwardBalancesSchema = z.object({
  cash_on_hand_centavos: z.number().int().optional(),
  bank_balance_centavos: z.number().int().optional(),
  ewallet_balance_centavos: z.number().int().optional(),
  ar_balance_centavos: z.number().int().optional(),
  ap_balance_centavos: z.number().int().optional(),
  inventory_centavos: z.number().int().optional(),
  fixed_assets_centavos: z.number().int().optional(),
  property_equipment_centavos: z.number().int().optional(),
  accumulated_depreciation_centavos: z.number().int().optional(),
  owner_equity_centavos: z.number().int().optional(),
  owners_capital_centavos: z.number().int().optional(),
  retained_earnings_centavos: z.number().int().optional(),
  ytd_gross_sales_centavos: z.number().int().nonnegative().optional(),
  ytd_expenses_centavos: z.number().int().nonnegative().optional(),
  ytd_net_income_centavos: z.number().int().optional(),
  last_period_end: z.string().trim().max(32).nullable().optional(),
});

const ProfileSchema = z.object({
  business_name: z.string().trim().min(1).max(120),
  tin: z
    .string()
    .trim()
    .regex(/^\d{3}-\d{3}-\d{3}(-\d{3,5})?$/, 'Invalid TIN format (e.g. 123-456-789-000)')
    .nullable()
    .optional(),
  industry: z.string().trim().min(1).max(60).default('other'),
  tax_regime: z.enum(['VAT_12', 'NON_VAT_8', 'NON_VAT_PERCENTAGE']),
  pay_frequency: z.enum(['SEMI_MONTHLY', 'WEEKLY', 'MONTHLY']).default('SEMI_MONTHLY'),
  statutory_split_mode: z.enum(['HALF_ON_15TH_30TH', 'FULL_ON_30TH']).default('HALF_ON_15TH_30TH'),
  brand_voice: z.enum(['TAGLISH_FRIENDLY', 'ENGLISH_PROFESSIONAL', 'TAGALOG_WARM']).default('TAGLISH_FRIENDLY'),
  target_audience: z.string().trim().min(1).max(160).default('Filipino value-conscious shoppers'),
  primary_platform: z.enum(['FACEBOOK', 'TIKTOK', 'INSTAGRAM']).default('FACEBOOK'),
  // Optional cumulative/opening balance fields (omitted keys preserve existing DB totals)
  ytd_gross_sales_centavos: z.number().int().nonnegative().optional(),
  ytd_expenses_centavos: z.number().int().nonnegative().optional(),
  ytd_net_income_centavos: z.number().int().optional(),
  cash_on_hand_centavos: z.number().int().optional(),
  bank_balance_centavos: z.number().int().optional(),
  ewallet_balance_centavos: z.number().int().optional(),
  ar_balance_centavos: z.number().int().optional(),
  ap_balance_centavos: z.number().int().optional(),
  last_closed_period: z.string().trim().max(64).nullable().optional(),
  carried_forward_balances: CarriedForwardBalancesSchema.optional(),
});

export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    const profile = await getBusinessProfile(user.id);
    return NextResponse.json({ profile, user });
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const raw = await req.json();
    const parsed = ProfileSchema.safeParse(raw);
    if (!parsed.success) {
      throw new TingiApiError('BAD_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid profile data');
    }
    const profile = await upsertBusinessProfile(user.id, {
      ...parsed.data,
      tin: parsed.data.tin || null,
    });
    return NextResponse.json({ profile });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
