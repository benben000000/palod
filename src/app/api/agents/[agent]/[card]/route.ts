import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withCreditBouncer } from '@/lib/bouncer/credit-bouncer';
import {
  attachMetadataFeesToEntries,
  computeMergedOpeningBalances,
  finalizeBookkeepingWorkspaceState,
  persistBankTransactionsBatch,
  resolveBookkeepingTarget,
} from '@/lib/bouncer/bookkeeping-run-service';
import {
  type AgentCode,
  type BankTransactionRecord,
  type BookkeepingProfileDelta,
  type CreateBookkeepingEntryInput,
  attachArtifactsToJob,
  ensureWorkspaceOwned,
  getSandboxDb,
  readArtifactBytes,
  requireAuthenticatedUser,
  requireBusinessProfile,
  saveBookkeepingEntries,
  saveBookkeepingRun,
} from '@/lib/bouncer/data-adapter';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { inspectPdfServer, verifyMagicBytes } from '@/lib/bouncer/magic-bytes';
import {
  getWorkspaceDetail,
  toEngineBookkeepingEntry,
  updateWorkspaceMetadata,
} from '@/lib/bouncer/workspace-repo';
import {
  saveBirShieldItems,
  saveLegalShieldItems,
  savePayrollProRun,
  savePresyoBomItems,
  upsertEmployeeRosterBatch,
} from '@/lib/bouncer/four-desk-adapter';
import {
  extractBankStatementArtifact,
  extractBirShieldArtifact,
  extractBookkeepingArtifact,
  extractDtrArtifact,
  extractLegalShieldArtifact,
  extractPresyoBomArtifact,
  extractReceiptArtifact,
  generatePnlInsights,
  generateSocmed30DayCalendar,
  generateSocmedPromoHooks,
  generateSocmedSevenDayPosts,
} from '@/lib/ai/gemini-client';
import { runWithBoundedConcurrency } from '@/lib/ai/prompt-sanitizer';
import {
  computeBirShieldDeliverables,
  type BirShieldItemInput,
} from '@/lib/engines/bir-shield';
import {
  computeBookkeepingDeliverables,
  markDuplicateBookkeepingEntries,
  matchBankTransactionsToBookkeeping,
  validateBookkeepingEntryMath,
} from '@/lib/engines/bookkeeping';
import {
  type BookkeepingDeliverables,
  type BookkeepingEntryInput,
  type BookkeepingEntryRecord,
  type BookkeepingProfileRollforward,
  CHART_OF_ACCOUNTS,
  type CoaCode,
  DOCUMENT_CATEGORY_CATALOG,
  DOCUMENT_CATEGORY_MAP,
  type DocumentCategoryCode,
  type EntryProvenance,
  type FlowDirection,
  type Ra11976DocClass,
} from '@/lib/engines/bookkeeping-types';
import {
  MAX_BOOKKEEPING_CSV_ROWS,
  detectAndMapBookkeepingCsv,
  parseCsvLines,
} from '@/lib/engines/csv-mapper';
import {
  computeLegalShieldDeliverables,
  type LegalShieldInputItem,
} from '@/lib/engines/legal-shield';
import {
  computePayrollProRun,
  computePhilippinesPayroll,
  parseShiftMinutes,
  type PayrollProDtrDay,
  type PayrollProEmployeeInput,
} from '@/lib/engines/ph-payroll';
import {
  computePresyoDeliverables,
  type PresyoBomInputItem,
  type SalesChannelCode,
} from '@/lib/engines/presyo-costing';
import {
  buildBirShieldSampleItems,
  buildLegalShieldSampleItems,
  buildPayrollProSamplePayload,
  buildPresyoSampleItems,
} from '@/lib/samples/four-desk-samples';
import {
  classifyRa11976Document,
  computePnlSummary,
  markDuplicateReceipts,
  matchBankTransactionsToReceipts,
  type TaxRegime,
  validateReceiptMath,
} from '@/lib/engines/vat-pnl';
import { isSandboxMode } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { toManilaDateString } from '@/lib/time';

export const runtime = 'nodejs';
export const maxDuration = 60;

type StrictBookkeepingEntryInput = BookkeepingEntryInput & {
  source_artifact_id: string | null;
  flow_direction: FlowDirection;
  ra11976_doc_class: Ra11976DocClass;
  withholding_tax_centavos: number;
  marketplace_fee_centavos?: number;
  shipping_clawback_centavos?: number;
  provenance: EntryProvenance;
  is_informal_cash: boolean;
  confidence_score: number;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  needs_review: boolean;
  include_in_books: boolean;
  notes?: string | null;
};

async function persistReceiptRows(
  userId: string,
  workspaceId: string,
  jobId: string,
  rows: Array<{
    artifact_id: string | null;
    merchant_name: string;
    tin: string | null;
    or_si_number: string | null;
    transaction_date: string;
    bir_category: string;
    vat_classification: 'VATABLE' | 'VAT_EXEMPT' | 'ZERO_RATED' | 'NON_VAT_RECEIPT';
    gross_centavos: number;
    vatable_sales_centavos: number;
    vat_amount_centavos: number;
    vat_exempt_centavos: number;
    zero_rated_centavos: number;
    confidence_score: number;
    needs_review: boolean;
    math_mismatch: boolean;
    duplicate_suspect: boolean;
    include_in_pnl: boolean;
  }>,
) {
  if (rows.length === 0) return [];
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const inserted = [];
    for (const r of rows) {
      const res = await db.query(
        `INSERT INTO public.receipt_rows (
          user_id, workspace_id, job_id, artifact_id, merchant_name, tin, or_si_number,
          transaction_date, bir_category, vat_classification, gross_centavos,
          vatable_sales_centavos, vat_amount_centavos, vat_exempt_centavos, zero_rated_centavos,
          confidence_score, needs_review, math_mismatch, duplicate_suspect, include_in_pnl
        ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8::date,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        RETURNING *`,
        [
          userId, workspaceId, jobId, r.artifact_id, r.merchant_name, r.tin, r.or_si_number,
          r.transaction_date, r.bir_category, r.vat_classification, r.gross_centavos,
          r.vatable_sales_centavos, r.vat_amount_centavos, r.vat_exempt_centavos, r.zero_rated_centavos,
          r.confidence_score, r.needs_review, r.math_mismatch, r.duplicate_suspect, r.include_in_pnl,
        ],
      );
      inserted.push(res.rows[0]);
    }
    return inserted;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('receipt_rows')
    .insert(rows.map((r) => ({ user_id: userId, workspace_id: workspaceId, job_id: jobId, ...r })))
    .select('*');
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ agent: string; card: string }> },
) {
  try {
    const { agent, card } = await context.params;
    const validAgents: AgentCode[] = ['accountant', 'socmed', 'payroll', 'legal'];
    if (!validAgents.includes(agent as AgentCode)) {
      throw new TingiApiError('BAD_REQUEST', `Unknown agent: ${agent}`);
    }
    const agentCode = agent as AgentCode;
    const user = await requireAuthenticatedUser();
    const profile = await requireBusinessProfile(user.id);
    const idempotencyKey = req.headers.get('idempotency-key') ?? '';
    const body = await req.json();

    // =========================================================================
    // 0. AiAccountant50 — Unified Bookkeeping Agent: run-bookkeeping
    // =========================================================================
    if (agentCode === 'accountant' && card === 'run-bookkeeping') {
      const DocumentCategoryEnum = z.enum(
        DOCUMENT_CATEGORY_CATALOG.map((c) => c.code) as [
          DocumentCategoryCode,
          ...DocumentCategoryCode[],
        ],
      );
      const RunBookkeepingSchema = z.object({
        workspace_id: z.string().uuid().optional(),
        client_profile_id: z.string().uuid().nullable().optional(),
        period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        checked_categories: z.array(DocumentCategoryEnum).min(1),
        opening_balances: z
          .object({
            cash_on_hand_centavos: z.number().int().optional(),
            bank_balance_centavos: z.number().int().optional(),
            ewallet_balance_centavos: z.number().int().optional(),
            ar_balance_centavos: z.number().int().optional(),
            ap_balance_centavos: z.number().int().optional(),
            inventory_centavos: z.number().int().optional(),
            property_equipment_centavos: z.number().int().optional(),
            accumulated_depreciation_centavos: z.number().int().optional(),
            owners_capital_centavos: z.number().int().optional(),
            retained_earnings_centavos: z.number().int().optional(),
            prior_ytd_gross_sales_centavos: z.number().int().nonnegative().optional(),
            prior_ytd_expenses_centavos: z.number().int().nonnegative().optional(),
            prior_ytd_net_income_centavos: z.number().int().optional(),
          })
          .optional(),
        items: z
          .array(
            z.object({
              artifact_id: z.string().uuid(),
              category: DocumentCategoryEnum,
            }),
          )
          .min(1),
      });

      const parsed = RunBookkeepingSchema.safeParse(body);
      if (!parsed.success) {
        throw new TingiApiError(
          'BAD_REQUEST',
          parsed.error.issues[0]?.message ?? 'Invalid run-bookkeeping payload.',
        );
      }
      if (parsed.data.items.length > 30) {
        throw new TingiApiError(
          'BATCH_LIMIT_EXCEEDED',
          'Maximum 30 files allowed per bookkeeping batch.',
        );
      }

      const target = await resolveBookkeepingTarget(
        user.id,
        parsed.data.client_profile_id ?? null,
      );
      const ws = await ensureWorkspaceOwned(
        user.id,
        parsed.data.workspace_id,
        'accountant',
        target.clientProfileId,
      );
      const loaded = await Promise.all(
        parsed.data.items.map(async (item) => {
          const loadedFile = await readArtifactBytes(user.id, item.artifact_id);
          return {
            ...loadedFile,
            category: item.category,
          };
        }),
      );

      let totalPdfPages = 0;
      let totalCredits = 0;
      const preparedItems: Array<{
        artifact: (typeof loaded)[number]['artifact'];
        bytes: Uint8Array;
        category: DocumentCategoryCode;
        units: number;
        csvMapped?: ReturnType<typeof detectAndMapBookkeepingCsv>;
      }> = [];

      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError(
            'INVALID_FILE_TYPE',
            `File "${item.artifact.original_filename}" failed magic-byte validation.`,
          );
        }

        if (item.artifact.mime_type === 'application/pdf') {
          const pages = await inspectPdfServer(item.bytes);
          totalPdfPages += pages;
          if (totalPdfPages > 15) {
            throw new TingiApiError(
              'BATCH_LIMIT_EXCEEDED',
              'Maximum 15 PDF pages allowed per run.',
            );
          }
          totalCredits += pages;
          preparedItems.push({ ...item, units: pages });
        } else if (item.artifact.mime_type === 'text/csv') {
          const csvMapped = detectAndMapBookkeepingCsv({
            bytes: item.bytes,
            category: item.category,
            artifactId: item.artifact.id,
            taxRegime: target.tax_regime,
            referenceDate: parsed.data.period_end,
          });
          if (csvMapped.rowCount > MAX_BOOKKEEPING_CSV_ROWS) {
            throw new TingiApiError(
              'BATCH_LIMIT_EXCEEDED',
              `Max ${MAX_BOOKKEEPING_CSV_ROWS.toLocaleString('en-US')} CSV rows allowed per file.`,
            );
          }
          const units = Math.max(1, Math.ceil(csvMapped.rowCount / 100));
          totalCredits += units;
          preparedItems.push({ ...item, units, csvMapped });
        } else {
          totalCredits += 1;
          preparedItems.push({ ...item, units: 1 });
        }
      }

      interface RunBookkeepingPayload {
        run_id: string | null;
        entries: BookkeepingEntryRecord[];
        bank_transactions: BankTransactionRecord[];
        deliverables: BookkeepingDeliverables | null;
        profile_rollforward: BookkeepingProfileRollforward | null;
      }

      const bounced = await withCreditBouncer<RunBookkeepingPayload>({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'accountant',
        actionCard: 'run-bookkeeping',
        requiredCredits: totalCredits,
        idempotencyKey,
        onIdempotentReplay: async () => {
          const detail = await getWorkspaceDetail(user.id, ws.id);
          const latestRun = detail.bookkeeping_runs[0] ?? null;
          return {
            run_id: latestRun?.id ?? null,
            entries: detail.bookkeeping_entries,
            bank_transactions: detail.bank_transactions,
            deliverables: latestRun?.deliverables ?? null,
            profile_rollforward: latestRun?.deliverables?.profile_rollforward ?? null,
          };
        },
        execute: async (jobId) => {
          await attachArtifactsToJob(
            parsed.data.items.map((i) => i.artifact_id),
            jobId,
          );
          const detailBefore = await getWorkspaceDetail(user.id, ws.id);

          type ItemProcessOutcome = {
            failedUnits: number;
            failedReason: string | null;
            entries: StrictBookkeepingEntryInput[];
            bankLines: Array<{
              transaction_date: string;
              description: string;
              reference_no: string | null;
              debit_centavos: number;
              credit_centavos: number;
              running_balance_centavos: number | null;
            }>;
          };

          const outcomes = await runWithBoundedConcurrency(
            preparedItems,
            3,
            async (item): Promise<ItemProcessOutcome> => {
              if (item.artifact.mime_type === 'text/csv') {
                const csvMapped = item.csvMapped;
                if (!csvMapped || csvMapped.rowCount === 0) {
                  return {
                    failedUnits: item.units,
                    failedReason: `Empty CSV file: ${item.artifact.original_filename}`,
                    entries: [],
                    bankLines: [],
                  };
                }
                return {
                  failedUnits: 0,
                  failedReason: null,
                  entries: csvMapped.entries,
                  bankLines: csvMapped.bankLines,
                };
              }

              const extracted = await extractBookkeepingArtifact({
                artifact: item.artifact,
                bytes: item.bytes,
                category: item.category,
                taxRegime: target.tax_regime,
                referenceDate: parsed.data.period_end,
              });

              if (
                extracted.raw_unreadable_reason ||
                (extracted.entries.length === 0 && extracted.bank_lines.length === 0)
              ) {
                return {
                  failedUnits: item.units,
                  failedReason:
                    extracted.raw_unreadable_reason ??
                    `Unreadable document: ${item.artifact.original_filename}`,
                  entries: [],
                  bankLines: [],
                };
              }

              const normalizedEntries = extracted.entries.map((entry) => {
                const { math_mismatch } = validateBookkeepingEntryMath(entry);
                const ra11976 = classifyRa11976Document(
                  item.category,
                  entry.document_number,
                  entry.ra11976_doc_class,
                );
                const coaCode: CoaCode = CHART_OF_ACCOUNTS[entry.coa_code]
                  ? entry.coa_code
                  : DOCUMENT_CATEGORY_MAP[item.category].default_coa_code;
                return {
                  source_artifact_id: item.artifact.id,
                  document_category: item.category,
                  flow_direction: extracted.flow_direction,
                  ra11976_doc_class: ra11976.ra11976_doc_class,
                  merchant_or_counterparty: entry.merchant_or_counterparty,
                  tin: entry.tin,
                  document_number: entry.document_number,
                  transaction_date: entry.transaction_date,
                  coa_code: coaCode,
                  payment_channel: entry.payment_channel,
                  gross_centavos: entry.gross_centavos,
                  vatable_sales_centavos: entry.vatable_sales_centavos,
                  vat_amount_centavos: entry.vat_amount_centavos,
                  vat_exempt_centavos: entry.vat_exempt_centavos,
                  zero_rated_centavos: entry.zero_rated_centavos,
                  withholding_tax_centavos: entry.withholding_tax_centavos ?? 0,
                  marketplace_fee_centavos: entry.marketplace_fee_centavos ?? 0,
                  shipping_clawback_centavos: 0,
                  provenance: 'OCR_VERIFIED' as EntryProvenance,
                  is_informal_cash: false,
                  confidence_score: entry.confidence_score,
                  math_mismatch,
                  duplicate_suspect: false,
                  needs_review: entry.confidence_score < 0.8 || math_mismatch,
                  include_in_books: true,
                  notes: entry.notes ?? null,
                };
              });

              return {
                failedUnits: 0,
                failedReason: null,
                entries: normalizedEntries,
                bankLines: extracted.bank_lines,
              };
            },
          );

          const refundCredits = outcomes.reduce((sum, o) => sum + o.failedUnits, 0);
          const failedReasons = outcomes
            .map((o) => o.failedReason)
            .filter((r): r is string => Boolean(r));
          const preDupEntries = outcomes.flatMap((o) => o.entries);
          const newBankLines = outcomes.flatMap((o) => o.bankLines);

          if (
            refundCredits >= totalCredits ||
            (preDupEntries.length === 0 && newBankLines.length === 0)
          ) {
            return {
              payload: {
                run_id: null,
                entries: [],
                bank_transactions: [],
                deliverables: null,
                profile_rollforward: null,
              },
              refundCredits: totalCredits,
              partialReason:
                failedReasons.join('; ') || 'All uploaded documents were unreadable.',
            };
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
            jobId,
            entries: dupTagged as CreateBookkeepingEntryInput[],
          });

          const idByEntryIndex = new Map<number, string>();
          if (jobId) {
            if (isSandboxMode()) {
              const db = await getSandboxDb();
              const idxRes = await db.query<{ id: string; entry_index: number }>(
                `SELECT id, entry_index FROM public.bookkeeping_entries
                 WHERE user_id = $1::uuid AND job_id = $2::uuid
                 ORDER BY entry_index ASC`,
                [user.id, jobId],
              );
              for (const r of idxRes.rows) {
                idByEntryIndex.set(Number(r.entry_index), String(r.id));
              }
            } else {
              const supabase = await createSupabaseServerClient();
              const { data: idxRows } = await supabase
                .from('bookkeeping_entries')
                .select('id, entry_index')
                .eq('user_id', user.id)
                .eq('job_id', jobId)
                .order('entry_index', { ascending: true });
              for (const r of (idxRows ?? []) as Array<{ id: string; entry_index: number }>) {
                idByEntryIndex.set(Number(r.entry_index), String(r.id));
              }
            }
          }

          const { marketplaceFeesByEntryId, clawbacksByEntryId, savedEntriesEngine } =
            attachMetadataFeesToEntries(
              savedEntriesRaw,
              dupTagged,
              idByEntryIndex,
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
            jobId,
            matchedBankLines,
          });
          const allBankTxForWs = [...detailBefore.bank_transactions, ...savedBankTx];

          const mergedOpeningBalances = computeMergedOpeningBalances({
            detailBefore,
            target,
            reqOb: parsed.data.opening_balances,
          });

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

          const savedRun = await saveBookkeepingRun({
            userId: user.id,
            workspaceId: ws.id,
            clientProfileId: target.clientProfileId,
            jobId,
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
            applyRollforward: true,
            extraMetadata: {
              watermark_locked: false,
            },
          });

          return {
            payload: {
              run_id: savedRun.id,
              entries: savedEntriesEngine,
              bank_transactions: savedBankTx,
              deliverables,
              profile_rollforward: deliverables.profile_rollforward,
            },
            refundCredits: refundCredits > 0 ? refundCredits : undefined,
            partialReason:
              refundCredits > 0
                ? `${refundCredits} credit(s) refunded for unreadable document(s)`
                : undefined,
          };
        },
      });

      return NextResponse.json({
        ...bounced,
        run_id: bounced.data.run_id,
        entries: bounced.data.entries,
        rows: bounced.data.entries,
        bank_transactions: bounced.data.bank_transactions,
        deliverables: bounced.data.deliverables,
        profile_rollforward: bounced.data.profile_rollforward,
      });
    }

    // =========================================================================
    // 1. AiAccountant50 — Card 1: scan-receipts (1 cr / image or PDF page)
    // =========================================================================
    if (agentCode === 'accountant' && card === 'scan-receipts') {
      const schema = z.object({ workspace_id: z.string().uuid().optional(), artifact_ids: z.array(z.string().uuid()).min(1).max(20) });
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid scan-receipts payload.');

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'accountant');
      const loaded = await Promise.all(parsed.data.artifact_ids.map((id) => readArtifactBytes(user.id, id)));

      let totalCredits = 0;
      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError('INVALID_FILE_TYPE', `File "${item.artifact.original_filename}" failed magic-byte validation.`);
        }
        const units = item.artifact.mime_type === 'application/pdf' ? await inspectPdfServer(item.bytes) : 1;
        totalCredits += units;
      }
      if (totalCredits > 20) throw new TingiApiError('BATCH_LIMIT_EXCEEDED', 'Maximum 20 receipt pages/images per run.');

      const detailBefore = await getWorkspaceDetail(user.id, ws.id);

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'accountant',
        actionCard: 'scan-receipts',
        requiredCredits: totalCredits,
        idempotencyKey,
        onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).receipt_rows,
        execute: async (jobId) => {
          await attachArtifactsToJob(parsed.data.artifact_ids, jobId);
          const extracted = await runWithBoundedConcurrency(loaded, 3, async (item) => {
            const out = await extractReceiptArtifact(item.artifact, item.bytes);
            return { item, out };
          });

          const failedItems = extracted.filter((x) => Boolean(x.out.raw_unreadable_reason));
          const validItems = extracted.filter((x) => !x.out.raw_unreadable_reason);

          const preDup = validItems.map(({ item, out }) => {
            const { math_mismatch } = validateReceiptMath(out);
            return {
              artifact_id: item.artifact.id,
              merchant_name: out.merchant_name,
              tin: out.tin,
              or_si_number: out.or_si_number,
              transaction_date: out.transaction_date,
              bir_category: out.bir_category,
              vat_classification: out.vat_classification,
              gross_centavos: out.gross_centavos,
              vatable_sales_centavos: out.vatable_sales_centavos,
              vat_amount_centavos: out.vat_amount_centavos,
              vat_exempt_centavos: out.vat_exempt_centavos,
              zero_rated_centavos: out.zero_rated_centavos,
              confidence_score: out.confidence_score,
              needs_review: out.confidence_score < 0.8 || math_mismatch,
              math_mismatch,
            };
          });

          const dupTagged = markDuplicateReceipts(detailBefore.receipt_rows, preDup);
          const saved = await persistReceiptRows(user.id, ws.id, jobId, dupTagged);

          return {
            payload: saved,
            refundCredits: failedItems.length,
            partialReason: failedItems.length > 0 ? `${failedItems.length} unreadable receipt(s) refunded` : undefined,
          };
        },
      });

      return NextResponse.json({ ...bounced, rows: bounced.data });
    }

    // =========================================================================
    // 2. AiAccountant50 — Card 2: reconcile-ledger (2 cr/PDF pg or 1 cr/100 CSV rows)
    // =========================================================================
    if (agentCode === 'accountant' && card === 'reconcile-ledger') {
      const schema = z.object({ workspace_id: z.string().uuid().optional(), artifact_ids: z.array(z.string().uuid()).min(1).max(5) });
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid reconcile-ledger payload.');

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'accountant');
      const loaded = await Promise.all(parsed.data.artifact_ids.map((id) => readArtifactBytes(user.id, id)));

      let requiredCredits = 0;
      const csvParsedRows: Array<{
        transaction_date: string;
        description: string;
        reference_no: string | null;
        debit_centavos: number;
        credit_centavos: number;
        running_balance_centavos: number | null;
      }> = [];

      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError('INVALID_FILE_TYPE', `File "${item.artifact.original_filename}" failed magic-byte validation.`);
        }
        if (item.artifact.mime_type === 'text/csv') {
          const lines = parseCsvLines(Buffer.from(item.bytes).toString('utf8'));
          const dataRows = lines.slice(1);
          if (dataRows.length > MAX_BOOKKEEPING_CSV_ROWS) {
            throw new TingiApiError(
              'BATCH_LIMIT_EXCEEDED',
              `Max ${MAX_BOOKKEEPING_CSV_ROWS.toLocaleString('en-US')} CSV rows allowed.`,
            );
          }
          requiredCredits += Math.max(1, Math.ceil(dataRows.length / 100));
          for (const cols of dataRows) {
            csvParsedRows.push({
              transaction_date: cols[0] || toManilaDateString(),
              description: cols[1] || 'CSV Bank Entry',
              reference_no: cols[2] || null,
              debit_centavos: Math.round(Number(cols[3] || 0) * 100),
              credit_centavos: Math.round(Number(cols[4] || 0) * 100),
              running_balance_centavos: cols[5] ? Math.round(Number(cols[5]) * 100) : null,
            });
          }
        } else {
          const pages = item.artifact.mime_type === 'application/pdf' ? await inspectPdfServer(item.bytes) : 1;
          if (pages > 15) throw new TingiApiError('BATCH_LIMIT_EXCEEDED', 'Max 15 PDF pages allowed.');
          requiredCredits += pages * 2;
        }
      }

      const detailBefore = await getWorkspaceDetail(user.id, ws.id);

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'accountant',
        actionCard: 'reconcile-ledger',
        requiredCredits,
        idempotencyKey,
        onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).bank_transactions,
        execute: async (jobId) => {
          await attachArtifactsToJob(parsed.data.artifact_ids, jobId);
          const nonCsv = loaded.filter((l) => l.artifact.mime_type !== 'text/csv');
          const extracted = await runWithBoundedConcurrency(nonCsv, 3, (item) =>
            extractBankStatementArtifact(item.artifact, item.bytes),
          );
          const allBankLines = [...csvParsedRows, ...extracted.flatMap((e) => e.rows)].map((r, i) => ({
            id: `tmp-${i}`,
            ...r,
          }));
          const matched = matchBankTransactionsToReceipts(allBankLines, detailBefore.receipt_rows);

          if (isSandboxMode()) {
            const db = await getSandboxDb();
            const saved = [];
            for (const tx of matched) {
              const res = await db.query(
                `INSERT INTO public.bank_transactions (
                  user_id, workspace_id, job_id, transaction_date, description, reference_no,
                  debit_centavos, credit_centavos, running_balance_centavos, match_status, matched_receipt_id
                ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::date,$5,$6,$7,$8,$9,$10,$11::uuid) RETURNING *`,
                [
                  user.id, ws.id, jobId, tx.transaction_date, tx.description, tx.reference_no,
                  tx.debit_centavos, tx.credit_centavos, tx.running_balance_centavos, tx.match_status, tx.matched_receipt_id,
                ],
              );
              saved.push(res.rows[0]);
            }
            return { payload: saved };
          }

          const supabase = await createSupabaseServerClient();
          const { data, error } = await supabase
            .from('bank_transactions')
            .insert(
              matched.map((tx) => ({
                user_id: user.id,
                workspace_id: ws.id,
                job_id: jobId,
                transaction_date: tx.transaction_date,
                description: tx.description,
                reference_no: tx.reference_no,
                debit_centavos: tx.debit_centavos,
                credit_centavos: tx.credit_centavos,
                running_balance_centavos: tx.running_balance_centavos,
                match_status: tx.match_status,
                matched_receipt_id: tx.matched_receipt_id,
              })),
            )
            .select('*');
          if (error) throw new Error(error.message);
          return { payload: data ?? [] };
        },
      });

      return NextResponse.json({ ...bounced, rows: bounced.data });
    }

    // =========================================================================
    // 3. AiAccountant50 — Card 3: generate-pnl (5 cr / run)
    // =========================================================================
    if (agentCode === 'accountant' && card === 'generate-pnl') {
      const schema = z.object({
        workspace_id: z.string().uuid().optional(),
        gross_revenue_centavos: z.number().int().nonnegative(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid generate-pnl payload.');

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'accountant');
      const detail = await getWorkspaceDetail(user.id, ws.id);

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'accountant',
        actionCard: 'generate-pnl',
        requiredCredits: 5,
        idempotencyKey,
        onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).workspace.metadata,
        execute: async () => {
          const pnl = computePnlSummary(detail.receipt_rows, parsed.data.gross_revenue_centavos, profile.tax_regime);
          const insights = await generatePnlInsights(pnl, profile);
          const meta = {
            ...detail.workspace.metadata,
            gross_revenue_centavos: parsed.data.gross_revenue_centavos,
            pnl_summary: pnl,
            pnl_insights: insights,
          };

          if (isSandboxMode()) {
            const db = await getSandboxDb();
            await db.query(`UPDATE public.workspace_sessions SET metadata = $1::jsonb, updated_at = NOW() WHERE id = $2::uuid`, [
              JSON.stringify(meta),
              ws.id,
            ]);
          } else {
            const supabase = await createSupabaseServerClient();
            await supabase
              .from('workspace_sessions')
              .update({ metadata: meta, updated_at: new Date().toISOString() })
              .eq('id', ws.id);
          }

          return { payload: { pnl_summary: pnl, pnl_insights: insights } };
        },
      });

      return NextResponse.json({ ...bounced, summary: bounced.data });
    }

    // =========================================================================
    // 4–6. AiSocMed50 — Cards 1..3
    // =========================================================================
    if (agentCode === 'socmed') {
      if (card === 'product-7day-posts') {
        const schema = z.object({
          workspace_id: z.string().uuid().optional(),
          artifact_ids: z.array(z.string().uuid()).max(5).default([]),
          product_name: z.string().trim().min(1).max(160),
          price_php: z.string().max(40).optional(),
          promo_note: z.string().max(500).optional(),
        });
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid product-7day-posts payload.');

        const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'socmed');
        const loaded = await Promise.all(parsed.data.artifact_ids.map((id) => readArtifactBytes(user.id, id)));
        for (const item of loaded) {
          if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
            throw new TingiApiError('INVALID_FILE_TYPE', `Invalid product image: ${item.artifact.original_filename}`);
          }
        }

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: ws.id,
          agentCode: 'socmed',
          actionCard: 'product-7day-posts',
          requiredCredits: 5,
          idempotencyKey,
          onIdempotentReplay: async () => ({
            visual_product_summary: 'Replayed 7-day campaign',
            rows: (await getWorkspaceDetail(user.id, ws.id)).socmed_outputs,
          }),
          execute: async (jobId) => {
            await attachArtifactsToJob(parsed.data.artifact_ids, jobId);
            const result = await generateSocmedSevenDayPosts({
              profile,
              productName: parsed.data.product_name,
              pricePhp: parsed.data.price_php,
              promoNote: parsed.data.promo_note,
              images: loaded.map((l) => ({ bytes: l.bytes, mimeType: l.artifact.mime_type })),
            });
            const saved = await insertSocmedRows(
              user.id,
              ws.id,
              jobId,
              'product-7day-posts',
              result.posts.map((p) => ({ ...p, scheduled_date: null })),
            );
            return { payload: { visual_product_summary: result.visual_product_summary, rows: saved } };
          },
        });
        return NextResponse.json({ ...bounced, rows: bounced.data.rows, summary: bounced.data });
      }

      if (card === 'promo-ad-hooks') {
        const schema = z.object({
          workspace_id: z.string().uuid().optional(),
          promo_mechanic: z.string().trim().min(1).max(160),
          product_brief: z.string().max(500).default('Best-selling MSME product'),
        });
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid promo-ad-hooks payload.');
        const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'socmed');

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: ws.id,
          agentCode: 'socmed',
          actionCard: 'promo-ad-hooks',
          requiredCredits: 2,
          idempotencyKey,
          onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).socmed_outputs,
          execute: async (jobId) => {
            const res = await generateSocmedPromoHooks({
              profile,
              promoMechanic: parsed.data.promo_mechanic,
              productBrief: parsed.data.product_brief,
            });
            const saved = await insertSocmedRows(
              user.id,
              ws.id,
              jobId,
              'promo-ad-hooks',
              res.variations.map((v) => ({ ...v, scheduled_date: null })),
            );
            return { payload: saved };
          },
        });
        return NextResponse.json({ ...bounced, rows: bounced.data });
      }

      if (card === 'campaign-30day-calendar') {
        const schema = z.object({
          workspace_id: z.string().uuid().optional(),
          start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(toManilaDateString()),
          campaign_goal: z.string().max(300).optional(),
        });
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid campaign-30day-calendar payload.');
        const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'socmed');

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: ws.id,
          agentCode: 'socmed',
          actionCard: 'campaign-30day-calendar',
          requiredCredits: 2,
          idempotencyKey,
          onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).socmed_outputs,
          execute: async (jobId) => {
            const res = await generateSocmed30DayCalendar({
              profile,
              startDate: parsed.data.start_date,
              campaignGoal: parsed.data.campaign_goal,
            });
            const saved = await insertSocmedRows(user.id, ws.id, jobId, 'campaign-30day-calendar', res.calendar);
            return { payload: saved };
          },
        });
        return NextResponse.json({ ...bounced, rows: bounced.data });
      }
    }

    // =========================================================================
    // 7–9. AiPayroll50 — Cards 1..3
    // =========================================================================
    if (agentCode === 'payroll') {
      if (card === 'scan-dtr') {
        const schema = z.object({ workspace_id: z.string().uuid().optional(), artifact_ids: z.array(z.string().uuid()).min(1).max(15) });
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid scan-dtr payload.');

        const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'payroll');
        const loaded = await Promise.all(parsed.data.artifact_ids.map((id) => readArtifactBytes(user.id, id)));

        let requiredCredits = 0;
        for (const item of loaded) {
          if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
            throw new TingiApiError('INVALID_FILE_TYPE', `Invalid DTR file: ${item.artifact.original_filename}`);
          }
          if (item.artifact.mime_type === 'text/csv') {
            const lines = parseCsvLines(Buffer.from(item.bytes).toString('utf8')).slice(1);
            if (lines.length > MAX_BOOKKEEPING_CSV_ROWS) {
              throw new TingiApiError(
                'BATCH_LIMIT_EXCEEDED',
                `Max ${MAX_BOOKKEEPING_CSV_ROWS.toLocaleString('en-US')} CSV rows.`,
              );
            }
            requiredCredits += Math.max(1, Math.ceil(lines.length / 100));
          } else {
            const pages = item.artifact.mime_type === 'application/pdf' ? await inspectPdfServer(item.bytes) : 1;
            if (pages > 15) throw new TingiApiError('BATCH_LIMIT_EXCEEDED', 'Max 15 DTR pages per run.');
            requiredCredits += pages * 2;
          }
        }

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: ws.id,
          agentCode: 'payroll',
          actionCard: 'scan-dtr',
          requiredCredits,
          idempotencyKey,
          onIdempotentReplay: async () => (await getWorkspaceDetail(user.id, ws.id)).dtr_rows,
          execute: async (jobId) => {
            await attachArtifactsToJob(parsed.data.artifact_ids, jobId);
            const extracted = await runWithBoundedConcurrency(loaded, 3, (item) =>
              extractDtrArtifact(item.artifact, item.bytes),
            );
            const rawEntries = extracted.flatMap((e) => e.entries);
            const computedEntries = rawEntries.map((e) => ({
              ...e,
              ...parseShiftMinutes(e.time_in, e.time_out, e.break_minutes),
            }));

            if (isSandboxMode()) {
              const db = await getSandboxDb();
              const saved = [];
              for (const row of computedEntries) {
                const res = await db.query(
                  `INSERT INTO public.dtr_rows (
                    user_id, workspace_id, job_id, employee_name_raw, work_date, time_in, time_out,
                    break_minutes, day_type, worked_minutes, night_diff_minutes, overtime_minutes,
                    late_minutes, confidence_score, needs_review, review_reason
                  ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5::date,$6::time,$7::time,$8,$9,$10,$11,$12,$13,$14,$15,$16)
                  RETURNING *`,
                  [
                    user.id, ws.id, jobId, row.employee_name_raw, row.work_date, row.time_in, row.time_out,
                    row.break_minutes, row.day_type, row.worked_minutes, row.night_diff_minutes, row.overtime_minutes,
                    row.late_minutes, row.confidence_score, row.needs_review, row.review_reason,
                  ],
                );
                saved.push(res.rows[0]);
              }
              return { payload: saved };
            }

            const supabase = await createSupabaseServerClient();
            const { data, error } = await supabase
              .from('dtr_rows')
              .insert(computedEntries.map((row) => ({ user_id: user.id, workspace_id: ws.id, job_id: jobId, ...row })))
              .select('*');
            if (error) throw new Error(error.message);
            return { payload: data ?? [] };
          },
        });
        return NextResponse.json({ ...bounced, rows: bounced.data });
      }

      if (card === 'compute-payroll') {
        const schema = z.object({
          workspace_id: z.string().uuid(),
          period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          cutoff_label: z.string().min(1).max(80),
          is_second_cutoff: z.boolean().default(true),
          employees: z
            .array(
              z.object({
                employee_name: z.string().min(1).max(120),
                daily_rate_centavos: z.number().int().positive(),
                is_minimum_wage_earner: z.boolean().default(false),
                apply_statutory_deductions: z.boolean().default(true),
                payout_account: z.string().max(80).nullable().optional(),
                cash_advance_centavos: z.number().int().nonnegative().default(0),
              }),
            )
            .min(1)
            .max(25),
        });
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          const msg = parsed.error.issues[0]?.message ?? 'Invalid compute-payroll payload.';
          if (msg.includes('25')) throw new TingiApiError('BATCH_LIMIT_EXCEEDED', 'Max 25 employees per payroll run.');
          throw new TingiApiError('BAD_REQUEST', msg);
        }

        const detail = await getWorkspaceDetail(user.id, parsed.data.workspace_id);
        const unresolved = detail.dtr_rows.filter((d) => d.needs_review);
        if (unresolved.length > 0) {
          throw new TingiApiError(
            'UNRESOLVED_DTR_FLAGS',
            `${unresolved.length} DTR row(s) still need review (e.g. missing time-out). Fix them in the 0-credit table first.`,
            { unresolved_row_ids: unresolved.map((u) => u.id) },
          );
        }

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: detail.workspace.id,
          agentCode: 'payroll',
          actionCard: 'compute-payroll',
          requiredCredits: 5,
          idempotencyKey,
          onIdempotentReplay: async () => {
            const d = await getWorkspaceDetail(user.id, detail.workspace.id);
            return { payroll_run_id: d.payroll_runs[0]?.id ?? '', items: d.payroll_run_items };
          },
          execute: async (jobId) => {
            const computed = computePhilippinesPayroll(
              parsed.data.employees,
              detail.dtr_rows,
              profile.statutory_split_mode,
              parsed.data.is_second_cutoff,
            );
            const totalGross = computed.reduce((s, e) => s + e.gross_pay_centavos, 0);
            const totalNet = computed.reduce((s, e) => s + e.net_pay_centavos, 0);
            const totalDed = totalGross - totalNet;

            if (isSandboxMode()) {
              const db = await getSandboxDb();
              const runRes = await db.query<{ id: string }>(
                `INSERT INTO public.payroll_runs (
                  user_id, workspace_id, job_id, period_start, period_end, cutoff_label,
                  total_gross_centavos, total_deductions_centavos, total_net_centavos
                ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::date,$5::date,$6,$7,$8,$9) RETURNING id`,
                [
                  user.id, detail.workspace.id, jobId, parsed.data.period_start, parsed.data.period_end,
                  parsed.data.cutoff_label, totalGross, totalDed, totalNet,
                ],
              );
              const runId = runRes.rows[0].id;
              const items = [];
              for (const emp of computed) {
                const itemRes = await db.query(
                  `INSERT INTO public.payroll_run_items (
                    user_id, payroll_run_id, employee_name, payout_account, daily_rate_centavos,
                    is_minimum_wage_earner, regular_pay_centavos, overtime_pay_centavos, night_diff_centavos,
                    holiday_pay_centavos, late_deduction_centavos, gross_pay_centavos,
                    sss_ee_centavos, sss_er_centavos, philhealth_ee_centavos, philhealth_er_centavos,
                    pagibig_ee_centavos, pagibig_er_centavos, withholding_tax_centavos, cash_advance_centavos, net_pay_centavos, taglish_summary
                  ) VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
                  [
                    user.id, runId, emp.employee_name, emp.payout_account, emp.daily_rate_centavos,
                    emp.is_minimum_wage_earner, emp.regular_pay_centavos, emp.overtime_pay_centavos, emp.night_diff_centavos,
                    emp.holiday_pay_centavos, emp.late_deduction_centavos, emp.gross_pay_centavos,
                    emp.sss_ee_centavos, emp.sss_er_centavos, emp.philhealth_ee_centavos, emp.philhealth_er_centavos,
                    emp.pagibig_ee_centavos, emp.pagibig_er_centavos, emp.withholding_tax_centavos, emp.cash_advance_centavos, emp.net_pay_centavos, emp.taglish_summary,
                  ],
                );
                items.push(itemRes.rows[0]);
              }
              return { payload: { payroll_run_id: runId, items } };
            }

            const supabase = await createSupabaseServerClient();
            const { data: run, error: runErr } = await supabase
              .from('payroll_runs')
              .insert({
                user_id: user.id,
                workspace_id: detail.workspace.id,
                job_id: jobId,
                period_start: parsed.data.period_start,
                period_end: parsed.data.period_end,
                cutoff_label: parsed.data.cutoff_label,
                total_gross_centavos: totalGross,
                total_deductions_centavos: totalDed,
                total_net_centavos: totalNet,
              })
              .select('id')
              .single();
            if (runErr) throw new Error(runErr.message);

            const { data: items, error: itemErr } = await supabase
              .from('payroll_run_items')
              .insert(computed.map((emp) => ({ user_id: user.id, payroll_run_id: run.id, ...emp })))
              .select('*');
            if (itemErr) throw new Error(itemErr.message);
            return { payload: { payroll_run_id: run.id, items: items ?? [] } };
          },
        });
        return NextResponse.json({ ...bounced, rows: bounced.data.items, summary: bounced.data });
      }

      if (card === 'generate-payslips') {
        const schema = z.object({ workspace_id: z.string().uuid(), payroll_run_id: z.string().uuid() });
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new TingiApiError('BAD_REQUEST', 'Invalid generate-payslips payload.');

        const detail = await getWorkspaceDetail(user.id, parsed.data.workspace_id);
        const run = detail.payroll_runs.find((r) => r.id === parsed.data.payroll_run_id);
        if (!run || detail.payroll_run_items.length === 0) {
          throw new TingiApiError('BAD_REQUEST', 'Payroll run not found.');
        }

        // Already generated -> forever-free 0-credit re-download URL
        if (run.payslips_generated_at) {
          return NextResponse.json({
            job_id: run.job_id,
            workspace_id: detail.workspace.id,
            status: 'COMPLETED',
            credits_reserved: 0,
            credits_committed: 0,
            credits_refunded: 0,
            pdf_download_url: `/api/workspaces/${detail.workspace.id}/export?format=pdf`,
            csv_download_url: `/api/workspaces/${detail.workspace.id}/export?format=csv`,
          });
        }

        const empCount = Math.min(25, detail.payroll_run_items.length);
        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: detail.workspace.id,
          agentCode: 'payroll',
          actionCard: 'generate-payslips',
          requiredCredits: empCount,
          idempotencyKey,
          onIdempotentReplay: async () => ({
            pdf_download_url: `/api/workspaces/${detail.workspace.id}/export?format=pdf`,
            csv_download_url: `/api/workspaces/${detail.workspace.id}/export?format=csv`,
          }),
          execute: async () => {
            if (isSandboxMode()) {
              const db = await getSandboxDb();
              await db.query(`UPDATE public.payroll_runs SET payslips_generated_at = NOW() WHERE id = $1::uuid`, [run.id]);
            } else {
              const supabase = await createSupabaseServerClient();
              await supabase.from('payroll_runs').update({ payslips_generated_at: new Date().toISOString() }).eq('id', run.id);
            }
            return {
              payload: {
                pdf_download_url: `/api/workspaces/${detail.workspace.id}/export?format=pdf`,
                csv_download_url: `/api/workspaces/${detail.workspace.id}/export?format=csv`,
              },
            };
          },
        });
        return NextResponse.json({ ...bounced, summary: bounced.data });
      }

      if (card === 'run-payroll-pro') {
        const schema = z.object({
          workspace_id: z.string().uuid().optional(),
          use_sample: z.boolean().optional(),
          save_to_roster: z.boolean().default(true),
          artifact_ids: z.array(z.string().uuid()).max(15).optional(),
          period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          cutoff_label: z.string().min(1).max(80).optional(),
          split_mode: z.enum(['HALF_ON_15TH_30TH', 'FULL_ON_30TH']).optional(),
          is_second_cutoff: z.boolean().default(true),
          include_thirteenth_month: z.boolean().default(false),
          employees: z
            .array(
              z.object({
                employee_name: z.string().min(1).max(160),
                tin: z.string().max(32).nullable().optional(),
                sss_no: z.string().max(32).nullable().optional(),
                philhealth_no: z.string().max(32).nullable().optional(),
                pagibig_no: z.string().max(32).nullable().optional(),
                pay_type: z.enum(['DAILY', 'MONTHLY', 'PIECE_COMMISSION']),
                base_rate_centavos: z.number().int().nonnegative(),
                is_minimum_wage_earner: z.boolean().default(false),
                apply_statutory_deductions: z.boolean().default(true),
                payout_account: z.string().max(120).nullable().optional(),
                cash_advance_centavos: z.number().int().nonnegative().optional(),
                commission_centavos: z.number().int().nonnegative().optional(),
                loan_deduction_centavos: z.number().int().nonnegative().optional(),
                rice_subsidy_centavos: z.number().int().nonnegative().optional(),
                uniform_annual_centavos: z.number().int().nonnegative().optional(),
                laundry_centavos: z.number().int().nonnegative().optional(),
                medical_cash_centavos: z.number().int().nonnegative().optional(),
                other_deminimis_centavos: z.number().int().nonnegative().optional(),
                ytd_basic_earned_centavos: z.number().int().nonnegative().optional(),
                is_separating: z.boolean().optional(),
                unused_sil_days: z.number().nonnegative().max(60).optional(),
                hire_date: z.string().nullable().optional(),
              }),
            )
            .max(50)
            .optional(),
          dtr_rows: z
            .array(
              z.object({
                employee_name_raw: z.string().min(1).max(160),
                work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                day_type: z.enum([
                  'REGULAR',
                  'REST_DAY',
                  'SPECIAL_HOLIDAY',
                  'REGULAR_HOLIDAY',
                  'SPECIAL_HOLIDAY_REST_DAY',
                  'REGULAR_HOLIDAY_REST_DAY',
                  'DOUBLE_REGULAR_HOLIDAY',
                ]),
                worked_minutes: z.number().int().min(0).max(1440),
                night_diff_minutes: z.number().int().min(0).max(480),
                overtime_minutes: z.number().int().min(0).max(720),
                late_minutes: z.number().int().min(0).max(480),
                needs_review: z.boolean().default(false),
              }),
            )
            .optional(),
        });

        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          throw new TingiApiError(
            'BAD_REQUEST',
            parsed.error.issues[0]?.message ?? 'Invalid run-payroll-pro payload.',
          );
        }

        const sample = parsed.data.use_sample ? buildPayrollProSamplePayload() : null;
        const employees: PayrollProEmployeeInput[] = parsed.data.employees?.length
          ? parsed.data.employees
          : sample?.employees ?? [];
        if (employees.length === 0) {
          throw new TingiApiError(
            'BAD_REQUEST',
            'Magdagdag ng kahit 1 staff sa roster o piliin ang 1-Click PH Sample.',
          );
        }

        const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'payroll');
        const artifactIds = parsed.data.artifact_ids ?? [];
        const loaded = await Promise.all(artifactIds.map((id) => readArtifactBytes(user.id, id)));
        for (const item of loaded) {
          if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
            throw new TingiApiError('INVALID_FILE_TYPE', `Invalid DTR file: ${item.artifact.original_filename}`);
          }
        }

        const requiredCredits = Math.max(5, Math.min(40, employees.length * 2 + loaded.length * 2));
        const periodStart = parsed.data.period_start ?? sample?.period_start ?? toManilaDateString();
        const periodEnd = parsed.data.period_end ?? sample?.period_end ?? toManilaDateString();
        const cutoffLabel =
          parsed.data.cutoff_label ?? sample?.cutoff_label ?? 'Semi-Monthly Cutoff (Sweldo Pro)';

        const bounced = await withCreditBouncer({
          userId: user.id,
          workspaceId: ws.id,
          agentCode: 'payroll',
          actionCard: 'run-payroll-pro',
          requiredCredits,
          idempotencyKey,
          onIdempotentReplay: async () => {
            const d = await getWorkspaceDetail(user.id, ws.id);
            return {
              payroll_run: d.payroll_runs[0] ?? null,
              items: d.payroll_run_items,
              payroll_pro_summary:
                (d.workspace.metadata as { payroll_pro_summary?: unknown })?.payroll_pro_summary ?? null,
            };
          },
          execute: async (jobId) => {
            if (artifactIds.length > 0) {
              await attachArtifactsToJob(artifactIds, jobId);
            }
            let dtrRows: PayrollProDtrDay[] = parsed.data.dtr_rows?.length
              ? parsed.data.dtr_rows
              : sample?.dtr_rows ?? [];

            if (loaded.length > 0) {
              const extracted = await runWithBoundedConcurrency(loaded, 3, (item) =>
                extractDtrArtifact(item.artifact, item.bytes),
              );
              const fromDocs: PayrollProDtrDay[] = extracted.flatMap((e) =>
                e.entries.map((row) => ({
                  employee_name_raw: row.employee_name_raw,
                  work_date: row.work_date,
                  day_type: row.day_type,
                  ...parseShiftMinutes(row.time_in, row.time_out, row.break_minutes),
                })),
              );
              dtrRows = [...dtrRows, ...fromDocs];
            }

            if (dtrRows.length === 0) {
              // Synthesize regular 8-hr shift days for roster-only quick run
              dtrRows = employees.map((emp) => ({
                employee_name_raw: emp.employee_name,
                work_date: periodEnd,
                day_type: 'REGULAR' as const,
                worked_minutes: 480 * 11,
                night_diff_minutes: 0,
                overtime_minutes: 0,
                late_minutes: 0,
                needs_review: false,
              }));
            }

            if (parsed.data.save_to_roster) {
              await upsertEmployeeRosterBatch(user.id, employees);
            }

            const proSummary = computePayrollProRun({
              employees,
              dtrRows,
              splitMode: parsed.data.split_mode ?? profile.statutory_split_mode,
              isSecondCutoff: parsed.data.is_second_cutoff,
              includeThirteenthMonth:
                parsed.data.include_thirteenth_month ?? sample?.include_thirteenth_month ?? false,
            });

            const saved = await savePayrollProRun({
              userId: user.id,
              workspaceId: ws.id,
              jobId,
              periodStart,
              periodEnd,
              cutoffLabel,
              items: proSummary.items,
            });

            const curDetail = await getWorkspaceDetail(user.id, ws.id);
            await updateWorkspaceMetadata(user.id, ws.id, {
              ...curDetail.workspace.metadata,
              payroll_pro_summary: proSummary,
            });

            return {
              payload: {
                payroll_run: saved.run,
                items: saved.items,
                payroll_pro_summary: proSummary,
                statutory_pdf_url: `/api/workspaces/${ws.id}/export?format=pdf&doc=statutory`,
                payslips_pdf_url: `/api/workspaces/${ws.id}/export?format=pdf`,
                xlsx_download_url: `/api/workspaces/${ws.id}/export?format=xlsx`,
              },
            };
          },
        });

        return NextResponse.json({ ...bounced, summary: bounced.data });
      }
    }

    // =========================================================================
    // 10. AiAccountant50 — BIR 2307 SAWT, CMS Open Cases & LGU Shield
    // =========================================================================
    if (agentCode === 'accountant' && card === 'run-bir-shield') {
      const schema = z.object({
        workspace_id: z.string().uuid().optional(),
        use_sample: z.boolean().optional(),
        artifact_ids: z.array(z.string().uuid()).max(15).optional(),
        items: z
          .array(
            z.object({
              item_kind: z.enum(['FORM_2307', 'CMS_OPEN_CASE', 'EBIR_PROOF', 'LGU_RENEWAL']),
              counterparty_or_agency: z.string().min(1).max(200),
              tin: z.string().max(64).nullable().optional(),
              branch_code: z.string().max(8).optional(),
              atc_code: z.string().max(24).nullable().optional(),
              form_code: z.string().max(32).nullable().optional(),
              period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              income_payment_centavos: z.number().int().nonnegative().default(0),
              tax_withheld_centavos: z.number().int().nonnegative().default(0),
              basic_tax_due_centavos: z.number().int().nonnegative().default(0),
              billed_lgu_assessment_centavos: z.number().int().nonnegative().optional(),
              is_invoicing_lapse: z.boolean().optional(),
              is_essential_lgu_goods: z.boolean().optional(),
              notes: z.string().max(500).nullable().optional(),
            }),
          )
          .max(50)
          .optional(),
      });

      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new TingiApiError(
          'BAD_REQUEST',
          parsed.error.issues[0]?.message ?? 'Invalid run-bir-shield payload.',
        );
      }

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'accountant');
      const artifactIds = parsed.data.artifact_ids ?? [];
      const loaded = await Promise.all(artifactIds.map((id) => readArtifactBytes(user.id, id)));
      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError('INVALID_FILE_TYPE', `Invalid BIR Shield file: ${item.artifact.original_filename}`);
        }
      }

      const rawItemsCount = parsed.data.items?.length ?? 0;
      const sampleItems = parsed.data.use_sample ? buildBirShieldSampleItems() : [];
      const totalUnits = loaded.length + rawItemsCount + sampleItems.length;
      if (totalUnits === 0) {
        throw new TingiApiError('BAD_REQUEST', 'Upload 2307 / Open-Case files or select 1-Click Sample.');
      }

      const requiredCredits = Math.max(2, Math.min(30, loaded.length * 2 + Math.max(2, rawItemsCount + sampleItems.length)));

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'accountant',
        actionCard: 'run-bir-shield',
        requiredCredits,
        idempotencyKey,
        onIdempotentReplay: async () => {
          const d = await getWorkspaceDetail(user.id, ws.id);
          return {
            rows: d.bir_shield_items,
            bir_shield_deliverables:
              (d.workspace.metadata as { bir_shield_deliverables?: unknown })?.bir_shield_deliverables ?? null,
          };
        },
        execute: async (jobId) => {
          if (artifactIds.length > 0) {
            await attachArtifactsToJob(artifactIds, jobId);
          }

          let failedUploads = 0;
          const extractedItems: BirShieldItemInput[] = [];
          if (loaded.length > 0) {
            const extractions = await runWithBoundedConcurrency(loaded, 3, (file) =>
              extractBirShieldArtifact(file.artifact, file.bytes),
            );
            for (const ext of extractions) {
              if (ext.raw_unreadable_reason || ext.items.length === 0) {
                failedUploads += 1;
              } else {
                for (const it of ext.items) {
                  extractedItems.push({
                    item_kind: it.item_kind,
                    counterparty_or_agency: it.counterparty_or_agency,
                    tin: it.tin,
                    atc_code: it.atc_code,
                    form_code: it.form_code,
                    period_start: it.period_start,
                    period_end: it.period_end,
                    income_payment_centavos: it.income_payment_centavos,
                    tax_withheld_centavos: it.tax_withheld_centavos,
                    basic_tax_due_centavos: it.basic_tax_due_centavos,
                    billed_lgu_assessment_centavos: it.billed_lgu_assessment_centavos,
                    is_invoicing_lapse: it.is_invoicing_lapse,
                    notes: it.notes,
                  });
                }
              }
            }
          }

          const manualItems: BirShieldItemInput[] = (parsed.data.items ?? []).map((it) => ({
            ...it,
            tin: it.tin ?? null,
            atc_code: it.atc_code ?? null,
            form_code: it.form_code ?? null,
          }));

          const allInputItems: BirShieldItemInput[] = [
            ...extractedItems,
            ...manualItems,
            ...sampleItems,
          ];

          if (allInputItems.length === 0) {
            throw new TingiApiError(
              'BAD_REQUEST',
              'No readable BIR 2307, Open-Case, or BPLS rows were found.',
            );
          }

          const curDetail = await getWorkspaceDetail(user.id, ws.id);
          const birDeliverables = computeBirShieldDeliverables({
            businessName: profile.business_name,
            tin: profile.tin,
            taxRegime: profile.tax_regime,
            ytdGrossSalesCentavos: profile.ytd_gross_sales_centavos,
            periodEnd: toManilaDateString(),
            items: allInputItems,
            bookkeepingEntries: curDetail.bookkeeping_entries,
          });

          const saved = await saveBirShieldItems({
            userId: user.id,
            workspaceId: ws.id,
            jobId,
            items: birDeliverables.items,
          });

          await updateWorkspaceMetadata(user.id, ws.id, {
            ...curDetail.workspace.metadata,
            bir_shield_deliverables: birDeliverables,
          });

          const refundCredits = Math.min(requiredCredits - 1, failedUploads * 2);

          return {
            payload: {
              rows: saved,
              bir_shield_deliverables: birDeliverables,
              sawt_dat_url: `/api/workspaces/${ws.id}/export?format=sawt_dat`,
              bir_forms_pdf_url: `/api/workspaces/${ws.id}/export?format=pdf&doc=bir-forms`,
              xlsx_download_url: `/api/workspaces/${ws.id}/export?format=xlsx`,
            },
            refundCredits: refundCredits > 0 ? refundCredits : undefined,
            refundReason:
              refundCredits > 0
                ? `${failedUploads} unreadable upload(s) refunded automatically.`
                : undefined,
          };
        },
      });

      return NextResponse.json({ ...bounced, summary: bounced.data });
    }

    // =========================================================================
    // 11. AiLegal50 — Singil, DOLE HR Twin-Notice & Kontrata Red-Flag Shield
    // =========================================================================
    if (agentCode === 'legal' && card === 'run-legal-shield') {
      const schema = z.object({
        workspace_id: z.string().uuid().optional(),
        use_sample: z.boolean().optional(),
        zero_tin_mode: z.boolean().default(false),
        complainant_name: z.string().min(1).max(200).optional(),
        workflow_hint: z
          .enum(['SINGIL_COLLECTION', 'DOLE_HR_SHIELD', 'KONTRATA_SCAN'])
          .default('SINGIL_COLLECTION'),
        artifact_ids: z.array(z.string().uuid()).max(15).optional(),
        items: z
          .array(
            z.object({
              workflow_mode: z.enum(['SINGIL_COLLECTION', 'DOLE_HR_SHIELD', 'KONTRATA_SCAN']),
              counterparty_name: z.string().min(1).max(200),
              counterparty_tin_or_id: z.string().max(64).nullable().optional(),
              counterparty_address: z.string().max(300).nullable().optional(),
              complainant_city: z.string().max(120).nullable().optional(),
              respondent_city: z.string().max(120).nullable().optional(),
              same_city_barangay: z.boolean().optional(),
              is_corporate_counterparty: z.boolean().optional(),
              document_ref: z.string().max(120).nullable().optional(),
              issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
              due_or_dishonor_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
              principal_centavos: z.number().int().nonnegative().default(0),
              partial_paid_centavos: z.number().int().nonnegative().default(0),
              stipulated_interest_bps: z.number().int().nonnegative().max(10_000).optional(),
              annual_escalation_bps: z.number().int().nonnegative().max(5_000).optional(),
              lease_years: z.number().int().min(1).max(50).optional(),
              cusa_monthly_centavos: z.number().int().nonnegative().optional(),
              clause_or_charge_summary: z.string().min(1).max(600),
            }),
          )
          .max(30)
          .optional(),
      });

      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new TingiApiError(
          'BAD_REQUEST',
          parsed.error.issues[0]?.message ?? 'Invalid run-legal-shield payload.',
        );
      }

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'legal');
      const artifactIds = parsed.data.artifact_ids ?? [];
      const loaded = await Promise.all(artifactIds.map((id) => readArtifactBytes(user.id, id)));
      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError('INVALID_FILE_TYPE', `Invalid Legal Shield file: ${item.artifact.original_filename}`);
        }
      }

      const sampleItems = parsed.data.use_sample ? buildLegalShieldSampleItems() : [];
      const manualItems: LegalShieldInputItem[] = parsed.data.items ?? [];
      const totalUnits = loaded.length + manualItems.length + sampleItems.length;
      if (totalUnits === 0) {
        throw new TingiApiError(
          'BAD_REQUEST',
          'Mag-upload ng kontrata/invoice/PDC, maglagay ng claim, o gamitin ang 1-Click Sample.',
        );
      }

      const requiredCredits = Math.max(2, Math.min(30, totalUnits * 2));
      const complainantName = parsed.data.complainant_name ?? profile.business_name;

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'legal',
        actionCard: 'run-legal-shield',
        requiredCredits,
        idempotencyKey,
        onIdempotentReplay: async () => {
          const d = await getWorkspaceDetail(user.id, ws.id);
          return {
            rows: d.legal_shield_items,
            legal_shield_deliverables:
              (d.workspace.metadata as { legal_shield_deliverables?: unknown })?.legal_shield_deliverables ?? null,
          };
        },
        execute: async (jobId) => {
          if (artifactIds.length > 0) {
            await attachArtifactsToJob(artifactIds, jobId);
          }

          let failedUploads = 0;
          const extractedItems: LegalShieldInputItem[] = [];
          if (loaded.length > 0) {
            const extractions = await runWithBoundedConcurrency(loaded, 3, (file) =>
              extractLegalShieldArtifact(file.artifact, file.bytes, parsed.data.workflow_hint),
            );
            for (const ext of extractions) {
              if (ext.raw_unreadable_reason || ext.items.length === 0) {
                failedUploads += 1;
              } else {
                extractedItems.push(...ext.items);
              }
            }
          }

          const combinedItems = [...extractedItems, ...manualItems, ...sampleItems];
          if (combinedItems.length === 0) {
            throw new TingiApiError(
              'BAD_REQUEST',
              'No readable receivable, incident, or contract clause could be extracted.',
            );
          }

          const legalDeliverables = computeLegalShieldDeliverables({
            complainantName,
            items: combinedItems,
          });

          const saved = await saveLegalShieldItems({
            userId: user.id,
            workspaceId: ws.id,
            jobId,
            items: legalDeliverables.items,
          });

          const curDetail = await getWorkspaceDetail(user.id, ws.id);
          await updateWorkspaceMetadata(user.id, ws.id, {
            ...curDetail.workspace.metadata,
            zero_tin_mode: parsed.data.zero_tin_mode,
            legal_shield_deliverables: legalDeliverables,
          });

          const refundCredits = Math.min(requiredCredits - 1, failedUploads * 2);

          return {
            payload: {
              rows: saved,
              legal_shield_deliverables: legalDeliverables,
              forms_pdf_url: `/api/workspaces/${ws.id}/export?format=pdf`,
              xlsx_download_url: `/api/workspaces/${ws.id}/export?format=xlsx`,
            },
            refundCredits: refundCredits > 0 ? refundCredits : undefined,
            refundReason:
              refundCredits > 0
                ? `${failedUploads} unreadable upload(s) refunded automatically.`
                : undefined,
          };
        },
      });

      return NextResponse.json({ ...bounced, summary: bounced.data });
    }

    // =========================================================================
    // 12. AiSocMed50 (Presyo & Profit-Locked Benta) — Multi-Channel BOM & Annex A
    // =========================================================================
    if (agentCode === 'socmed' && card === 'run-presyo-benta') {
      const schema = z.object({
        workspace_id: z.string().uuid().optional(),
        use_sample: z.boolean().optional(),
        primary_channel: z
          .enum(['WALK_IN', 'SHOPEE', 'TIKTOK', 'LAZADA', 'GRABFOOD'])
          .default('SHOPEE'),
        active_marketplaces: z.array(z.string().max(64)).max(10).optional(),
        artifact_ids: z.array(z.string().uuid()).max(15).optional(),
        items: z
          .array(
            z.object({
              sku_or_dish_name: z.string().min(1).max(200),
              ingredient_summary: z.string().min(1).max(500),
              ap_raw_cost_centavos: z.number().int().nonnegative(),
              yield_pct: z.number().int().min(1).max(100),
              packaging_centavos: z.number().int().nonnegative(),
              q_factor_centavos: z.number().int().nonnegative().optional(),
              current_selling_price_centavos: z.number().int().nonnegative(),
              target_net_margin_pct: z.number().int().min(5).max(60).optional(),
              previous_ap_cost_centavos: z.number().int().nonnegative().optional(),
              affiliate_bps_override: z.number().int().nonnegative().max(4_000).optional(),
            }),
          )
          .max(50)
          .optional(),
      });

      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new TingiApiError(
          'BAD_REQUEST',
          parsed.error.issues[0]?.message ?? 'Invalid run-presyo-benta payload.',
        );
      }

      const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, 'socmed');
      const artifactIds = parsed.data.artifact_ids ?? [];
      const loaded = await Promise.all(artifactIds.map((id) => readArtifactBytes(user.id, id)));
      for (const item of loaded) {
        if (!verifyMagicBytes(item.bytes, item.artifact.mime_type)) {
          throw new TingiApiError('INVALID_FILE_TYPE', `Invalid supplier invoice file: ${item.artifact.original_filename}`);
        }
      }

      const sampleItems = parsed.data.use_sample ? buildPresyoSampleItems() : [];
      const manualItems: PresyoBomInputItem[] = parsed.data.items ?? [];
      const totalUnits = loaded.length + manualItems.length + sampleItems.length;
      if (totalUnits === 0) {
        throw new TingiApiError(
          'BAD_REQUEST',
          'Mag-upload ng supplier receipt/recipe, maglagay ng SKU, o gamitin ang 1-Click Sample.',
        );
      }

      const requiredCredits = Math.max(2, Math.min(30, totalUnits * 2));

      const bounced = await withCreditBouncer({
        userId: user.id,
        workspaceId: ws.id,
        agentCode: 'socmed',
        actionCard: 'run-presyo-benta',
        requiredCredits,
        idempotencyKey,
        onIdempotentReplay: async () => {
          const d = await getWorkspaceDetail(user.id, ws.id);
          return {
            rows: d.presyo_bom_items,
            presyo_deliverables:
              (d.workspace.metadata as { presyo_deliverables?: unknown })?.presyo_deliverables ?? null,
          };
        },
        execute: async (jobId) => {
          if (artifactIds.length > 0) {
            await attachArtifactsToJob(artifactIds, jobId);
          }

          let failedUploads = 0;
          const extractedItems: PresyoBomInputItem[] = [];
          if (loaded.length > 0) {
            const extractions = await runWithBoundedConcurrency(loaded, 3, (file) =>
              extractPresyoBomArtifact(file.artifact, file.bytes),
            );
            for (const ext of extractions) {
              if (ext.raw_unreadable_reason || ext.items.length === 0) {
                failedUploads += 1;
              } else {
                extractedItems.push(...ext.items);
              }
            }
          }

          const combinedItems = [...extractedItems, ...manualItems, ...sampleItems];
          if (combinedItems.length === 0) {
            throw new TingiApiError(
              'BAD_REQUEST',
              'No readable SKU or supplier cost lines were extracted.',
            );
          }

          const presyoDeliverables = computePresyoDeliverables({
            businessName: profile.business_name,
            tin: profile.tin,
            taxRegime: profile.tax_regime,
            ytdGrossSalesCentavos: profile.ytd_gross_sales_centavos,
            primaryChannel: parsed.data.primary_channel as SalesChannelCode,
            activeMarketplaces: parsed.data.active_marketplaces,
            items: combinedItems,
          });

          const saved = await savePresyoBomItems({
            userId: user.id,
            workspaceId: ws.id,
            jobId,
            items: presyoDeliverables.items,
          });

          const curDetail = await getWorkspaceDetail(user.id, ws.id);
          await updateWorkspaceMetadata(user.id, ws.id, {
            ...curDetail.workspace.metadata,
            primary_channel: parsed.data.primary_channel,
            active_marketplaces: parsed.data.active_marketplaces,
            presyo_deliverables: presyoDeliverables,
          });

          const refundCredits = Math.min(requiredCredits - 1, failedUploads * 2);

          return {
            payload: {
              rows: saved,
              presyo_deliverables: presyoDeliverables,
              annex_a_pdf_url: `/api/workspaces/${ws.id}/export?format=pdf`,
              xlsx_download_url: `/api/workspaces/${ws.id}/export?format=xlsx`,
            },
            refundCredits: refundCredits > 0 ? refundCredits : undefined,
            refundReason:
              refundCredits > 0
                ? `${failedUploads} unreadable upload(s) refunded automatically.`
                : undefined,
          };
        },
      });

      return NextResponse.json({ ...bounced, summary: bounced.data });
    }

    throw new TingiApiError('BAD_REQUEST', `Unknown action card: ${agent}/${card}`);
  } catch (err) {
    return errorJsonResponse(err);
  }
}

async function insertSocmedRows(
  userId: string,
  workspaceId: string,
  jobId: string,
  cardType: 'product-7day-posts' | 'promo-ad-hooks' | 'campaign-30day-calendar',
  items: Array<{
    day_index: number;
    scheduled_date: string | null;
    platform: string;
    content_angle: string;
    headline_or_hook: string;
    taglish_caption: string;
    english_caption: string;
    hashtags: string[];
    cta_text: string;
  }>,
) {
  if (isSandboxMode()) {
    const db = await getSandboxDb();
    const saved = [];
    for (const item of items) {
      const res = await db.query(
        `INSERT INTO public.socmed_outputs (
          user_id, workspace_id, job_id, card_type, day_index, scheduled_date, platform,
          content_angle, headline_or_hook, taglish_caption, english_caption, hashtags, cta_text
        ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::date,$7,$8,$9,$10,$11,$12::text[],$13) RETURNING *`,
        [
          userId, workspaceId, jobId, cardType, item.day_index, item.scheduled_date, item.platform,
          item.content_angle, item.headline_or_hook, item.taglish_caption, item.english_caption,
          item.hashtags, item.cta_text,
        ],
      );
      saved.push(res.rows[0]);
    }
    return saved;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('socmed_outputs')
    .insert(items.map((item) => ({ user_id: userId, workspace_id: workspaceId, job_id: jobId, card_type: cardType, ...item })))
    .select('*');
  if (error) throw new Error(error.message);
  return data ?? [];
}
