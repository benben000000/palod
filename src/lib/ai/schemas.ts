import { z } from 'zod';

export const ReceiptExtractionSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  merchant_name: z.string().min(1).max(160),
  tin: z.string().regex(/^\d{3}-\d{3}-\d{3}(-\d{3,5})?$/).nullable(),
  or_si_number: z.string().max(64).nullable(),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bir_category: z.enum([
    'COST_OF_GOODS',
    'SUPPLIES',
    'UTILITIES',
    'RENT',
    'SALARIES_WAGES',
    'TRANSPORT_FUEL',
    'MEALS_REPRESENTATION',
    'MARKETING_ADS',
    'REPAIRS_MAINTENANCE',
    'TAXES_LICENSES',
    'OTHER_OPEX',
  ]),
  vat_classification: z.enum(['VATABLE', 'VAT_EXEMPT', 'ZERO_RATED', 'NON_VAT_RECEIPT']),
  gross_centavos: z.number().int().nonnegative(),
  vatable_sales_centavos: z.number().int().nonnegative(),
  vat_amount_centavos: z.number().int().nonnegative(),
  vat_exempt_centavos: z.number().int().nonnegative(),
  zero_rated_centavos: z.number().int().nonnegative(),
  confidence_score: z.number().min(0).max(1),
});

export const BankStatementPageSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  rows: z.array(
    z.object({
      transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      description: z.string().min(1).max(300),
      reference_no: z.string().max(80).nullable(),
      debit_centavos: z.number().int().nonnegative(),
      credit_centavos: z.number().int().nonnegative(),
      running_balance_centavos: z.number().int().nullable(),
    }),
  ),
});

export const PnlInsightsSchema = z.object({
  executive_summary: z.string().max(600),
  top_expense_drivers: z.array(z.string().max(240)).min(1).max(5),
  anomaly_alerts: z.array(z.string().max(240)).max(5),
  tax_regime_tip: z.string().max(350),
});

export const SevenDayPostsSchema = z.object({
  visual_product_summary: z.string().max(300),
  posts: z
    .array(
      z.object({
        day_index: z.number().int().min(1).max(7),
        platform: z.enum(['FACEBOOK', 'INSTAGRAM', 'TIKTOK']),
        content_angle: z.string().max(80),
        headline_or_hook: z.string().max(180),
        taglish_caption: z.string().max(900),
        english_caption: z.string().max(900),
        hashtags: z.array(z.string().max(40)).min(3).max(10),
        cta_text: z.string().max(120),
      }),
    )
    .length(7),
});

export const PromoAdHooksSchema = z.object({
  variations: z
    .array(
      z.object({
        day_index: z.number().int().min(1).max(5),
        platform: z.enum(['FACEBOOK', 'INSTAGRAM', 'TIKTOK']),
        content_angle: z.enum(['AWARENESS', 'URGENCY', 'SOCIAL_PROOF', 'BUNDLE_DEAL', 'OBJECTION_HANDLER']),
        headline_or_hook: z.string().max(180),
        taglish_caption: z.string().max(900),
        english_caption: z.string().max(900),
        hashtags: z.array(z.string().max(40)).min(2).max(8),
        cta_text: z.string().max(120),
      }),
    )
    .length(5),
});

export const ThirtyDayCalendarSchema = z.object({
  calendar: z
    .array(
      z.object({
        day_index: z.number().int().min(1).max(30),
        scheduled_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        platform: z.enum(['FACEBOOK', 'INSTAGRAM', 'TIKTOK']),
        content_angle: z.string().max(80),
        headline_or_hook: z.string().max(180),
        taglish_caption: z.string().max(900),
        english_caption: z.string().max(900),
        hashtags: z.array(z.string().max(40)).min(2).max(8),
        cta_text: z.string().max(120),
      }),
    )
    .length(30),
});

export const DtrPageSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  entries: z.array(
    z.object({
      employee_name_raw: z.string().min(1).max(120),
      work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      time_in: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
      time_out: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
      break_minutes: z.number().int().min(0).max(240).default(60),
      day_type: z.enum(['REGULAR', 'REST_DAY', 'SPECIAL_HOLIDAY', 'REGULAR_HOLIDAY']).default('REGULAR'),
      confidence_score: z.number().min(0).max(1),
    }),
  ),
});

export const BOOKKEEPING_DOCUMENT_CATEGORIES = [
  'SALES_SERVICE_INVOICE',
  'OFFICIAL_COLLECTION_RECEIPT',
  'POS_Z_READING',
  'MARKETPLACE_PAYOUT',
  'SUPPLIER_BILL_INVOICE',
  'EXPENSE_RECEIPT',
  'UTILITY_RENT_TELECOM',
  'PAYROLL_STATUTORY_PROOF',
  'BANK_EWALLET_STATEMENT',
  'INVENTORY_FIXED_ASSET',
  'PRIOR_TAX_OPENING_BALANCE',
] as const;

export const BOOKKEEPING_COA_CODES = [
  '1010', '1020', '1030', '1100', '1200', '1300', '1400', '1500', '1510',
  '2010', '2100', '2200', '2300', '2310',
  '3010', '3020',
  '4010', '4020', '4090',
  '5010',
  '6010', '6020', '6030', '6040', '6050', '6060', '6070', '6080', '6090',
  '7010',
] as const;

export const BOOKKEEPING_RA11976_CLASSES = [
  'INVOICE',
  'SUPPLEMENTARY_RECEIPT',
  'POS_Z_READING',
  'SETTLEMENT_STATEMENT',
  'BANK_STATEMENT',
  'PAYROLL_RECORD',
  'ASSET_INVENTORY_RECORD',
  'PRIOR_TAX_FILING',
] as const;

export const BOOKKEEPING_PAYMENT_CHANNELS = [
  'CASH',
  'BANK',
  'EWALLET',
  'AR',
  'AP',
  'NON_CASH',
] as const;

export const BookkeepingExtractedEntrySchema = z.object({
  merchant_or_counterparty: z.string().min(1).max(200),
  tin: z.string().regex(/^\d{3}-\d{3}-\d{3}(-\d{3,5})?$/).nullable(),
  document_number: z.string().max(80).nullable(),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ra11976_doc_class: z.enum(BOOKKEEPING_RA11976_CLASSES),
  coa_code: z.enum(BOOKKEEPING_COA_CODES),
  payment_channel: z.enum(BOOKKEEPING_PAYMENT_CHANNELS),
  vat_classification: z.enum(['VATABLE', 'VAT_EXEMPT', 'ZERO_RATED', 'NON_VAT_RECEIPT']),
  gross_centavos: z.number().int().nonnegative(),
  vatable_sales_centavos: z.number().int().nonnegative(),
  vat_amount_centavos: z.number().int().nonnegative(),
  vat_exempt_centavos: z.number().int().nonnegative(),
  zero_rated_centavos: z.number().int().nonnegative(),
  withholding_tax_centavos: z.number().int().nonnegative().default(0),
  marketplace_fee_centavos: z.number().int().nonnegative().default(0),
  confidence_score: z.number().min(0).max(1),
  notes: z.string().max(400).nullable().optional(),
});

export const BookkeepingBankLineSchema = z.object({
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1).max(300),
  reference_no: z.string().max(80).nullable(),
  debit_centavos: z.number().int().nonnegative(),
  credit_centavos: z.number().int().nonnegative(),
  running_balance_centavos: z.number().int().nullable(),
});

export const BookkeepingDocumentSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  document_category: z.enum(BOOKKEEPING_DOCUMENT_CATEGORIES),
  entries: z.array(BookkeepingExtractedEntrySchema),
  bank_lines: z.array(BookkeepingBankLineSchema).default([]),
});

export type BookkeepingDocumentExtraction = z.infer<typeof BookkeepingDocumentSchema>;

export const BirShieldExtractionSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  items: z.array(
    z.object({
      item_kind: z.enum(['FORM_2307', 'CMS_OPEN_CASE', 'EBIR_PROOF', 'LGU_RENEWAL']),
      counterparty_or_agency: z.string().min(1).max(200),
      tin: z.string().regex(/^\d{3}-\d{3}-\d{3}(-\d{3,5})?$/).nullable(),
      atc_code: z.string().max(16).nullable(),
      form_code: z.string().max(32).nullable(),
      period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      income_payment_centavos: z.number().int().nonnegative(),
      tax_withheld_centavos: z.number().int().nonnegative(),
      basic_tax_due_centavos: z.number().int().nonnegative().default(0),
      billed_lgu_assessment_centavos: z.number().int().nonnegative().default(0),
      is_invoicing_lapse: z.boolean().default(false),
      notes: z.string().max(400).nullable().optional(),
    }),
  ),
});

export const LegalShieldExtractionSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  items: z.array(
    z.object({
      workflow_mode: z.enum(['SINGIL_COLLECTION', 'DOLE_HR_SHIELD', 'KONTRATA_SCAN']),
      counterparty_name: z.string().min(1).max(200),
      counterparty_tin_or_id: z.string().max(80).nullable().optional(),
      counterparty_address: z.string().max(260).nullable().optional(),
      complainant_city: z.string().max(80).nullable().optional(),
      respondent_city: z.string().max(80).nullable().optional(),
      same_city_barangay: z.boolean().default(false),
      is_corporate_counterparty: z.boolean().default(false),
      document_ref: z.string().max(80).nullable().optional(),
      issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      due_or_dishonor_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      principal_centavos: z.number().int().nonnegative().default(0),
      partial_paid_centavos: z.number().int().nonnegative().default(0),
      stipulated_interest_bps: z.number().int().nonnegative().default(600),
      annual_escalation_bps: z.number().int().nonnegative().default(0),
      lease_years: z.number().int().positive().default(3),
      cusa_monthly_centavos: z.number().int().nonnegative().default(0),
      clause_or_charge_summary: z.string().min(1).max(600),
    }),
  ),
});

export const PresyoBomExtractionSchema = z.object({
  raw_unreadable_reason: z.string().nullable(),
  items: z.array(
    z.object({
      sku_or_dish_name: z.string().min(1).max(160),
      ingredient_summary: z.string().min(1).max(400),
      ap_raw_cost_centavos: z.number().int().nonnegative(),
      yield_pct: z.number().int().min(1).max(100).default(85),
      packaging_centavos: z.number().int().nonnegative().default(0),
      q_factor_centavos: z.number().int().nonnegative().default(0),
      current_selling_price_centavos: z.number().int().nonnegative(),
      target_net_margin_pct: z.number().int().min(5).max(60).default(25),
      previous_ap_cost_centavos: z.number().int().nonnegative().optional(),
    }),
  ),
});
export type BookkeepingExtractedEntry = z.infer<typeof BookkeepingExtractedEntrySchema>;
