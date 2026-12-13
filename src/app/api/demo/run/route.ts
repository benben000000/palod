import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  extractBirShieldArtifact,
  extractBookkeepingArtifact,
  extractDtrArtifact,
  extractLegalShieldArtifact,
  extractPresyoBomArtifact,
  isGeminiConfigured,
} from '@/lib/ai/gemini-client';
import type { UploadedArtifactRecord } from '@/lib/bouncer/data-adapter';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  ALLOWED_MIME_TYPES,
  inspectPdfServer,
  verifyMagicBytes,
} from '@/lib/bouncer/magic-bytes';
import { checkSlidingWindowLimit, recordSlidingWindowFailure } from '@/lib/bouncer/rate-limit';
import {
  MAX_DEMO_FILES,
  MAX_DEMO_PDF_PAGES,
  MAX_DEMO_RUNS,
  MAX_DEMO_TOTAL_BYTES,
  readDemoRunsUsed,
  writeDemoRunsCookie,
} from '@/lib/demo/demo-quota';
import { computeBirShieldDeliverables, type BirShieldItemInput } from '@/lib/engines/bir-shield';
import { computeBookkeepingDeliverables } from '@/lib/engines/bookkeeping';
import type { BookkeepingEntryRecord, DocumentCategoryCode } from '@/lib/engines/bookkeeping-types';
import { computeLegalShieldDeliverables, type LegalShieldInputItem } from '@/lib/engines/legal-shield';
import {
  computePayrollProRun,
  parseShiftMinutes,
  type PayrollProDtrDay,
  type PayrollProEmployeeInput,
} from '@/lib/engines/ph-payroll';
import { computePresyoDeliverables, type PresyoBomInputItem } from '@/lib/engines/presyo-costing';
import {
  buildBirShieldSampleItems,
  buildLegalShieldSampleItems,
  buildPayrollProSamplePayload,
  buildPresyoSampleItems,
} from '@/lib/samples/four-desk-samples';
import { toManilaDateString } from '@/lib/time';

export const runtime = 'nodejs';
export const maxDuration = 60;

type DemoDesk = 'accountant' | 'payroll' | 'legal' | 'socmed';

function makeSyntheticArtifact(file: {
  name: string;
  mimeType: string;
  byteSize: number;
  pageCount: number;
  sha256: string;
}): UploadedArtifactRecord {
  return {
    id: crypto.randomUUID(),
    user_id: '00000000-0000-4000-8000-000000000000',
    workspace_id: '00000000-0000-4000-8000-000000000000',
    job_id: null,
    storage_path: `demo/${file.name}`,
    original_filename: file.name,
    mime_type: file.mimeType,
    byte_size: file.byteSize,
    page_count: file.pageCount,
    sha256_hash: file.sha256,
  };
}

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'local';

    const rate = checkSlidingWindowLimit(`demo_run:${ip}`, 15, 15 * 60 * 1000);
    if (!rate.allowed) {
      throw new TingiApiError(
        'RATE_LIMITED',
        `Demo rate limit reached. Try again in ${rate.retryAfterSeconds}s.`,
      );
    }
    recordSlidingWindowFailure(`demo_run:${ip}`, 15 * 60 * 1000);

    const runsUsed = readDemoRunsUsed(req);
    if (runsUsed >= MAX_DEMO_RUNS) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Demo limit reached (${MAX_DEMO_RUNS}/${MAX_DEMO_RUNS} runs used). Click Reset Demo to try again or sign up from ₱50.`,
          },
        },
        { status: 429 },
      );
    }

    const form = await req.formData();
    const deskRaw = String(form.get('desk') ?? 'accountant');
    if (!['accountant', 'payroll', 'legal', 'socmed'].includes(deskRaw)) {
      throw new TingiApiError('BAD_REQUEST', `Unsupported demo desk: ${deskRaw}`);
    }
    const desk = deskRaw as DemoDesk;
    const useSample = String(form.get('use_sample') ?? 'false') === 'true';
    const accountantMode = String(form.get('accountant_mode') ?? 'bir_shield');
    const legalHintRaw = String(form.get('legal_workflow') ?? 'SINGIL_COLLECTION');
    const legalWorkflow = (['SINGIL_COLLECTION', 'DOLE_HR_SHIELD', 'KONTRATA_SCAN'].includes(legalHintRaw)
      ? legalHintRaw
      : 'SINGIL_COLLECTION') as 'SINGIL_COLLECTION' | 'DOLE_HR_SHIELD' | 'KONTRATA_SCAN';

    const uploadedFiles = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);

    if (!useSample && uploadedFiles.length === 0) {
      throw new TingiApiError(
        'BAD_REQUEST',
        'Upload at least 1 real document or click "Try 1-Click PH Sample".',
      );
    }
    if (uploadedFiles.length > MAX_DEMO_FILES) {
      throw new TingiApiError(
        'BATCH_LIMIT_EXCEEDED',
        `Demo allows up to ${MAX_DEMO_FILES} files per run. Sign up from ₱50 for up to 30 files per batch.`,
      );
    }

    let totalBytes = 0;
    const preparedFiles: Array<{ artifact: UploadedArtifactRecord; bytes: Uint8Array }> = [];

    for (const file of uploadedFiles) {
      totalBytes += file.size;
      if (totalBytes > MAX_DEMO_TOTAL_BYTES) {
        throw new TingiApiError(
          'BATCH_LIMIT_EXCEEDED',
          'Demo upload limit is 3.5 MB total per run.',
        );
      }
      let mimeType = file.type;
      if ((!mimeType || mimeType === 'application/octet-stream') && file.name.toLowerCase().endsWith('.csv')) {
        mimeType = 'text/csv';
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType as never)) {
        throw new TingiApiError(
          'INVALID_FILE_TYPE',
          `Unsupported file type for "${file.name}". Use JPG, PNG, WEBP, PDF, or CSV.`,
        );
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!verifyMagicBytes(bytes, mimeType)) {
        throw new TingiApiError(
          'INVALID_FILE_TYPE',
          `File "${file.name}" failed security verification (invalid file header).`,
        );
      }

      let pageCount = 1;
      if (mimeType === 'application/pdf') {
        pageCount = await inspectPdfServer(bytes);
        if (pageCount > MAX_DEMO_PDF_PAGES) {
          throw new TingiApiError(
            'BATCH_LIMIT_EXCEEDED',
            `Demo PDFs are limited to ${MAX_DEMO_PDF_PAGES} pages (uploaded ${pageCount} pages).`,
          );
        }
      }

      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      preparedFiles.push({
        artifact: makeSyntheticArtifact({
          name: file.name,
          mimeType,
          byteSize: bytes.byteLength,
          pageCount,
          sha256,
        }),
        bytes,
      });
    }

    const today = toManilaDateString();
    let result: Record<string, unknown>;

    if (desk === 'accountant') {
      if (preparedFiles.length > 0 && accountantMode === 'bookkeeping') {
        const extractedEntries: BookkeepingEntryRecord[] = [];
        for (const f of preparedFiles) {
          const category: DocumentCategoryCode =
            f.artifact.mime_type === 'text/csv' ? 'BANK_EWALLET_STATEMENT' : 'EXPENSE_RECEIPT';
          const ext = await extractBookkeepingArtifact({
            artifact: f.artifact,
            bytes: f.bytes,
            category,
            taxRegime: 'NON_VAT_8',
            referenceDate: today,
          });
          if (ext.raw_unreadable_reason) {
            throw new TingiApiError('BAD_REQUEST', ext.raw_unreadable_reason);
          }
          for (const e of ext.entries) {
            extractedEntries.push({
              id: crypto.randomUUID(),
              user_id: 'demo',
              workspace_id: 'demo',
              job_id: 'demo',
              source_artifact_id: f.artifact.id,
              merchant_or_counterparty: e.merchant_or_counterparty,
              tin: e.tin,
              document_number: e.document_number,
              transaction_date: e.transaction_date,
              document_category: e.document_category,
              flow_direction: e.flow_direction,
              ra11976_doc_class: e.ra11976_doc_class,
              coa_code: e.coa_code,
              payment_channel: e.payment_channel,
              gross_centavos: e.gross_centavos,
              vatable_sales_centavos: e.vatable_sales_centavos,
              vat_amount_centavos: e.vat_amount_centavos,
              vat_exempt_centavos: e.vat_exempt_centavos,
              zero_rated_centavos: e.zero_rated_centavos,
              withholding_tax_centavos: e.withholding_tax_centavos ?? 0,
              marketplace_fee_centavos: e.marketplace_fee_centavos ?? 0,
              provenance: 'OCR_VERIFIED',
              is_informal_cash: false,
              confidence_score: e.confidence_score,
              math_mismatch: false,
              duplicate_suspect: false,
              needs_review: e.confidence_score < 0.75,
              include_in_books: true,
              is_user_edited: false,
              notes: e.notes ?? null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
        }
        const deliverables = computeBookkeepingDeliverables({
          entries: extractedEntries,
          bankTransactions: [],
          taxRegime: 'NON_VAT_8',
          businessName: 'Palod Demo Negosyo',
          tin: '000-000-000-000',
        });
        result = {
          mode: 'bookkeeping',
          entries: extractedEntries,
          deliverables,
        };
      } else {
        const shieldInputs: BirShieldItemInput[] = [];
        for (const f of preparedFiles) {
          const ext = await extractBirShieldArtifact(f.artifact, f.bytes);
          if (ext.raw_unreadable_reason || ext.items.length === 0) {
            throw new TingiApiError(
              'BAD_REQUEST',
              ext.raw_unreadable_reason ?? `Could not extract BIR 2307 / CMS / BPLS lines from ${f.artifact.original_filename}.`,
            );
          }
          for (const it of ext.items) {
            shieldInputs.push({
              ...it,
              tin: it.tin ?? null,
              atc_code: it.atc_code ?? null,
              form_code: it.form_code ?? null,
            });
          }
        }
        if (useSample) {
          shieldInputs.push(...buildBirShieldSampleItems(today));
        }
        const birDeliverables = computeBirShieldDeliverables({
          businessName: 'Palod Demo Negosyo',
          tin: '123-456-789-000',
          taxRegime: 'NON_VAT_8',
          ytdGrossSalesCentavos: 180_000_000,
          periodEnd: today,
          items: shieldInputs,
        });
        result = {
          mode: 'bir_shield',
          deliverables: birDeliverables,
        };
      }
    } else if (desk === 'payroll') {
      if (preparedFiles.length > 0) {
        const dtrRows: PayrollProDtrDay[] = [];
        const empNames = new Set<string>();
        for (const f of preparedFiles) {
          const ext = await extractDtrArtifact(f.artifact, f.bytes);
          if (ext.entries.length === 0) {
            throw new TingiApiError(
              'BAD_REQUEST',
              `Could not read DTR punches from ${f.artifact.original_filename}.`,
            );
          }
          for (const row of ext.entries) {
            empNames.add(row.employee_name_raw);
            dtrRows.push({
              employee_name_raw: row.employee_name_raw,
              work_date: row.work_date,
              day_type: row.day_type,
              ...parseShiftMinutes(row.time_in, row.time_out, row.break_minutes),
            });
          }
        }
        const employees: PayrollProEmployeeInput[] = Array.from(empNames).map((name) => ({
          employee_name: name,
          pay_type: 'DAILY',
          base_rate_centavos: 64_500, // PHP 645 NCR baseline
          is_minimum_wage_earner: true,
          apply_statutory_deductions: true,
          payout_account: 'GCash',
        }));
        const proSummary = computePayrollProRun({
          employees,
          dtrRows,
          splitMode: 'HALF_ON_15TH_30TH',
          isSecondCutoff: true,
          includeThirteenthMonth: true,
        });
        result = { summary: proSummary };
      } else {
        const sample = buildPayrollProSamplePayload(today);
        const proSummary = computePayrollProRun({
          employees: sample.employees,
          dtrRows: sample.dtr_rows,
          splitMode: 'HALF_ON_15TH_30TH',
          isSecondCutoff: true,
          includeThirteenthMonth: true,
        });
        result = { summary: proSummary };
      }
    } else if (desk === 'legal') {
      const legalInputs: LegalShieldInputItem[] = [];
      for (const f of preparedFiles) {
        const ext = await extractLegalShieldArtifact(f.artifact, f.bytes, legalWorkflow);
        if (ext.raw_unreadable_reason || ext.items.length === 0) {
          throw new TingiApiError(
            'BAD_REQUEST',
            ext.raw_unreadable_reason ?? `Could not extract claim or contract clauses from ${f.artifact.original_filename}.`,
          );
        }
        legalInputs.push(...ext.items);
      }
      if (useSample) {
        legalInputs.push(...buildLegalShieldSampleItems(today));
      }
      const legalDeliverables = computeLegalShieldDeliverables({
        complainantName: 'Palod Demo Negosyo',
        referenceDate: today,
        items: legalInputs,
      });
      result = { deliverables: legalDeliverables };
    } else {
      const bomInputs: PresyoBomInputItem[] = [];
      for (const f of preparedFiles) {
        const ext = await extractPresyoBomArtifact(f.artifact, f.bytes);
        if (ext.raw_unreadable_reason || ext.items.length === 0) {
          throw new TingiApiError(
            'BAD_REQUEST',
            ext.raw_unreadable_reason ?? `Could not extract SKU or supplier costs from ${f.artifact.original_filename}.`,
          );
        }
        bomInputs.push(...ext.items);
      }
      if (useSample) {
        bomInputs.push(...buildPresyoSampleItems());
      }
      const presyoDeliverables = computePresyoDeliverables({
        businessName: 'Palod Demo Seller',
        tin: '123-456-789-000',
        taxRegime: 'NON_VAT_8',
        ytdGrossSalesCentavos: 42_000_000,
        primaryChannel: 'SHOPEE',
        activeMarketplaces: ['Shopee', 'TikTok Shop', 'GrabFood'],
        referenceDate: today,
        items: bomInputs,
      });
      result = { deliverables: presyoDeliverables };
    }

    const nextRunsUsed = runsUsed + 1;
    const res = NextResponse.json({
      ok: true,
      desk,
      runs_used: nextRunsUsed,
      runs_remaining: Math.max(0, MAX_DEMO_RUNS - nextRunsUsed),
      max_runs: MAX_DEMO_RUNS,
      gemini_live: isGeminiConfigured(),
      files_processed: preparedFiles.map((p) => p.artifact.original_filename),
      result,
    });
    return writeDemoRunsCookie(res, nextRunsUsed);
  } catch (err) {
    return errorJsonResponse(err);
  }
}
