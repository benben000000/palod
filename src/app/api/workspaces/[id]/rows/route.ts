import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  BOOKKEEPING_COA_CODES,
  BOOKKEEPING_DOCUMENT_CATEGORIES,
  BOOKKEEPING_PAYMENT_CHANNELS,
  BOOKKEEPING_RA11976_CLASSES,
} from '@/lib/ai/schemas';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  type BookkeepingProfileDelta,
  type CarriedForwardBalances,
  getBusinessProfile,
  getClientProfile,
  requireAuthenticatedUser,
  updateBookkeepingRunDeliverables,
  updateClientBookkeepingRunDeliverables,
  upsertBusinessProfile,
} from '@/lib/bouncer/data-adapter';
import {
  clientToTarget,
  profileToTarget,
  type ResolvedBookkeepingTarget,
} from '@/lib/bouncer/bookkeeping-run-service';
import {
  getWorkspaceDetail,
  updateWorkspaceMetadata,
  updateWorkspaceRowZeroCredit,
} from '@/lib/bouncer/workspace-repo';
import { computeBookkeepingDeliverables } from '@/lib/engines/bookkeeping';
import type { OpeningBalancesInput } from '@/lib/engines/bookkeeping-types';
import { computeBirShieldDeliverables } from '@/lib/engines/bir-shield';
import { computeLegalShieldDeliverables } from '@/lib/engines/legal-shield';
import { computePresyoDeliverables, type SalesChannelCode } from '@/lib/engines/presyo-costing';
import { computePnlSummary } from '@/lib/engines/vat-pnl';
import { toManilaDateString } from '@/lib/time';

export const runtime = 'nodejs';

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

const StrictDateSchema = z
  .string()
  .refine(isValidCalendarDate, 'Invalid calendar date (expected YYYY-MM-DD).');

const NonNegCentavosSchema = z.number().int().nonnegative().max(1_000_000_000_000);

const BookkeepingEntryPatchSchema = z
  .object({
    merchant_or_counterparty: z.string().min(1).max(200).optional(),
    tin: z.string().max(64).nullable().optional(),
    document_number: z.string().max(80).nullable().optional(),
    transaction_date: StrictDateSchema.optional(),
    document_category: z.enum(BOOKKEEPING_DOCUMENT_CATEGORIES).optional(),
    flow_direction: z.enum(['INCOMING', 'OUTGOING', 'TREASURY', 'PRIOR']).optional(),
    ra11976_doc_class: z.enum(BOOKKEEPING_RA11976_CLASSES).optional(),
    coa_code: z.enum(BOOKKEEPING_COA_CODES).optional(),
    payment_channel: z.enum(BOOKKEEPING_PAYMENT_CHANNELS).optional(),
    gross_centavos: NonNegCentavosSchema.optional(),
    vatable_sales_centavos: NonNegCentavosSchema.optional(),
    vat_amount_centavos: NonNegCentavosSchema.optional(),
    vat_exempt_centavos: NonNegCentavosSchema.optional(),
    zero_rated_centavos: NonNegCentavosSchema.optional(),
    withholding_tax_centavos: NonNegCentavosSchema.optional(),
    marketplace_fee_centavos: NonNegCentavosSchema.optional(),
    provenance: z.enum(['OCR_VERIFIED', 'CSV_IMPORTED', 'USER_EDITED', 'INFORMAL_PALENGKE_CASH']).optional(),
    is_informal_cash: z.boolean().optional(),
    math_mismatch: z.boolean().optional(),
    duplicate_suspect: z.boolean().optional(),
    needs_review: z.boolean().optional(),
    include_in_books: z.boolean().optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .strict();

const BankTransactionPatchSchema = z
  .object({
    match_status: z.enum(['MATCHED_RECEIPT', 'UNMATCHED_EXPENSE', 'UNMATCHED_DEPOSIT']).optional(),
    description: z.string().min(1).max(400).optional(),
    transaction_date: StrictDateSchema.optional(),
    reference_no: z.string().max(120).nullable().optional(),
    debit_centavos: NonNegCentavosSchema.optional(),
    credit_centavos: NonNegCentavosSchema.optional(),
  })
  .strict();

const ReceiptRowPatchSchema = z
  .object({
    merchant_name: z.string().min(1).max(200).optional(),
    tin: z.string().max(64).nullable().optional(),
    or_si_number: z.string().max(80).nullable().optional(),
    transaction_date: StrictDateSchema.optional(),
    bir_category: z.string().min(1).max(80).optional(),
    vat_classification: z.enum(['VATABLE', 'VAT_EXEMPT', 'ZERO_RATED', 'NON_VAT_RECEIPT']).optional(),
    gross_centavos: NonNegCentavosSchema.optional(),
    vatable_sales_centavos: NonNegCentavosSchema.optional(),
    vat_amount_centavos: NonNegCentavosSchema.optional(),
    vat_exempt_centavos: NonNegCentavosSchema.optional(),
    zero_rated_centavos: NonNegCentavosSchema.optional(),
    include_in_pnl: z.boolean().optional(),
    duplicate_suspect: z.boolean().optional(),
  })
  .strict();

const SocmedOutputPatchSchema = z
  .object({
    platform: z.enum(['FACEBOOK', 'INSTAGRAM', 'TIKTOK']).optional(),
    headline_or_hook: z.string().min(1).max(240).optional(),
    taglish_caption: z.string().min(1).max(1200).optional(),
    english_caption: z.string().min(1).max(1200).optional(),
    cta_text: z.string().min(1).max(180).optional(),
  })
  .strict();

const DtrRowPatchSchema = z
  .object({
    employee_name_raw: z.string().min(1).max(160).optional(),
    time_in: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
    time_out: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
    break_minutes: z.number().int().min(0).max(240).optional(),
    day_type: z.enum(['REGULAR', 'REST_DAY', 'SPECIAL_HOLIDAY', 'REGULAR_HOLIDAY']).optional(),
  })
  .strict();

const BirShieldItemPatchSchema = z
  .object({
    tin: z.string().max(64).nullable().optional(),
    income_payment_centavos: NonNegCentavosSchema.optional(),
    tax_withheld_centavos: NonNegCentavosSchema.optional(),
    include_in_run: z.boolean().optional(),
    needs_review: z.boolean().optional(),
  })
  .strict();

const LegalShieldItemPatchSchema = z
  .object({
    counterparty_name: z.string().min(1).max(200).optional(),
    counterparty_address: z.string().max(300).nullable().optional(),
    principal_centavos: NonNegCentavosSchema.optional(),
    partial_paid_centavos: NonNegCentavosSchema.optional(),
    clause_or_charge_summary: z.string().max(600).optional(),
  })
  .strict();

const PresyoBomItemPatchSchema = z
  .object({
    ap_raw_cost_centavos: NonNegCentavosSchema.optional(),
    yield_pct: z.number().int().min(1).max(100).optional(),
    packaging_centavos: NonNegCentavosSchema.optional(),
    current_selling_price_centavos: NonNegCentavosSchema.optional(),
    target_net_margin_pct: z.number().int().min(5).max(60).optional(),
  })
  .strict();

const PatchRowSchema = z.discriminatedUnion('table', [
  z.object({
    table: z.literal('bookkeeping_entries'),
    row_id: z.string().uuid(),
    patch: BookkeepingEntryPatchSchema,
  }),
  z.object({
    table: z.literal('bank_transactions'),
    row_id: z.string().uuid(),
    patch: BankTransactionPatchSchema,
  }),
  z.object({
    table: z.literal('receipt_rows'),
    row_id: z.string().uuid(),
    patch: ReceiptRowPatchSchema,
  }),
  z.object({
    table: z.literal('socmed_outputs'),
    row_id: z.string().uuid(),
    patch: SocmedOutputPatchSchema,
  }),
  z.object({
    table: z.literal('dtr_rows'),
    row_id: z.string().uuid(),
    patch: DtrRowPatchSchema,
  }),
  z.object({
    table: z.literal('bir_shield_items'),
    row_id: z.string().uuid(),
    patch: BirShieldItemPatchSchema,
  }),
  z.object({
    table: z.literal('legal_shield_items'),
    row_id: z.string().uuid(),
    patch: LegalShieldItemPatchSchema,
  }),
  z.object({
    table: z.literal('presyo_bom_items'),
    row_id: z.string().uuid(),
    patch: PresyoBomItemPatchSchema,
  }),
]);

/**
 * Law 3: 0-Credit Inline Editing — never checks promo expiry or deducts credits.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser();
    const { id: workspaceId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = PatchRowSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError(
        'BAD_REQUEST',
        parsed.error.issues[0]?.message ?? 'Invalid row edit payload.',
      );
    }

    const detailBeforePatch = await getWorkspaceDetail(user.id, workspaceId);
    if ((detailBeforePatch.workspace.metadata as { watermark_locked?: boolean })?.watermark_locked) {
      throw new TingiApiError(
        'INSUFFICIENT_CREDITS',
        'Unlock this Watermarked Kaliwaan Preview before editing individual ledger rows.',
      );
    }

    const updatedRow = await updateWorkspaceRowZeroCredit({
      userId: user.id,
      workspaceId,
      table: parsed.data.table,
      rowId: parsed.data.row_id,
      patch: parsed.data.patch,
    });

    const detail = await getWorkspaceDetail(user.id, workspaceId);
    const profile = await getBusinessProfile(user.id);

    const isBookkeepingWorkspace =
      detail.workspace.agent_code === 'accountant' &&
      (detail.bookkeeping_runs.length > 0 ||
        detail.bookkeeping_entries.length > 0 ||
        parsed.data.table === 'bookkeeping_entries');

    if (isBookkeepingWorkspace) {
      const latestRun = detail.bookkeeping_runs[0];
      const clientProfileId =
        latestRun?.client_profile_id ?? detail.workspace.client_profile_id ?? null;
      const clientRecord = clientProfileId
        ? await getClientProfile(user.id, clientProfileId)
        : null;
      const targetProfile: ResolvedBookkeepingTarget | null = clientRecord
        ? clientToTarget(clientRecord)
        : profile
          ? profileToTarget(profile)
          : null;
      const taxRegime = latestRun?.tax_regime ?? targetProfile?.tax_regime ?? 'VAT_12';
      const rawObByRun = (detail.workspace.metadata as Record<string, unknown>)
        ?.opening_balances_by_run_id;
      const savedObForRun =
        latestRun &&
        rawObByRun &&
        typeof rawObByRun === 'object' &&
        !Array.isArray(rawObByRun)
          ? ((rawObByRun as Record<string, unknown>)[latestRun.id] as
              | OpeningBalancesInput
              | undefined)
          : undefined;
      const baseOb: OpeningBalancesInput = {
        ...((latestRun?.opening_balances ?? {}) as OpeningBalancesInput),
        ...(savedObForRun && typeof savedObForRun === 'object' ? savedObForRun : {}),
      };
      const prevDeliverables = latestRun?.deliverables;
      const prevRfForOb = prevDeliverables?.profile_rollforward;
      const openingBalances: OpeningBalancesInput = {
        ...baseOb,
        prior_ytd_gross_sales_centavos:
          baseOb.prior_ytd_gross_sales_centavos ??
          prevDeliverables?.bir_tax_compliance?.income_tax_summary?.prior_ytd_gross_sales_centavos ??
          0,
        prior_ytd_expenses_centavos:
          baseOb.prior_ytd_expenses_centavos ??
          (prevRfForOb
            ? Math.max(
                0,
                Math.trunc(Number(prevRfForOb.ytd_expenses_centavos ?? 0)) -
                  Math.trunc(
                    Number(
                      prevDeliverables?.executive_report?.headline_metrics
                        ?.total_expenses_centavos ?? 0,
                    ),
                  ),
              )
            : 0),
        prior_ytd_net_income_centavos:
          baseOb.prior_ytd_net_income_centavos ??
          (prevRfForOb
            ? Math.trunc(Number(prevRfForOb.ytd_net_income_centavos ?? 0)) -
              Math.trunc(
                Number(
                  prevDeliverables?.financial_statements?.income_statement?.net_income_centavos ??
                    0,
                ),
              )
            : 0),
      };
      const deliverables = computeBookkeepingDeliverables({
        entries: detail.bookkeeping_entries,
        bankTransactions: detail.bank_transactions,
        taxRegime,
        periodStart: latestRun?.period_start,
        periodEnd: latestRun?.period_end,
        businessName: targetProfile?.business_name,
        tin: targetProfile?.tin,
        openingBalances,
      });

      const profileDelta: BookkeepingProfileDelta = {
        period_gross_sales_centavos:
          deliverables.bir_tax_compliance.income_tax_summary.period_gross_sales_centavos,
        period_expenses_centavos:
          deliverables.executive_report.headline_metrics.total_expenses_centavos,
        period_net_income_centavos:
          deliverables.financial_statements.income_statement.net_income_centavos,
        ending_cash_on_hand_centavos: deliverables.profile_rollforward.cash_on_hand_centavos,
        ending_bank_balance_centavos: deliverables.profile_rollforward.bank_balance_centavos,
        ending_ewallet_balance_centavos: deliverables.profile_rollforward.ewallet_balance_centavos,
        ending_ar_balance_centavos: deliverables.profile_rollforward.ar_balance_centavos,
        ending_ap_balance_centavos: deliverables.profile_rollforward.ap_balance_centavos,
      };

      if (latestRun) {
        const prevDelta = (latestRun.profile_delta ?? {}) as unknown as Partial<BookkeepingProfileDelta>;
        const prevRf = latestRun.deliverables?.profile_rollforward;
        const isLatestProfileRun = Boolean(
          latestRun.applied_to_profile &&
            prevRf &&
            targetProfile &&
            targetProfile.last_bookkeeping_run_id === latestRun.id,
        );
        const offsetCash =
          latestRun.applied_to_profile && prevRf
            ? (isLatestProfileRun && targetProfile
                ? Math.trunc(Number(targetProfile.cash_on_hand_centavos ?? 0))
                : Math.trunc(
                    Number(prevDelta.ending_cash_on_hand_centavos ?? prevRf.cash_on_hand_centavos),
                  )) - Math.trunc(Number(prevRf.cash_on_hand_centavos ?? 0))
            : 0;
        const offsetBank =
          latestRun.applied_to_profile && prevRf
            ? (isLatestProfileRun && targetProfile
                ? Math.trunc(Number(targetProfile.bank_balance_centavos ?? 0))
                : Math.trunc(
                    Number(prevDelta.ending_bank_balance_centavos ?? prevRf.bank_balance_centavos),
                  )) - Math.trunc(Number(prevRf.bank_balance_centavos ?? 0))
            : 0;
        const offsetEwallet =
          latestRun.applied_to_profile && prevRf
            ? (isLatestProfileRun && targetProfile
                ? Math.trunc(Number(targetProfile.ewallet_balance_centavos ?? 0))
                : Math.trunc(
                    Number(
                      prevDelta.ending_ewallet_balance_centavos ?? prevRf.ewallet_balance_centavos,
                    ),
                  )) - Math.trunc(Number(prevRf.ewallet_balance_centavos ?? 0))
            : 0;
        const offsetAr =
          latestRun.applied_to_profile && prevRf
            ? (isLatestProfileRun && targetProfile
                ? Math.trunc(Number(targetProfile.ar_balance_centavos ?? 0))
                : Math.trunc(Number(prevDelta.ending_ar_balance_centavos ?? prevRf.ar_balance_centavos))) -
              Math.trunc(Number(prevRf.ar_balance_centavos ?? 0))
            : 0;
        const offsetAp =
          latestRun.applied_to_profile && prevRf
            ? (isLatestProfileRun && targetProfile
                ? Math.trunc(Number(targetProfile.ap_balance_centavos ?? 0))
                : Math.trunc(Number(prevDelta.ending_ap_balance_centavos ?? prevRf.ap_balance_centavos))) -
              Math.trunc(Number(prevRf.ap_balance_centavos ?? 0))
            : 0;

        const adjustedProfileDelta: BookkeepingProfileDelta = {
          ...profileDelta,
          ending_cash_on_hand_centavos: profileDelta.ending_cash_on_hand_centavos + offsetCash,
          ending_bank_balance_centavos: profileDelta.ending_bank_balance_centavos + offsetBank,
          ending_ewallet_balance_centavos:
            profileDelta.ending_ewallet_balance_centavos + offsetEwallet,
          ending_ar_balance_centavos: profileDelta.ending_ar_balance_centavos + offsetAr,
          ending_ap_balance_centavos: profileDelta.ending_ap_balance_centavos + offsetAp,
        };

        const existingCfBeforePatch = targetProfile?.carried_forward_balances ?? {};
        const prevCfBeforePatch = prevRf?.carried_forward_balances;
        const hasCrossWorkspaceCfDiff =
          Boolean(targetProfile && prevRf && prevCfBeforePatch) &&
          (Math.trunc(
            Number(existingCfBeforePatch.cash_on_hand_centavos ?? targetProfile?.cash_on_hand_centavos ?? 0),
          ) !== Math.trunc(Number(prevCfBeforePatch?.cash_on_hand_centavos ?? 0)) ||
            Math.trunc(
              Number(existingCfBeforePatch.bank_balance_centavos ?? targetProfile?.bank_balance_centavos ?? 0),
            ) !== Math.trunc(Number(prevCfBeforePatch?.bank_balance_centavos ?? 0)) ||
            Math.trunc(
              Number(
                existingCfBeforePatch.ewallet_balance_centavos ?? targetProfile?.ewallet_balance_centavos ?? 0,
              ),
            ) !== Math.trunc(Number(prevCfBeforePatch?.ewallet_balance_centavos ?? 0)) ||
            Math.trunc(
              Number(existingCfBeforePatch.ar_balance_centavos ?? targetProfile?.ar_balance_centavos ?? 0),
            ) !== Math.trunc(Number(prevCfBeforePatch?.ar_balance_centavos ?? 0)) ||
            Math.trunc(
              Number(existingCfBeforePatch.ap_balance_centavos ?? targetProfile?.ap_balance_centavos ?? 0),
            ) !== Math.trunc(Number(prevCfBeforePatch?.ap_balance_centavos ?? 0)) ||
            Math.trunc(Number(existingCfBeforePatch.inventory_centavos ?? 0)) !==
              Math.trunc(Number(prevCfBeforePatch?.inventory_centavos ?? 0)) ||
            Math.trunc(
              Number(
                existingCfBeforePatch.property_equipment_centavos ??
                  existingCfBeforePatch.fixed_assets_centavos ??
                  0,
              ),
            ) !== Math.trunc(Number(prevCfBeforePatch?.property_equipment_centavos ?? 0)) ||
            Math.trunc(Number(existingCfBeforePatch.accumulated_depreciation_centavos ?? 0)) !==
              Math.trunc(Number(prevCfBeforePatch?.accumulated_depreciation_centavos ?? 0)) ||
            Math.trunc(
              Number(
                existingCfBeforePatch.owners_capital_centavos ??
                  existingCfBeforePatch.owner_equity_centavos ??
                  0,
              ),
            ) !== Math.trunc(Number(prevCfBeforePatch?.owners_capital_centavos ?? 0)) ||
            Math.trunc(Number(existingCfBeforePatch.retained_earnings_centavos ?? 0)) !==
              Math.trunc(Number(prevCfBeforePatch?.retained_earnings_centavos ?? 0)));

        const isInterleavedLatest =
          latestRun.applied_to_profile &&
          prevRf !== undefined &&
          (offsetCash !== 0 ||
            offsetBank !== 0 ||
            offsetEwallet !== 0 ||
            offsetAr !== 0 ||
            offsetAp !== 0 ||
            hasCrossWorkspaceCfDiff ||
            (targetProfile?.last_closed_period ?? '') > deliverables.executive_report.period_end);

        let carriedForwardBalances: CarriedForwardBalances = {
          ...deliverables.profile_rollforward.carried_forward_balances,
          last_period_end: deliverables.executive_report.period_end,
        };

        if (isInterleavedLatest && targetProfile) {
          const existingCf = targetProfile.carried_forward_balances ?? {};
          const prevCf = prevRf.carried_forward_balances;
          const newCf = deliverables.profile_rollforward.carried_forward_balances;
          const existingPeriodEnd =
            existingCf.last_period_end ?? targetProfile.last_closed_period ?? '';
          const runPeriodEnd = deliverables.executive_report.period_end;
          const compositePeriodEnd =
            existingPeriodEnd > runPeriodEnd ? existingPeriodEnd : runPeriodEnd;

          const prevDeltaSales = Math.max(
            0,
            Math.trunc(Number(prevDelta.period_gross_sales_centavos ?? 0)),
          );
          const prevDeltaExpenses = Math.max(
            0,
            Math.trunc(Number(prevDelta.period_expenses_centavos ?? 0)),
          );
          const nextYtdSales = Math.max(
            0,
            targetProfile.ytd_gross_sales_centavos +
              (adjustedProfileDelta.period_gross_sales_centavos - prevDeltaSales),
          );
          const nextYtdExpenses = Math.max(
            0,
            targetProfile.ytd_expenses_centavos +
              (adjustedProfileDelta.period_expenses_centavos - prevDeltaExpenses),
          );

          carriedForwardBalances = {
            cash_on_hand_centavos:
              Math.trunc(
                Number(existingCf.cash_on_hand_centavos ?? targetProfile.cash_on_hand_centavos ?? 0),
              ) +
              (newCf.cash_on_hand_centavos -
                Math.trunc(Number(prevCf?.cash_on_hand_centavos ?? 0))),
            bank_balance_centavos:
              Math.trunc(
                Number(existingCf.bank_balance_centavos ?? targetProfile.bank_balance_centavos ?? 0),
              ) +
              (newCf.bank_balance_centavos -
                Math.trunc(Number(prevCf?.bank_balance_centavos ?? 0))),
            ewallet_balance_centavos:
              Math.trunc(
                Number(
                  existingCf.ewallet_balance_centavos ?? targetProfile.ewallet_balance_centavos ?? 0,
                ),
              ) +
              (newCf.ewallet_balance_centavos -
                Math.trunc(Number(prevCf?.ewallet_balance_centavos ?? 0))),
            ar_balance_centavos:
              Math.trunc(
                Number(existingCf.ar_balance_centavos ?? targetProfile.ar_balance_centavos ?? 0),
              ) +
              (newCf.ar_balance_centavos - Math.trunc(Number(prevCf?.ar_balance_centavos ?? 0))),
            ap_balance_centavos:
              Math.trunc(
                Number(existingCf.ap_balance_centavos ?? targetProfile.ap_balance_centavos ?? 0),
              ) +
              (newCf.ap_balance_centavos - Math.trunc(Number(prevCf?.ap_balance_centavos ?? 0))),
            inventory_centavos:
              Math.trunc(Number(existingCf.inventory_centavos ?? 0)) +
              (newCf.inventory_centavos - Math.trunc(Number(prevCf?.inventory_centavos ?? 0))),
            property_equipment_centavos:
              Math.trunc(
                Number(
                  existingCf.property_equipment_centavos ?? existingCf.fixed_assets_centavos ?? 0,
                ),
              ) +
              (newCf.property_equipment_centavos -
                Math.trunc(Number(prevCf?.property_equipment_centavos ?? 0))),
            accumulated_depreciation_centavos:
              Math.trunc(Number(existingCf.accumulated_depreciation_centavos ?? 0)) +
              (newCf.accumulated_depreciation_centavos -
                Math.trunc(Number(prevCf?.accumulated_depreciation_centavos ?? 0))),
            owners_capital_centavos:
              Math.trunc(
                Number(existingCf.owners_capital_centavos ?? existingCf.owner_equity_centavos ?? 0),
              ) +
              (newCf.owners_capital_centavos -
                Math.trunc(Number(prevCf?.owners_capital_centavos ?? 0))),
            retained_earnings_centavos:
              Math.trunc(Number(existingCf.retained_earnings_centavos ?? 0)) +
              (newCf.retained_earnings_centavos -
                Math.trunc(Number(prevCf?.retained_earnings_centavos ?? 0))),
            ytd_gross_sales_centavos: nextYtdSales,
            ytd_expenses_centavos: nextYtdExpenses,
            ytd_net_income_centavos: nextYtdSales - nextYtdExpenses,
            last_period_end: compositePeriodEnd,
          };
        }

        const { profile: updatedProfile } = clientProfileId
          ? await updateClientBookkeepingRunDeliverables({
              userId: user.id,
              clientProfileId,
              workspaceId,
              runId: latestRun.id,
              deliverables,
              profileDelta: adjustedProfileDelta,
              carriedForwardBalances,
            }).then(() => ({ profile: null }))
          : await updateBookkeepingRunDeliverables({
              userId: user.id,
              workspaceId,
              runId: latestRun.id,
              deliverables,
              profileDelta: adjustedProfileDelta,
              carriedForwardBalances,
            });

        if (
          latestRun.applied_to_profile &&
          updatedProfile &&
          updatedProfile.last_bookkeeping_run_id !== latestRun.id
        ) {
          const newRf = deliverables.profile_rollforward;
          const diffCash =
            newRf.cash_on_hand_centavos - Math.trunc(Number(prevRf?.cash_on_hand_centavos ?? 0));
          const diffBank =
            newRf.bank_balance_centavos - Math.trunc(Number(prevRf?.bank_balance_centavos ?? 0));
          const diffEwallet =
            newRf.ewallet_balance_centavos -
            Math.trunc(Number(prevRf?.ewallet_balance_centavos ?? 0));
          const diffAr =
            newRf.ar_balance_centavos - Math.trunc(Number(prevRf?.ar_balance_centavos ?? 0));
          const diffAp =
            newRf.ap_balance_centavos - Math.trunc(Number(prevRf?.ap_balance_centavos ?? 0));

          const existingCf = updatedProfile.carried_forward_balances ?? {};
          const prevCf = prevRf?.carried_forward_balances;
          const newCf = newRf.carried_forward_balances;
          const syncedCf: CarriedForwardBalances = {
            cash_on_hand_centavos:
              Math.trunc(
                Number(existingCf.cash_on_hand_centavos ?? updatedProfile.cash_on_hand_centavos ?? 0),
              ) +
              (newCf.cash_on_hand_centavos -
                Math.trunc(Number(prevCf?.cash_on_hand_centavos ?? 0))),
            bank_balance_centavos:
              Math.trunc(
                Number(existingCf.bank_balance_centavos ?? updatedProfile.bank_balance_centavos ?? 0),
              ) +
              (newCf.bank_balance_centavos - Math.trunc(Number(prevCf?.bank_balance_centavos ?? 0))),
            ewallet_balance_centavos:
              Math.trunc(
                Number(
                  existingCf.ewallet_balance_centavos ??
                    updatedProfile.ewallet_balance_centavos ??
                    0,
                ),
              ) +
              (newCf.ewallet_balance_centavos -
                Math.trunc(Number(prevCf?.ewallet_balance_centavos ?? 0))),
            ar_balance_centavos:
              Math.trunc(
                Number(existingCf.ar_balance_centavos ?? updatedProfile.ar_balance_centavos ?? 0),
              ) +
              (newCf.ar_balance_centavos - Math.trunc(Number(prevCf?.ar_balance_centavos ?? 0))),
            ap_balance_centavos:
              Math.trunc(
                Number(existingCf.ap_balance_centavos ?? updatedProfile.ap_balance_centavos ?? 0),
              ) +
              (newCf.ap_balance_centavos - Math.trunc(Number(prevCf?.ap_balance_centavos ?? 0))),
            inventory_centavos:
              Math.trunc(Number(existingCf.inventory_centavos ?? 0)) +
              (newCf.inventory_centavos - Math.trunc(Number(prevCf?.inventory_centavos ?? 0))),
            property_equipment_centavos:
              Math.trunc(
                Number(
                  existingCf.property_equipment_centavos ?? existingCf.fixed_assets_centavos ?? 0,
                ),
              ) +
              (newCf.property_equipment_centavos -
                Math.trunc(Number(prevCf?.property_equipment_centavos ?? 0))),
            accumulated_depreciation_centavos:
              Math.trunc(Number(existingCf.accumulated_depreciation_centavos ?? 0)) +
              (newCf.accumulated_depreciation_centavos -
                Math.trunc(Number(prevCf?.accumulated_depreciation_centavos ?? 0))),
            owners_capital_centavos:
              Math.trunc(
                Number(existingCf.owners_capital_centavos ?? existingCf.owner_equity_centavos ?? 0),
              ) +
              (newCf.owners_capital_centavos -
                Math.trunc(Number(prevCf?.owners_capital_centavos ?? 0))),
            retained_earnings_centavos:
              Math.trunc(Number(existingCf.retained_earnings_centavos ?? 0)) +
              (newCf.retained_earnings_centavos -
                Math.trunc(Number(prevCf?.retained_earnings_centavos ?? 0))),
            ytd_gross_sales_centavos: updatedProfile.ytd_gross_sales_centavos,
            ytd_expenses_centavos: updatedProfile.ytd_expenses_centavos,
            ytd_net_income_centavos: updatedProfile.ytd_net_income_centavos,
            last_period_end:
              existingCf.last_period_end ??
              updatedProfile.last_closed_period ??
              deliverables.executive_report.period_end,
          };

          await upsertBusinessProfile(user.id, {
            business_name: updatedProfile.business_name,
            tin: updatedProfile.tin,
            industry: updatedProfile.industry,
            tax_regime: updatedProfile.tax_regime,
            pay_frequency: updatedProfile.pay_frequency,
            statutory_split_mode: updatedProfile.statutory_split_mode,
            brand_voice: updatedProfile.brand_voice,
            target_audience: updatedProfile.target_audience,
            primary_platform: updatedProfile.primary_platform,
            ytd_gross_sales_centavos: updatedProfile.ytd_gross_sales_centavos,
            ytd_expenses_centavos: updatedProfile.ytd_expenses_centavos,
            ytd_net_income_centavos: updatedProfile.ytd_net_income_centavos,
            cash_on_hand_centavos: updatedProfile.cash_on_hand_centavos + diffCash,
            bank_balance_centavos: updatedProfile.bank_balance_centavos + diffBank,
            ewallet_balance_centavos: updatedProfile.ewallet_balance_centavos + diffEwallet,
            ar_balance_centavos: updatedProfile.ar_balance_centavos + diffAr,
            ap_balance_centavos: updatedProfile.ap_balance_centavos + diffAp,
            carried_forward_balances: syncedCf,
          });
        }
      }

      await updateWorkspaceMetadata(user.id, workspaceId, {
        ...detail.workspace.metadata,
        tax_regime: taxRegime,
        bookkeeping_deliverables: deliverables,
      });

      return NextResponse.json({
        row: updatedRow,
        recalculated_summary: deliverables.executive_report,
        deliverables,
      });
    }

    if (parsed.data.table === 'bir_shield_items') {
      const birDeliverables = computeBirShieldDeliverables({
        businessName: profile?.business_name ?? 'Tingi MSME Business',
        tin: profile?.tin ?? null,
        taxRegime: profile?.tax_regime ?? 'VAT_12',
        ytdGrossSalesCentavos: profile?.ytd_gross_sales_centavos ?? 0,
        periodEnd: toManilaDateString(),
        items: detail.bir_shield_items ?? [],
        bookkeepingEntries: detail.bookkeeping_entries,
      });
      await updateWorkspaceMetadata(user.id, workspaceId, {
        ...detail.workspace.metadata,
        bir_shield_deliverables: birDeliverables,
      });
      return NextResponse.json({
        row: updatedRow,
        recalculated_summary: birDeliverables,
        bir_shield_deliverables: birDeliverables,
      });
    }

    if (parsed.data.table === 'legal_shield_items') {
      const legalDeliverables = computeLegalShieldDeliverables({
        complainantName: profile?.business_name ?? 'Tingi MSME Owner',
        items: detail.legal_shield_items ?? [],
      });
      await updateWorkspaceMetadata(user.id, workspaceId, {
        ...detail.workspace.metadata,
        legal_shield_deliverables: legalDeliverables,
      });
      return NextResponse.json({
        row: updatedRow,
        recalculated_summary: legalDeliverables,
        legal_shield_deliverables: legalDeliverables,
      });
    }

    if (parsed.data.table === 'presyo_bom_items') {
      const meta = detail.workspace.metadata as {
        primary_channel?: SalesChannelCode;
        active_marketplaces?: string[];
      };
      const presyoDeliverables = computePresyoDeliverables({
        businessName: profile?.business_name ?? 'Tingi MSME Seller',
        tin: profile?.tin ?? null,
        taxRegime: profile?.tax_regime ?? 'NON_VAT_8',
        ytdGrossSalesCentavos: profile?.ytd_gross_sales_centavos ?? 0,
        primaryChannel: meta?.primary_channel,
        activeMarketplaces: meta?.active_marketplaces,
        items: detail.presyo_bom_items ?? [],
      });
      await updateWorkspaceMetadata(user.id, workspaceId, {
        ...detail.workspace.metadata,
        presyo_deliverables: presyoDeliverables,
      });
      return NextResponse.json({
        row: updatedRow,
        recalculated_summary: presyoDeliverables,
        presyo_deliverables: presyoDeliverables,
      });
    }

    const grossRevenue = Number(
      (detail.workspace.metadata as { gross_revenue_centavos?: number }).gross_revenue_centavos ?? 0,
    );
    const recalculated_summary =
      detail.workspace.agent_code === 'accountant'
        ? computePnlSummary(detail.receipt_rows, grossRevenue, profile?.tax_regime ?? 'VAT_12')
        : { unresolved_dtr_count: detail.dtr_rows.filter((d) => d.needs_review).length };

    return NextResponse.json({ row: updatedRow, recalculated_summary });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
