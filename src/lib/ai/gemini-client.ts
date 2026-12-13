import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateObject } from 'ai';
import { z } from 'zod';
import { addDaysToManilaDate, getPhRetailHookForDate, toManilaDateString } from '@/lib/time';
import type { BusinessProfileRecord, UploadedArtifactRecord } from '@/lib/bouncer/data-adapter';
import type { PnlSummary } from '@/lib/engines/vat-pnl';
import {
  BankStatementPageSchema,
  BirShieldExtractionSchema,
  BookkeepingDocumentSchema,
  type BookkeepingDocumentExtraction,
  type BookkeepingExtractedEntry,
  DtrPageSchema,
  LegalShieldExtractionSchema,
  PnlInsightsSchema,
  PresyoBomExtractionSchema,
  PromoAdHooksSchema,
  ReceiptExtractionSchema,
  SevenDayPostsSchema,
  ThirtyDayCalendarSchema,
} from './schemas';
import {
  DOCUMENT_CATEGORY_MAP,
  type DocumentCategoryCode,
  type FlowDirection,
  type Ra11976DocClass,
} from '@/lib/engines/bookkeeping-types';
import { classifyRa11976Document, type TaxRegime } from '@/lib/engines/vat-pnl';
import { PROMPTS } from './prompts';
import { wrapUntrustedDocument } from './prompt-sanitizer';

export function isGeminiConfigured(): boolean {
  if (process.env.TINGI_USE_AI !== 'true') return false;
  if (process.env.TINGI_SANDBOX_MODE === 'true') return false;
  const key = process.env.GEMINI_API_KEY ?? '';
  return Boolean(key) && !key.includes('dummy') && !key.includes('replace_me');
}

async function callGeminiObject<T extends z.ZodTypeAny>(params: {
  modelId: string;
  temperature: number;
  maxTokens: number;
  system: string;
  prompt: string;
  files?: Array<{ bytes: Uint8Array; mimeType: string }>;
  schema: T;
}): Promise<z.infer<T>> {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });

  const runOnce = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const content: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; image: Uint8Array; mimeType: string }
        | { type: 'file'; data: Uint8Array; mimeType: string }
      > = [{ type: 'text', text: params.prompt }];

      for (const f of params.files ?? []) {
        if (f.mimeType.startsWith('image/')) {
          content.push({ type: 'image', image: f.bytes, mimeType: f.mimeType });
        } else {
          content.push({ type: 'file', data: f.bytes, mimeType: f.mimeType });
        }
      }

      const result = await generateObject({
        model: google(params.modelId),
        schema: params.schema,
        system: params.system,
        messages: [{ role: 'user', content }],
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        abortSignal: controller.signal,
      });
      return result.object;
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    return await runOnce();
  } catch {
    await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 300)));
    return runOnce();
  }
}

export async function extractReceiptArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
): Promise<z.infer<typeof ReceiptExtractionSchema>> {
  if (!isGeminiConfigured()) {
    const lower = artifact.original_filename.toLowerCase();
    if (lower.includes('unreadable') || lower.includes('blur')) {
      return {
        raw_unreadable_reason: 'Receipt image is too blurry/faded to read total or date.',
        merchant_name: 'Unreadable',
        tin: null,
        or_si_number: null,
        transaction_date: toManilaDateString(),
        bir_category: 'OTHER_OPEX',
        vat_classification: 'NON_VAT_RECEIPT',
        gross_centavos: 0,
        vatable_sales_centavos: 0,
        vat_amount_centavos: 0,
        vat_exempt_centavos: 0,
        zero_rated_centavos: 0,
        confidence_score: 0.1,
      };
    }

    const today = toManilaDateString();
    const isMismatch = lower.includes('mismatch');
    const presets = [
      {
        merchant_name: 'SM Supermarket Makati',
        tin: '000-123-456-000',
        or_si_number: `SI-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'SUPPLIES' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 112000,
        vatable_sales_centavos: 100000,
        vat_amount_centavos: isMismatch ? 10000 : 12000,
      },
      {
        merchant_name: 'Petron Gas Station EDSA',
        tin: '004-882-910-001',
        or_si_number: `SI-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'TRANSPORT_FUEL' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 168000,
        vatable_sales_centavos: 150000,
        vat_amount_centavos: isMismatch ? 15000 : 18000,
      },
      {
        merchant_name: 'Meralco Bayad Center',
        tin: '000-101-528-000',
        or_si_number: `OR-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'UTILITIES' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 448000,
        vatable_sales_centavos: 400000,
        vat_amount_centavos: isMismatch ? 40000 : 48000,
      },
      {
        merchant_name: 'PLDT Home Fiber',
        tin: '000-488-793-000',
        or_si_number: `OR-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'UTILITIES' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 189900,
        vatable_sales_centavos: 169554,
        vat_amount_centavos: isMismatch ? 15000 : 20346,
      },
      {
        merchant_name: 'Jollibee Shaw Blvd',
        tin: '000-512-304-000',
        or_si_number: `SI-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'MEALS_REPRESENTATION' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 67200,
        vatable_sales_centavos: 60000,
        vat_amount_centavos: isMismatch ? 5000 : 7200,
      },
      {
        merchant_name: 'National Book Store',
        tin: '000-112-880-000',
        or_si_number: `SI-${artifact.id.slice(0, 6).toUpperCase()}`,
        bir_category: 'SUPPLIES' as const,
        vat_classification: 'VATABLE' as const,
        gross_centavos: 89600,
        vatable_sales_centavos: 80000,
        vat_amount_centavos: isMismatch ? 7000 : 9600,
      },
    ];
    let pick = presets[artifact.original_filename.length % presets.length];
    if (lower.includes('sm')) pick = presets[0];
    else if (lower.includes('petron') || lower.includes('fuel')) pick = presets[1];
    else if (lower.includes('meralco')) pick = presets[2];
    else if (lower.includes('pldt') || lower.includes('internet')) pick = presets[3];
    else if (lower.includes('jollibee') || lower.includes('meal')) pick = presets[4];
    else if (lower.includes('national') || lower.includes('book')) pick = presets[5];
    return {
      raw_unreadable_reason: null,
      merchant_name: pick.merchant_name,
      tin: pick.tin,
      or_si_number: pick.or_si_number,
      transaction_date: today,
      bir_category: pick.bir_category,
      vat_classification: pick.vat_classification,
      gross_centavos: pick.gross_centavos,
      vatable_sales_centavos: pick.vatable_sales_centavos,
      vat_amount_centavos: pick.vat_amount_centavos,
      vat_exempt_centavos: 0,
      zero_rated_centavos: 0,
      confidence_score: isMismatch ? 0.72 : 0.96,
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 2048,
    system: PROMPTS.scanReceipts,
    prompt: wrapUntrustedDocument('receipt', `Filename hint: ${artifact.original_filename}`),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: ReceiptExtractionSchema,
  });
}

export async function extractBankStatementArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
): Promise<z.infer<typeof BankStatementPageSchema>> {
  if (!isGeminiConfigured()) {
    const today = toManilaDateString();
    return {
      raw_unreadable_reason: null,
      rows: [
        {
          transaction_date: today,
          description: 'GCash QR Merchant Payment — SM Supermarket Makati',
          reference_no: `GC-${artifact.id.slice(0, 6).toUpperCase()}`,
          debit_centavos: 112000,
          credit_centavos: 0,
          running_balance_centavos: 2450000,
        },
        {
          transaction_date: today,
          description: 'Shopee COD Settlement Payout',
          reference_no: 'SHP-PAYOUT-01',
          debit_centavos: 0,
          credit_centavos: 850000,
          running_balance_centavos: 3300000,
        },
      ],
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 4096,
    system: PROMPTS.reconcileLedger,
    prompt: wrapUntrustedDocument('bank_statement', `Filename: ${artifact.original_filename}`),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: BankStatementPageSchema,
  });
}

export async function generatePnlInsights(
  pnl: PnlSummary,
  profile: BusinessProfileRecord,
): Promise<z.infer<typeof PnlInsightsSchema>> {
  if (!isGeminiConfigured()) {
    const netSign = pnl.net_income_centavos >= 0 ? 'positive' : 'negative';
    return {
      executive_summary: `${profile.business_name} posted ₱${(pnl.gross_revenue_centavos / 100).toLocaleString('en-PH')} gross revenue against ₱${(pnl.total_expenses_centavos / 100).toLocaleString('en-PH')} verified expenses (${netSign} net margin).`,
      top_expense_drivers: Object.entries(pnl.category_totals_centavos).slice(0, 3).map(
        ([cat, val]) => `${cat}: ₱${(val / 100).toLocaleString('en-PH')}`,
      ).concat(Object.keys(pnl.category_totals_centavos).length === 0 ? ['No expenses recorded in this period yet.'] : []),
      anomaly_alerts:
        pnl.net_income_centavos < 0
          ? ['Expenses exceeded revenue for this period — review supplier restock timing.']
          : ['All included receipts passed integer-centavo math checks.'],
      tax_regime_tip:
        profile.tax_regime === 'VAT_12'
          ? `Claimable Input VAT is ₱${(pnl.claimable_input_vat_centavos / 100).toLocaleString('en-PH')}. Keep BIR Sales Invoices with complete TINs.`
          : `Under ${profile.tax_regime}, ensure quarterly BIR gross sales trackers match official invoices.`,
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_REASONING || 'gemini-2.5-pro',
    temperature: 0.2,
    maxTokens: 1500,
    system: PROMPTS.generatePnl,
    prompt: wrapUntrustedDocument('pnl_summary', JSON.stringify({ tax_regime: profile.tax_regime, pnl })),
    schema: PnlInsightsSchema,
  });
}

export async function generateSocmedSevenDayPosts(params: {
  profile: BusinessProfileRecord;
  productName: string;
  pricePhp?: string;
  promoNote?: string;
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
}): Promise<z.infer<typeof SevenDayPostsSchema>> {
  if (!isGeminiConfigured()) {
    const prod = params.productName.trim();
    const priceCue = params.pricePhp ? `₱${params.pricePhp}` : 'sulit price';
    const platforms: Array<'FACEBOOK' | 'INSTAGRAM' | 'TIKTOK'> = [
      'FACEBOOK', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK',
    ];
    const voice = params.profile.brand_voice;
    const shop = params.profile.business_name;
    return {
      visual_product_summary: `${prod} packaged for ${params.profile.target_audience} (${priceCue}).`,
      posts: Array.from({ length: 7 }, (_, idx) => {
        const taglishLine =
          voice === 'ENGLISH_PROFESSIONAL'
            ? `${shop} presents ${prod} (${priceCue}) — ${params.promoNote || 'Nationwide COD and fast dispatch available.'}`
            : voice === 'TAGALOG_WARM'
              ? `Mga suki ng ${shop}! Heto na ang ${prod} (${priceCue}) — ${params.promoNote || 'May COD sa buong bansa at mabilis ang padala!'}`
              : `Mga besh! Check out ${prod} from ${shop} (${priceCue}) — ${params.promoNote || 'May COD nationwide & same-day delivery sa Metro Manila!'}. DM na bago maubos ang stocks!`;
        return {
          day_index: idx + 1,
          platform: platforms[idx],
          content_angle: ['Unboxing & Hook', 'Problem-Solution', 'Customer Proof', 'Bundle Sulit', 'Behind the Scenes', 'FAQ & COD', 'Last-Call Urgency'][idx],
          headline_or_hook:
            voice === 'ENGLISH_PROFESSIONAL'
              ? `Day ${idx + 1}: Why customers choose ${prod} from ${shop}`
              : `Day ${idx + 1}: Bakit trending ang ${prod} ngayon?`,
          taglish_caption: taglishLine,
          english_caption: `Day ${idx + 1} Spotlight: Upgrade your daily routine with ${prod} at ${priceCue} from ${shop}. ${params.promoNote || 'Cash on Delivery available nationwide.'}`,
          hashtags: ['#TingiPH', '#BudolFinds', '#SulitDeals', '#SupportLocalPH'],
          cta_text: voice === 'ENGLISH_PROFESSIONAL' ? 'Order now · COD available' : 'PM "MINE" or tap Shop Now (COD Ready)',
        };
      }),
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.65,
    maxTokens: 4096,
    system: PROMPTS.product7DayPosts,
    prompt: wrapUntrustedDocument(
      'product_brief',
      JSON.stringify({
        business_name: params.profile.business_name,
        brand_voice: params.profile.brand_voice,
        target_audience: params.profile.target_audience,
        product_name: params.productName,
        price_php: params.pricePhp,
        promo_note: params.promoNote,
      }),
    ),
    files: params.images,
    schema: SevenDayPostsSchema,
  });
}

export async function generateSocmedPromoHooks(params: {
  profile: BusinessProfileRecord;
  promoMechanic: string;
  productBrief: string;
}): Promise<z.infer<typeof PromoAdHooksSchema>> {
  if (!isGeminiConfigured()) {
    const angles = ['AWARENESS', 'URGENCY', 'SOCIAL_PROOF', 'BUNDLE_DEAL', 'OBJECTION_HANDLER'] as const;
    return {
      variations: angles.map((angle, idx) => ({
        day_index: idx + 1,
        platform: idx % 2 === 0 ? 'FACEBOOK' : 'TIKTOK',
        content_angle: angle,
        headline_or_hook: `${params.promoMechanic}: ${angle.replace('_', ' ')} Hook`,
        taglish_caption: `Sweldo promo alert! ${params.promoMechanic} para sa ${params.productBrief}. Safe sa budget, legit quality, at pwedeng COD!`,
        english_caption: `${params.promoMechanic} on ${params.productBrief}. Limited-time offer for ${params.profile.business_name} customers.`,
        hashtags: ['#PaydaySalePH', '#SulitPH', '#ShopLocal'],
        cta_text: 'Order Today — Limited Slots',
      })),
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.7,
    maxTokens: 2500,
    system: PROMPTS.promoAdHooks,
    prompt: wrapUntrustedDocument('product_brief', JSON.stringify(params)),
    schema: PromoAdHooksSchema,
  });
}

export async function generateSocmed30DayCalendar(params: {
  profile: BusinessProfileRecord;
  startDate: string;
  campaignGoal?: string;
}): Promise<z.infer<typeof ThirtyDayCalendarSchema>> {
  if (!isGeminiConfigured()) {
    const platforms: Array<'FACEBOOK' | 'INSTAGRAM' | 'TIKTOK'> = ['FACEBOOK', 'TIKTOK', 'INSTAGRAM'];
    return {
      calendar: Array.from({ length: 30 }, (_, idx) => {
        const scheduled_date = addDaysToManilaDate(params.startDate, idx);
        const phHook = getPhRetailHookForDate(scheduled_date);
        const angle = phHook ?? ['Value Tip', 'Customer Story', 'Product Demo', 'Flash Bundle'][idx % 4];
        return {
          day_index: idx + 1,
          scheduled_date,
          platform: platforms[idx % 3],
          content_angle: angle,
          headline_or_hook: phHook ? `${phHook}: Ready na ba cart mo?` : `Day ${idx + 1} — ${angle}`,
          taglish_caption: `${phHook ? `[${phHook}] ` : ''}Para sa ${params.profile.target_audience}: ${params.campaignGoal || 'Check our bestseller today — may COD!'}`,
          english_caption: `${phHook ? `[${phHook}] ` : ''}${params.profile.business_name} daily post for ${scheduled_date}.`,
          hashtags: ['#PaydayPH', '#SweldoSale', '#MSMEPhilippines'],
          cta_text: 'Send us a message to reserve!',
        };
      }),
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.55,
    maxTokens: 6000,
    system: PROMPTS.campaign30DayCalendar,
    prompt: wrapUntrustedDocument('product_brief', JSON.stringify(params)),
    schema: ThirtyDayCalendarSchema,
  });
}

export async function extractDtrArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
): Promise<z.infer<typeof DtrPageSchema>> {
  if (!isGeminiConfigured()) {
    const lower = artifact.original_filename.toLowerCase();
    const today = toManilaDateString();
    const hasMissingPunch = lower.includes('missing') || lower.includes('punch');
    const dayOffsets = [-4, -3, -2, -1, 0];

    const entries = dayOffsets.flatMap((offset, idx) => {
      const workDate = addDaysToManilaDate(today, offset);
      return [
        {
          employee_name_raw: 'Juan Dela Cruz',
          work_date: workDate,
          time_in: '08:00',
          time_out: hasMissingPunch && idx === 0 ? null : '17:00',
          break_minutes: 60,
          day_type: 'REGULAR' as const,
          confidence_score: hasMissingPunch && idx === 0 ? 0.65 : 0.95,
        },
        {
          employee_name_raw: 'Maria Santos',
          work_date: workDate,
          time_in: '22:00',
          time_out: '06:00',
          break_minutes: 0,
          day_type: 'REGULAR' as const,
          confidence_score: 0.94,
        },
      ];
    });

    return {
      raw_unreadable_reason: null,
      entries,
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 4096,
    system: PROMPTS.scanDtr,
    prompt: wrapUntrustedDocument('dtr', `Filename: ${artifact.original_filename}`),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: DtrPageSchema,
  });
}

export interface BookkeepingArtifactExtractionResult {
  raw_unreadable_reason: string | null;
  document_category: DocumentCategoryCode;
  flow_direction: FlowDirection;
  entries: Array<
    BookkeepingExtractedEntry & {
      document_category: DocumentCategoryCode;
      flow_direction: FlowDirection;
      ra11976_doc_class: Ra11976DocClass;
    }
  >;
  bank_lines: BookkeepingDocumentExtraction['bank_lines'];
}

export async function extractBookkeepingArtifact(params: {
  artifact: UploadedArtifactRecord;
  bytes: Uint8Array;
  category: DocumentCategoryCode;
  taxRegime?: TaxRegime;
  referenceDate?: string;
}): Promise<BookkeepingArtifactExtractionResult> {
  const { artifact, bytes, category, taxRegime = 'VAT_12', referenceDate } = params;
  const categoryMeta = DOCUMENT_CATEGORY_MAP[category];
  const flowDirection = categoryMeta.flow_direction;

  if (!isGeminiConfigured()) {
    const lower = artifact.original_filename.toLowerCase();
    if (
      bytes.byteLength === 0 ||
      lower.includes('unreadable') ||
      lower.includes('corrupt') ||
      lower.includes('blur')
    ) {
      return {
        raw_unreadable_reason: 'Document scan is too blurry, damaged, or unreadable to extract.',
        document_category: category,
        flow_direction: flowDirection,
        entries: [],
        bank_lines: [],
      };
    }

    const txDate =
      referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
        ? referenceDate
        : toManilaDateString();
    const isMismatch = lower.includes('mismatch');
    const shortId = artifact.id.slice(0, 6).toUpperCase();
    const isVatRegime = taxRegime === 'VAT_12';
    const confidence = isMismatch ? 0.72 : 0.97;

    if (category === 'BANK_EWALLET_STATEMENT') {
      return {
        raw_unreadable_reason: null,
        document_category: category,
        flow_direction: flowDirection,
        entries: [],
        bank_lines: [
          {
            transaction_date: txDate,
            description: 'GCash QR Merchant Payment — SM Supermarket Makati',
            reference_no: `GC-${shortId}`,
            debit_centavos: 112_000,
            credit_centavos: 0,
            running_balance_centavos: 2_450_000,
          },
          {
            transaction_date: txDate,
            description: 'Shopee COD Settlement Payout',
            reference_no: 'SHP-PAYOUT-01',
            debit_centavos: 0,
            credit_centavos: 850_000,
            running_balance_centavos: 3_300_000,
          },
        ],
      };
    }

    const makeEntry = (
      entry: Omit<
        BookkeepingExtractedEntry,
        'transaction_date' | 'confidence_score' | 'withholding_tax_centavos' | 'marketplace_fee_centavos'
      > & {
        withholding_tax_centavos?: number;
        marketplace_fee_centavos?: number;
      },
    ): BookkeepingArtifactExtractionResult['entries'][number] => ({
      ...entry,
      transaction_date: txDate,
      withholding_tax_centavos: entry.withholding_tax_centavos ?? 0,
      marketplace_fee_centavos: entry.marketplace_fee_centavos ?? 0,
      confidence_score: confidence,
      document_category: category,
      flow_direction: flowDirection,
    });

    let extractedEntry: BookkeepingArtifactExtractionResult['entries'][number];

    switch (category) {
      case 'SALES_SERVICE_INVOICE': {
        if (lower.includes('carlo') || lower.includes('service')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Kuya Carlo Design & IT Client',
            tin: '214-882-109-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '4010',
            payment_channel: 'AR',
            vat_classification: isVatRegime ? 'VATABLE' : 'NON_VAT_RECEIPT',
            gross_centavos: 2_800_000,
            vatable_sales_centavos: isVatRegime ? 2_500_000 : 0,
            vat_amount_centavos: isVatRegime ? (isMismatch ? 250_000 : 300_000) : 0,
            vat_exempt_centavos: isVatRegime ? 0 : 2_800_000,
            zero_rated_centavos: 0,
            withholding_tax_centavos: 50_000,
            notes: 'Service invoice billed on account with 2% CWT.',
          });
        } else if (lower.includes('clinic')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Makati Dental Patient Billing',
            tin: '310-445-882-000',
            document_number: 'BDO-1',
            ra11976_doc_class: 'INVOICE',
            coa_code: '4010',
            payment_channel: 'BANK',
            vat_classification: isVatRegime ? 'VATABLE' : 'NON_VAT_RECEIPT',
            gross_centavos: 8_960_000,
            vatable_sales_centavos: isVatRegime ? 8_000_000 : 0,
            vat_amount_centavos: isVatRegime ? (isMismatch ? 900_000 : 960_000) : 0,
            vat_exempt_centavos: isVatRegime ? 0 : 8_960_000,
            zero_rated_centavos: 0,
            notes: 'Clinic patient procedures settled via BDO terminal.',
          });
        } else {
          const vatAmt = isVatRegime ? (isMismatch ? 100_000 : 120_000) : isMismatch ? 100_000 : 0;
          const vatableAmt = isVatRegime || isMismatch ? 1_000_000 : 0;
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Walk-in Retail Sales Invoice',
            tin: '111-222-333-000',
            document_number: lower.includes('sample') ? 'SI-SAMPLE1' : `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '4010',
            payment_channel: 'BANK',
            vat_classification: isVatRegime ? 'VATABLE' : 'NON_VAT_RECEIPT',
            gross_centavos: 1_120_000,
            vatable_sales_centavos: vatableAmt,
            vat_amount_centavos: vatAmt,
            vat_exempt_centavos: isVatRegime || isMismatch ? 0 : 1_120_000,
            zero_rated_centavos: 0,
            notes: 'BIR-registered Sales Invoice deposited to business bank.',
          });
        }
        break;
      }

      case 'OFFICIAL_COLLECTION_RECEIPT': {
        extractedEntry = makeEntry({
          merchant_or_counterparty: 'Bayanihan Trading Collection',
          tin: '222-333-444-000',
          document_number: lower.includes('sample') ? 'CR-SAMPLE' : `CR-${shortId}`,
          ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
          coa_code: '1100',
          payment_channel: 'BANK',
          vat_classification: 'NON_VAT_RECEIPT',
          gross_centavos: 500_000,
          vatable_sales_centavos: 0,
          vat_amount_centavos: 0,
          vat_exempt_centavos: 500_000,
          zero_rated_centavos: 0,
          notes: 'RA 11976 supplementary collection receipt settling AR.',
        });
        break;
      }

      case 'POS_Z_READING': {
        const isNena = lower.includes('nena');
        const gross = isNena ? 1_850_000 : 2_240_000;
        const vatable = isVatRegime ? (isNena ? 1_651_786 : 2_000_000) : 0;
        const vat = isVatRegime ? (isMismatch ? 180_000 : gross - vatable) : 0;
        extractedEntry = makeEntry({
          merchant_or_counterparty: 'POS Terminal 01 Daily Z-Reading',
          tin: null,
          document_number: isNena ? 'GC-NENA-1' : `Z-${shortId}`,
          ra11976_doc_class: 'POS_Z_READING',
          coa_code: '4010',
          payment_channel: isNena ? 'EWALLET' : 'CASH',
          vat_classification: isVatRegime ? 'VATABLE' : 'NON_VAT_RECEIPT',
          gross_centavos: gross,
          vatable_sales_centavos: vatable,
          vat_amount_centavos: vat,
          vat_exempt_centavos: isVatRegime ? 0 : gross,
          zero_rated_centavos: 0,
          notes: 'Daily BIR-accredited POS counter sales Z-Reading.',
        });
        break;
      }

      case 'MARKETPLACE_PAYOUT': {
        extractedEntry = makeEntry({
          merchant_or_counterparty: 'Shopee Philippines Seller Settlement',
          tin: '009-888-777-000',
          document_number: `SHP-${shortId}`,
          ra11976_doc_class: 'SETTLEMENT_STATEMENT',
          coa_code: '4020',
          payment_channel: 'EWALLET',
          vat_classification: isVatRegime ? 'VATABLE' : 'NON_VAT_RECEIPT',
          gross_centavos: 4_480_000,
          vatable_sales_centavos: isVatRegime ? 4_000_000 : 0,
          vat_amount_centavos: isVatRegime ? (isMismatch ? 440_000 : 480_000) : 0,
          vat_exempt_centavos: isVatRegime ? 0 : 4_480_000,
          zero_rated_centavos: 0,
          marketplace_fee_centavos: 280_000,
          notes: 'Marketplace settlement with platform commission deduction.',
        });
        break;
      }

      case 'SUPPLIER_BILL_INVOICE': {
        if (lower.includes('puregold')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Puregold Price Club Wholesale',
            tin: '000-345-678-000',
            document_number: lower.includes('nena') ? 'PG-NENA-2' : `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '5010',
            payment_channel: lower.includes('nena') ? 'EWALLET' : 'AP',
            vat_classification: 'VATABLE',
            gross_centavos: 980_000,
            vatable_sales_centavos: 875_000,
            vat_amount_centavos: isMismatch ? 90_000 : 105_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Wholesale merchandise restock invoice.',
          });
        } else {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Manila Wholesale Supply Corp.',
            tin: '333-444-555-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '5010',
            payment_channel: 'AP',
            vat_classification: 'VATABLE',
            gross_centavos: 672_000,
            vatable_sales_centavos: 600_000,
            vat_amount_centavos: isMismatch ? 60_000 : 72_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Supplier inventory purchase on 30-day trade credit.',
          });
        }
        break;
      }

      case 'EXPENSE_RECEIPT': {
        if (lower.includes('petron') || lower.includes('fuel')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Petron Gas Station EDSA',
            tin: '004-882-910-001',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6050',
            payment_channel: 'CASH',
            vat_classification: 'VATABLE',
            gross_centavos: 168_000,
            vatable_sales_centavos: 150_000,
            vat_amount_centavos: isMismatch ? 15_000 : 18_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Delivery vehicle diesel fuel receipt.',
          });
        } else if (lower.includes('jollibee') || lower.includes('meal')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Jollibee Shaw Blvd',
            tin: '000-512-304-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6080',
            payment_channel: 'CASH',
            vat_classification: 'VATABLE',
            gross_centavos: 67_200,
            vatable_sales_centavos: 60_000,
            vat_amount_centavos: isMismatch ? 5_000 : 7_200,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Staff meal & client meeting expense.',
          });
        } else if (lower.includes('national') || lower.includes('book')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'National Book Store',
            tin: '000-112-880-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6060',
            payment_channel: 'CASH',
            vat_classification: 'VATABLE',
            gross_centavos: 89_600,
            vatable_sales_centavos: 80_000,
            vat_amount_centavos: isMismatch ? 7_000 : 9_600,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Office supplies & receipt booklets.',
          });
        } else {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'SM Supermarket Makati',
            tin: '000-123-456-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6060',
            payment_channel: 'CASH',
            vat_classification: 'VATABLE',
            gross_centavos: 112_000,
            vatable_sales_centavos: 100_000,
            vat_amount_centavos: isMismatch ? 10_000 : 12_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Store supplies and petty cash expense.',
          });
        }
        break;
      }

      case 'UTILITY_RENT_TELECOM': {
        if (lower.includes('pldt') || lower.includes('coworking') || lower.includes('internet')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'PLDT Home Fiber & Coworking',
            tin: '000-488-793-000',
            document_number: lower.includes('carlo') ? 'PLDT-902' : `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6030',
            payment_channel: 'BANK',
            vat_classification: 'VATABLE',
            gross_centavos: 289_900,
            vatable_sales_centavos: 258_839,
            vat_amount_centavos: isMismatch ? 25_000 : 31_061,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: 'Fiber internet and coworking monthly billing.',
          });
        } else if (lower.includes('rent') || lower.includes('lease')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Makati Commercial Lessor',
            tin: '444-555-666-000',
            document_number: `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6010',
            payment_channel: 'BANK',
            vat_classification: 'VATABLE',
            gross_centavos: 2_240_000,
            vatable_sales_centavos: 2_000_000,
            vat_amount_centavos: isMismatch ? 200_000 : 240_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            withholding_tax_centavos: 100_000,
            notes: 'Commercial space lease subject to 5% EWT.',
          });
        } else {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Meralco Bayad Center',
            tin: '000-101-528-000',
            document_number: lower.includes('sample') ? 'MER-SAMPLE' : `SI-${shortId}`,
            ra11976_doc_class: 'INVOICE',
            coa_code: '6020',
            payment_channel: 'BANK',
            vat_classification: 'VATABLE',
            gross_centavos: 448_000,
            vatable_sales_centavos: 400_000,
            vat_amount_centavos: isMismatch ? 40_000 : 48_000,
            vat_exempt_centavos: 0,
            zero_rated_centavos: 0,
            notes: isMismatch
              ? 'Electric utility bill with thermal print VAT rounding variance.'
              : 'Monthly commercial electricity statement.',
          });
        }
        break;
      }

      case 'PAYROLL_STATUTORY_PROOF': {
        extractedEntry = makeEntry({
          merchant_or_counterparty: 'SSS, PhilHealth, Pag-IBIG & Payroll Remittance',
          tin: null,
          document_number: lower.includes('clinic') ? 'GOV-2' : `PR-${shortId}`,
          ra11976_doc_class: 'PAYROLL_RECORD',
          coa_code: '6040',
          payment_channel: 'BANK',
          vat_classification: 'VAT_EXEMPT',
          gross_centavos: 1_240_000,
          vatable_sales_centavos: 0,
          vat_amount_centavos: 0,
          vat_exempt_centavos: 1_240_000,
          zero_rated_centavos: 0,
          notes: 'Payroll and statutory contribution remittance proof.',
        });
        break;
      }

      case 'INVENTORY_FIXED_ASSET': {
        if (lower.includes('inventory') || lower.includes('stock')) {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Ending Merchandise Inventory Count',
            tin: null,
            document_number: `INV-${shortId}`,
            ra11976_doc_class: 'ASSET_INVENTORY_RECORD',
            coa_code: '1200',
            payment_channel: 'NON_CASH',
            vat_classification: 'VAT_EXEMPT',
            gross_centavos: 1_500_000,
            vatable_sales_centavos: 0,
            vat_amount_centavos: 0,
            vat_exempt_centavos: 1_500_000,
            zero_rated_centavos: 0,
            notes: 'Period-end physical merchandise inventory valuation.',
          });
        } else {
          extractedEntry = makeEntry({
            merchant_or_counterparty: 'Commercial Equipment & POS Depreciation',
            tin: null,
            document_number: `DEP-${shortId}`,
            ra11976_doc_class: 'ASSET_INVENTORY_RECORD',
            coa_code: '6090',
            payment_channel: 'NON_CASH',
            vat_classification: 'VAT_EXEMPT',
            gross_centavos: 250_000,
            vatable_sales_centavos: 0,
            vat_amount_centavos: 0,
            vat_exempt_centavos: 250_000,
            zero_rated_centavos: 0,
            notes: 'Monthly depreciation schedule for POS & store equipment.',
          });
        }
        break;
      }

      case 'PRIOR_TAX_OPENING_BALANCE':
      default: {
        extractedEntry = makeEntry({
          merchant_or_counterparty: 'Prior-Period BIR Tax Filing (1701Q / 2550Q)',
          tin: null,
          document_number: `BIR-${shortId}`,
          ra11976_doc_class: 'PRIOR_TAX_FILING',
          coa_code: '2200',
          payment_channel: 'NON_CASH',
          vat_classification: 'VAT_EXEMPT',
          gross_centavos: 350_000,
          vatable_sales_centavos: 0,
          vat_amount_centavos: 0,
          vat_exempt_centavos: 350_000,
          zero_rated_centavos: 0,
          notes: 'Carried-forward prior quarter BIR tax payable balance.',
        });
        break;
      }
    }

    return {
      raw_unreadable_reason: null,
      document_category: category,
      flow_direction: flowDirection,
      entries: [extractedEntry],
      bank_lines: [],
    };
  }

  const aiResult = await callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 4096,
    system: PROMPTS.bookkeepingDocument,
    prompt: wrapUntrustedDocument(
      'bookkeeping_document',
      JSON.stringify({
        expected_category: category,
        tax_regime: taxRegime,
        reference_date: referenceDate ?? toManilaDateString(),
        filename: artifact.original_filename,
      }),
    ),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: BookkeepingDocumentSchema,
  });

  if (
    aiResult.raw_unreadable_reason ||
    (aiResult.entries.length === 0 && aiResult.bank_lines.length === 0)
  ) {
    return {
      raw_unreadable_reason:
        aiResult.raw_unreadable_reason ?? 'No readable bookkeeping lines could be extracted from document.',
      document_category: category,
      flow_direction: flowDirection,
      entries: [],
      bank_lines: [],
    };
  }

  const normalizedEntries = aiResult.entries.map((entry) => {
    const classified = classifyRa11976Document(
      category,
      entry.document_number,
      entry.ra11976_doc_class,
    );
    return {
      ...entry,
      document_category: category,
      flow_direction: flowDirection,
      ra11976_doc_class: classified.ra11976_doc_class,
    };
  });

  return {
    raw_unreadable_reason: null,
    document_category: category,
    flow_direction: flowDirection,
    entries: normalizedEntries,
    bank_lines: aiResult.bank_lines,
  };
}

export async function extractBirShieldArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
): Promise<z.infer<typeof BirShieldExtractionSchema>> {
  if (!isGeminiConfigured()) {
    const lower = artifact.original_filename.toLowerCase();
    const today = toManilaDateString();
    const quarterStart = addDaysToManilaDate(today, -90);
    if (lower.includes('unreadable') || lower.includes('blur')) {
      return { raw_unreadable_reason: 'BIR Form 2307 / CMS document is blurry or unreadable.', items: [] };
    }
    if (lower.includes('cms') || lower.includes('open-case') || lower.includes('subpoena') || lower.includes('loa')) {
      return {
        raw_unreadable_reason: null,
        items: [
          {
            item_kind: 'CMS_OPEN_CASE',
            counterparty_or_agency: lower.includes('loa') || lower.includes('subpoena') ? 'BIR RDO eLA / Subpoena' : 'BIR RDO CMS Printout',
            tin: '000-000-000-000',
            atc_code: null,
            form_code: lower.includes('loa') ? 'eLA-1701' : lower.includes('2551') ? '2551Q' : '1701Q',
            period_start: quarterStart,
            period_end: today,
            income_payment_centavos: 0,
            tax_withheld_centavos: 0,
            basic_tax_due_centavos: lower.includes('proof') ? 0 : 120_000,
            billed_lgu_assessment_centavos: 0,
            is_invoicing_lapse: false,
            notes: 'Extracted from uploaded RDO CMS notice.',
          },
        ],
      };
    }
    if (lower.includes('ebir') || lower.includes('proof')) {
      return {
        raw_unreadable_reason: null,
        items: [
          {
            item_kind: 'EBIR_PROOF',
            counterparty_or_agency: 'BIR eBIRForms Confirmation',
            tin: '000-000-000-000',
            atc_code: null,
            form_code: '1701Q',
            period_start: quarterStart,
            period_end: today,
            income_payment_centavos: 0,
            tax_withheld_centavos: 0,
            basic_tax_due_centavos: 0,
            billed_lgu_assessment_centavos: 0,
            is_invoicing_lapse: false,
            notes: 'Tax Return Receipt Confirmation email proof.',
          },
        ],
      };
    }
    if (lower.includes('lgu') || lower.includes('mayor') || lower.includes('bpls')) {
      return {
        raw_unreadable_reason: null,
        items: [
          {
            item_kind: 'LGU_RENEWAL',
            counterparty_or_agency: 'City Treasurer Business Permit Billing',
            tin: null,
            atc_code: null,
            form_code: 'BPLS-LBT',
            period_start: quarterStart,
            period_end: today,
            income_payment_centavos: 120_000_000, // PHP 1,200,000 declared gross
            tax_withheld_centavos: 0,
            basic_tax_due_centavos: 0,
            billed_lgu_assessment_centavos: 2_600_000, // Billed PHP 26,000 vs ~16,000 expected
            is_invoicing_lapse: false,
            notes: 'Q1 Business Permit Assessment Sheet.',
          },
        ],
      };
    }
    return {
      raw_unreadable_reason: null,
      items: [
        {
          item_kind: 'FORM_2307',
          counterparty_or_agency: lower.includes('tiktok') ? 'TikTok Shop Philippines' : lower.includes('hmo') ? 'Maxicare Healthcare Corp' : 'Shopee Philippines Inc.',
          tin: lower.includes('tiktok') ? '009-712-450-000' : '008-941-220-000',
          atc_code: lower.includes('hmo') ? 'WI160' : 'WI640',
          form_code: '2307',
          period_start: quarterStart,
          period_end: today,
          income_payment_centavos: 48_000_000, // PHP 480,000
          tax_withheld_centavos: lower.includes('hmo') ? 960_000 : 240_000, // 2% or 0.5% effective
          basic_tax_due_centavos: 0,
          billed_lgu_assessment_centavos: 0,
          is_invoicing_lapse: false,
          notes: 'Extracted BIR Form 2307 CWT certificate.',
        },
      ],
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 2048,
    system: PROMPTS.birShieldDocument,
    prompt: wrapUntrustedDocument('bir_shield_document', JSON.stringify({ filename: artifact.original_filename })),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: BirShieldExtractionSchema,
  });
}

export async function extractLegalShieldArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
  workflowHint: 'SINGIL_COLLECTION' | 'DOLE_HR_SHIELD' | 'KONTRATA_SCAN',
): Promise<z.infer<typeof LegalShieldExtractionSchema>> {
  if (!isGeminiConfigured()) {
    const today = toManilaDateString();
    const overdueDate = addDaysToManilaDate(today, -60);
    const lower = artifact.original_filename.toLowerCase();
    if (lower.includes('unreadable') || lower.includes('blur')) {
      return { raw_unreadable_reason: 'Contract or receivable scan is unreadable.', items: [] };
    }
    if (workflowHint === 'DOLE_HR_SHIELD' || lower.includes('nte') || lower.includes('incident') || lower.includes('prob')) {
      return {
        raw_unreadable_reason: null,
        items: [
          {
            workflow_mode: 'DOLE_HR_SHIELD',
            counterparty_name: lower.includes('prob') ? 'Rico Navarro (Store Cashier)' : 'Marco Villanueva (Delivery Driver)',
            counterparty_tin_or_id: null,
            counterparty_address: 'Quezon City, Metro Manila',
            complainant_city: 'Quezon City',
            respondent_city: 'Quezon City',
            same_city_barangay: false,
            is_corporate_counterparty: false,
            document_ref: lower.includes('prob') ? 'ART-296-KPI' : 'INCIDENT-NTE-01',
            issue_date: today,
            due_or_dishonor_date: null,
            principal_centavos: 0,
            partial_paid_centavos: 0,
            stipulated_interest_bps: 0,
            annual_escalation_bps: 0,
            lease_years: 1,
            cusa_monthly_centavos: 0,
            clause_or_charge_summary: lower.includes('prob')
              ? 'Day-1 Probationary Employment Contract & Art. 296 KPI Standards (Month 3 & Month 5 evaluation).'
              : 'Habitual unexcused absences and unremitted COD cash drawer variance of PHP 3,500.',
          },
        ],
      };
    }
    if (workflowHint === 'KONTRATA_SCAN' || lower.includes('lease') || lower.includes('contract')) {
      return {
        raw_unreadable_reason: null,
        items: [
          {
            workflow_mode: 'KONTRATA_SCAN',
            counterparty_name: 'Metro Commercial Plaza Lessor Corp.',
            counterparty_tin_or_id: '007-412-900-000',
            counterparty_address: 'Ortigas Center, Pasig City',
            complainant_city: 'Pasig City',
            respondent_city: 'Pasig City',
            same_city_barangay: false,
            is_corporate_counterparty: true,
            document_ref: 'LEASE-2026-ORD',
            issue_date: today,
            due_or_dishonor_date: null,
            principal_centavos: 4_500_000, // PHP 45,000/mo base rent
            partial_paid_centavos: 0,
            stipulated_interest_bps: 800,
            annual_escalation_bps: 800, // 8% compounding escalation
            lease_years: 3,
            cusa_monthly_centavos: 650_000, // PHP 6,500 CUSA
            clause_or_charge_summary: 'PRE-TERM FORFEITURE + 8% annual rent escalation + unilateral CUSA pass-through without audit.',
          },
        ],
      };
    }
    return {
      raw_unreadable_reason: null,
      items: [
        {
          workflow_mode: 'SINGIL_COLLECTION',
          counterparty_name: lower.includes('pdc') || lower.includes('check') ? 'Dante Hardware Subcon Trading' : 'Suki Wholesaler Marikina',
          counterparty_tin_or_id: null,
          counterparty_address: 'Brgy. Concepcion, Marikina City',
          complainant_city: 'Pasig City',
          respondent_city: 'Marikina City',
          same_city_barangay: false,
          is_corporate_counterparty: false,
          document_ref: lower.includes('pdc') || lower.includes('check') ? 'PDC-BDO-009812 (DAIF)' : 'DR-2026-441',
          issue_date: addDaysToManilaDate(today, -90),
          due_or_dishonor_date: overdueDate,
          principal_centavos: 8_500_000, // PHP 85,000
          partial_paid_centavos: 1_000_000, // PHP 10,000 paid -> PHP 75k balance
          stipulated_interest_bps: 600,
          annual_escalation_bps: 0,
          lease_years: 1,
          cusa_monthly_centavos: 0,
          clause_or_charge_summary: lower.includes('pdc') || lower.includes('check')
            ? 'Dishonored BDO Post-Dated Check (BP 22 DAIF stamp) for hardware supplies.'
            : 'Unpaid carbon Delivery Receipt balance past 60 days.',
        },
      ],
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 2048,
    system: PROMPTS.legalShieldDocument,
    prompt: wrapUntrustedDocument('legal_shield_document', JSON.stringify({ workflow_hint: workflowHint, filename: artifact.original_filename })),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: LegalShieldExtractionSchema,
  });
}

export async function extractPresyoBomArtifact(
  artifact: UploadedArtifactRecord,
  bytes: Uint8Array,
): Promise<z.infer<typeof PresyoBomExtractionSchema>> {
  if (!isGeminiConfigured()) {
    const lower = artifact.original_filename.toLowerCase();
    if (lower.includes('unreadable') || lower.includes('blur')) {
      return { raw_unreadable_reason: 'Supplier receipt or recipe card is unreadable.', items: [] };
    }
    return {
      raw_unreadable_reason: null,
      items: [
        {
          sku_or_dish_name: lower.includes('food') ? 'Pork Sisig Bilao + Rice Meal' : '2-Pc Serum Skincare Bundle',
          ingredient_summary: lower.includes('food')
            ? '220g Pork Mask/Belly AP, 35g Red Onion, Calamansi, Egg, Microwavable Tub'
            : '2x 30ml Bottle Serum (Supplier Lot), Bubble Wrap, Corrugated Box, Thank-You Card',
          ap_raw_cost_centavos: 6_800,
          yield_pct: lower.includes('food') ? 76 : 98,
          packaging_centavos: 1_100,
          q_factor_centavos: 350,
          current_selling_price_centavos: 14_900, // PHP 149 -> exposes hidden fee/yield bleed!
          target_net_margin_pct: 25,
          previous_ap_cost_centavos: 5_800,
        },
      ],
    };
  }

  return callGeminiObject({
    modelId: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
    temperature: 0.0,
    maxTokens: 2048,
    system: PROMPTS.presyoBomDocument,
    prompt: wrapUntrustedDocument('presyo_bom_document', JSON.stringify({ filename: artifact.original_filename })),
    files: [{ bytes, mimeType: artifact.mime_type }],
    schema: PresyoBomExtractionSchema,
  });
}
