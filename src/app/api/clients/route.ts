import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createClientProfile,
  deleteClientProfile,
  listClientProfiles,
  requireAuthenticatedUser,
  requireBusinessProfile,
} from '@/lib/bouncer/data-adapter';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';

export const runtime = 'nodejs';

const CreateClientSchema = z.object({
  business_name: z.string().trim().min(1, 'Client business name is required.').max(120),
  tin: z
    .string()
    .trim()
    .regex(/^\d{3}-\d{3}-\d{3}(-\d{3,5})?$/, 'TIN format must be XXX-XXX-XXX or XXX-XXX-XXX-000')
    .nullable()
    .optional(),
  industry: z.string().trim().max(64).default('retail_sarisari'),
  tax_regime: z.enum(['VAT_12', 'NON_VAT_8', 'NON_VAT_PERCENTAGE']).default('NON_VAT_8'),
  cash_on_hand_centavos: z.number().int().optional(),
  bank_balance_centavos: z.number().int().optional(),
  ewallet_balance_centavos: z.number().int().optional(),
  ar_balance_centavos: z.number().int().optional(),
  ap_balance_centavos: z.number().int().optional(),
});

const BatchCreateClientSchema = z.object({
  clients: z.array(CreateClientSchema).min(1).max(10),
});

/**
 * Multi-TIN Client Folders under One Shared Credit Wallet (0 Credits).
 */
export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    const clients = await listClientProfiles(user.id);
    return NextResponse.json({ clients });
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    await requireBusinessProfile(user.id);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

    if (body && Array.isArray(body.clients)) {
      const batchParsed = BatchCreateClientSchema.safeParse(body);
      if (!batchParsed.success) {
        throw new TingiApiError(
          'BAD_REQUEST',
          batchParsed.error.issues[0]?.message ?? 'Invalid batch client folders payload.',
        );
      }
      const created: Awaited<ReturnType<typeof createClientProfile>>[] = [];
      for (const item of batchParsed.data.clients) {
        const client = await createClientProfile(user.id, {
          business_name: item.business_name,
          tin: item.tin ?? null,
          industry: item.industry,
          tax_regime: item.tax_regime,
          cash_on_hand_centavos: item.cash_on_hand_centavos,
          bank_balance_centavos: item.bank_balance_centavos,
          ewallet_balance_centavos: item.ewallet_balance_centavos,
          ar_balance_centavos: item.ar_balance_centavos,
          ap_balance_centavos: item.ap_balance_centavos,
        });
        created.push(client);
      }
      return NextResponse.json({ clients: created, client: created[0] }, { status: 201 });
    }

    const parsed = CreateClientSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError(
        'BAD_REQUEST',
        parsed.error.issues[0]?.message ?? 'Invalid client profile payload.',
      );
    }

    const client = await createClientProfile(user.id, {
      business_name: parsed.data.business_name,
      tin: parsed.data.tin ?? null,
      industry: parsed.data.industry,
      tax_regime: parsed.data.tax_regime,
      cash_on_hand_centavos: parsed.data.cash_on_hand_centavos,
      bank_balance_centavos: parsed.data.bank_balance_centavos,
      ewallet_balance_centavos: parsed.data.ewallet_balance_centavos,
      ar_balance_centavos: parsed.data.ar_balance_centavos,
      ap_balance_centavos: parsed.data.ap_balance_centavos,
    });
    return NextResponse.json({ client }, { status: 201 });
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const clientId = req.nextUrl.searchParams.get('id');
    if (!clientId || !z.string().uuid().safeParse(clientId).success) {
      throw new TingiApiError('BAD_REQUEST', 'Valid client profile id is required.');
    }
    const deleted = await deleteClientProfile(user.id, clientId);
    if (!deleted) {
      throw new TingiApiError('FORBIDDEN', 'Client folder not found or access denied.');
    }
    return NextResponse.json({ ok: true, deleted_id: clientId });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
