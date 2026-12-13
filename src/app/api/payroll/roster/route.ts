import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { requireAuthenticatedUser } from '@/lib/bouncer/data-adapter';
import {
  listEmployeeRoster,
  upsertEmployeeRosterBatch,
} from '@/lib/bouncer/four-desk-adapter';

export const runtime = 'nodejs';

const RosterUpsertSchema = z.object({
  employees: z
    .array(
      z.object({
        employee_name: z.string().min(1).max(160),
        tin: z.string().max(32).nullable().optional(),
        sss_no: z.string().max(32).nullable().optional(),
        philhealth_no: z.string().max(32).nullable().optional(),
        pagibig_no: z.string().max(32).nullable().optional(),
        pay_type: z.enum(['DAILY', 'MONTHLY', 'PIECE_COMMISSION']),
        base_rate_centavos: z.number().int().nonnegative().max(100_000_000),
        is_minimum_wage_earner: z.boolean(),
        rice_subsidy_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        uniform_annual_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        laundry_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        medical_cash_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        other_deminimis_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        loan_deduction_centavos: z.number().int().nonnegative().max(10_000_000).optional(),
        payout_account: z.string().max(120).nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
});

export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    const roster = await listEmployeeRoster(user.id);
    return NextResponse.json({ employees: roster });
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await req.json().catch(() => null);
    const parsed = RosterUpsertSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError(
        'BAD_REQUEST',
        parsed.error.issues[0]?.message ?? 'Invalid employee roster payload.',
      );
    }
    await upsertEmployeeRosterBatch(user.id, parsed.data.employees);
    const updated = await listEmployeeRoster(user.id);
    return NextResponse.json({ employees: updated });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
