import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type BookkeepingProfileDelta,
  type CreateBookkeepingEntryInput,
  ensureWorkspaceOwned,
  readArtifactBytes,
  requireAuthenticatedUser,
  saveBookkeepingEntries,
  saveBookkeepingRun,
} from '@/lib/bouncer/data-adapter';
import {
  attachMetadataFeesToEntries,
  computeMergedOpeningBalances,
  finalizeBookkeepingWorkspaceState,
  persistBankTransactionsBatch,
  resolveBookkeepingTarget,
} from '@/lib/bouncer/bookkeeping-run-service';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { verifyMagicBytes } from '@/lib/bouncer/magic-bytes';
import {
  getWorkspaceDetail,
  maskWorkspaceDetailIfWatermarked,
  toEngineBookkeepingEntry,
} from '@/lib/bouncer/workspace-repo';
import {
  computeBookkeepingDeliverables,
  markDuplicateBookkeepingEntries,
  matchBankTransactionsToBookkeeping,
} from '@/lib/engines/bookkeeping';
import { DOCUMENT_CATEGORY_CATALOG, type DocumentCategoryCode } from '@/lib/engines/bookkeeping-types';
import { MAX_BOOKKEEPING_CSV_ROWS, detectAndMapBookkeepingCsv } from '@/lib/engines/csv-mapper';

export const runtime = 'nodejs';

const DocumentCategoryEnum = z.enum(
  DOCUMENT_CATEGORY_CATALOG.map((c) => c.code) as [DocumentCategoryCode, ...DocumentCategoryCode[]],
);

const PreviewKaliwaanSchema = z.object({
  workspace_id: z.string().uuid().optional(),
  client_profile_id: z.string().uuid().nullable().optional(),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  checked_categories: z.array(DocumentCategoryEnum).min(1),
  items: z
    .array(
      z.object({
        artifact_id: z.string().uuid(),
        category: DocumentCategoryEnum,
      }),
    )
    .min(1)
    .max(30),
});

/**
 * P0-2: Law-1 Compliant 0-Credit Deterministic "90-Second Watermarked Kaliwaan Preview"
 * Strictly CSV-only deterministic math — ZERO Gemini calls and ZERO credit deduction until
 * the user unlocks via POST /api/workspaces/[id]/unlock.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await req.json().catch(() => null);
    const parsed = PreviewKaliwaanSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError(
        'BAD_REQUEST',
        parsed.error.issues[0]?.message ?? 'Invalid Kaliwaan preview payload.',
      );
    }

    const target = await resolveBookkeepingTarget(user.id, parsed.data.client_profile_id ?? null);
    const ws = await ensureWorkspaceOwned(
      user.id,
      parsed.data.workspace_id,
      'accountant',
      target.clientProfileId,
    );
    const detailBefore = await getWorkspaceDetail(user.id, ws.id);

    const loaded = await Promise.all(
      parsed.data.items.map(async (item) => ({
        ...(await readArtifactBytes(user.id, item.artifact_id)),
        category: item.category,
      })),
    );

    let requiredUnlockCredits = 0;
    const preDupEntries: Array<Parameters<typeof markDuplicateBookkeepingEntries>[1][number]> = [];
    const newBankLines: Array<{
      transaction_date: string;
      description: string;
      reference_no: string | null;
      debit_centavos: number;
      credit_centavos: number;
      running_balance_centavos: number | null;
    }> = [];

    for (const item of loaded) {
      if (item.artifact.mime_type !== 'text/csv') {
        throw new TingiApiError(
          'BAD_REQUEST',
          '0-Credit Kaliwaan Preview supports deterministic CSV files only. Receipt photos & PDFs require active sachet credits.',
        );
      }
      if (!verifyMagicBytes(item.bytes, 'text/csv')) {
        throw new TingiApiError(
          'INVALID_FILE_TYPE',
          `File "${item.artifact.original_filename}" failed CSV validation.`,
        );
      }
      const mapped = detectAndMapBookkeepingCsv({
        bytes: item.bytes,
        category: item.category,
        artifactId: item.artifact.id,
        taxRegime: target.tax_regime,
        referenceDate: parsed.data.period_end,
      });
      if (mapped.rowCount === 0) {
        throw new TingiApiError('BAD_REQUEST', `CSV "${item.artifact.original_filename}" has no data rows.`);
      }
      if (mapped.rowCount > MAX_BOOKKEEPING_CSV_ROWS) {
        throw new TingiApiError(
          'BATCH_LIMIT_EXCEEDED',
          `Max ${MAX_BOOKKEEPING_CSV_ROWS.toLocaleString('en-US')} CSV rows allowed per file.`,
        );
      }
      requiredUnlockCredits += Math.max(1, Math.ceil(mapped.rowCount / 100));
      preDupEntries.push(...mapped.entries);
      newBankLines.push(...mapped.bankLines);
    }

    const dupTagged = markDuplicateBookkeepingEntries(
      detailBefore.bookkeeping_entries,
      preDupEntries,
    ).map((e) => ({
      ...e,
      needs_review: Boolean(e.needs_review || e.math_mismatch || e.duplicate_suspect),
      include_in_books: e.duplicate_suspect ? false : e.include_in_books,
    }));

    const savedEntriesRaw = await saveBookkeepingEntries({
      userId: user.id,
      workspaceId: ws.id,
      jobId: null,
      entries: dupTagged as unknown as CreateBookkeepingEntryInput[],
    });

    const { marketplaceFeesByEntryId, clawbacksByEntryId, savedEntriesEngine } =
      attachMetadataFeesToEntries(
        savedEntriesRaw,
        dupTagged as Array<{
          source_artifact_id: string | null;
          document_number: string | null;
          gross_centavos: number;
          coa_code: string;
          marketplace_fee_centavos?: number;
          shipping_clawback_centavos?: number;
        }>,
        new Map<number, string>(),
        toEngineBookkeepingEntry as never,
      );

    const allEntriesForWs = [...detailBefore.bookkeeping_entries, ...savedEntriesEngine];
    const matchedBankLines = matchBankTransactionsToBookkeeping(
      newBankLines.map((r, i) => ({ id: `tmp-${i}`, ...r })),
      allEntriesForWs,
    );
    const savedBankTx = await persistBankTransactionsBatch({
      userId: user.id,
      workspaceId: ws.id,
      jobId: null,
      matchedBankLines,
    });
    const allBankTxForWs = [...detailBefore.bank_transactions, ...savedBankTx];

    const mergedOpeningBalances = computeMergedOpeningBalances({ detailBefore, target });
    const deliverables = computeBookkeepingDeliverables({
      entries: allEntriesForWs,
      bankTransactions: allBankTxForWs,
      taxRegime: target.tax_regime,
      periodStart: parsed.data.period_start,
      periodEnd: parsed.data.period_end,
      businessName: target.business_name,
      tin: target.tin,
      openingBalances: mergedOpeningBalances,
    });

    const profileDelta: BookkeepingProfileDelta = {
      period_gross_sales_centavos:
        deliverables.bir_tax_compliance.income_tax_summary.period_gross_sales_centavos,
      period_expenses_centavos: deliverables.executive_report.headline_metrics.total_expenses_centavos,
      period_net_income_centavos: deliverables.financial_statements.income_statement.net_income_centavos,
      ending_cash_on_hand_centavos: deliverables.profile_rollforward.cash_on_hand_centavos,
      ending_bank_balance_centavos: deliverables.profile_rollforward.bank_balance_centavos,
      ending_ewallet_balance_centavos: deliverables.profile_rollforward.ewallet_balance_centavos,
      ending_ar_balance_centavos: deliverables.profile_rollforward.ar_balance_centavos,
      ending_ap_balance_centavos: deliverables.profile_rollforward.ap_balance_centavos,
    };

    const savedRun = await saveBookkeepingRun({
      userId: user.id,
      workspaceId: ws.id,
      clientProfileId: target.clientProfileId,
      jobId: null,
      periodStart: deliverables.executive_report.period_start,
      periodEnd: deliverables.executive_report.period_end,
      periodLabel: deliverables.executive_report.period_label,
      taxRegime: target.tax_regime,
      checkedCategories: parsed.data.checked_categories,
      openingBalances: mergedOpeningBalances,
      deliverables,
      profileDelta,
    });

    await finalizeBookkeepingWorkspaceState({
      userId: user.id,
      workspaceId: ws.id,
      target,
      detailBefore,
      savedRunId: savedRun.id,
      checkedCategories: parsed.data.checked_categories,
      mergedOpeningBalances,
      deliverables,
      newFeesByEntryId: marketplaceFeesByEntryId,
      newClawbacksByEntryId: clawbacksByEntryId,
      applyRollforward: false,
      extraMetadata: {
        watermark_locked: true,
        watermark_unlock_credits: requiredUnlockCredits,
      },
    });

    const maskedDetail = maskWorkspaceDetailIfWatermarked(await getWorkspaceDetail(user.id, ws.id));

    return NextResponse.json({
      workspace_id: ws.id,
      run_id: savedRun.id,
      watermark_locked: true,
      watermark_unlock_credits: requiredUnlockCredits,
      credits_reserved: 0,
      credits_committed: 0,
      credits_refunded: 0,
      entries: maskedDetail.bookkeeping_entries,
      bank_transactions: maskedDetail.bank_transactions,
      deliverables: maskedDetail.bookkeeping_runs[0]?.deliverables ?? deliverables,
    });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
