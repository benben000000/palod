import { toManilaDateString } from '@/lib/time';
import {
  type BookkeepingEntryInput,
  type CoaCode,
  DOCUMENT_CATEGORY_MAP,
  type DocumentCategoryCode,
  type EntryProvenance,
  type FlowDirection,
  type PaymentChannel,
  type Ra11976DocClass,
} from './bookkeeping-types';
import { classifyRa11976Document, splitInclusiveVat, type TaxRegime } from './vat-pnl';

export const MAX_BOOKKEEPING_CSV_ROWS = 5_000;

export type DetectedCsvFormat =
  | 'SHOPEE_INCOME'
  | 'TIKTOK_SETTLEMENT'
  | 'LAZADA_STATEMENT'
  | 'PH_BANK_EWALLET'
  | 'LEGACY_POSITIONAL';

export type MappedCsvEntryInput = BookkeepingEntryInput & {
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

export interface MappedCsvBankLine {
  transaction_date: string;
  description: string;
  reference_no: string | null;
  debit_centavos: number;
  credit_centavos: number;
  running_balance_centavos: number | null;
}

export interface CsvMappingResult {
  format: DetectedCsvFormat;
  rowCount: number;
  entries: MappedCsvEntryInput[];
  bankLines: MappedCsvBankLine[];
  shippingClawbackCentavos: number;
}

export function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const cleaned = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Pure string-based signed centavo parser (Law 2: zero float * 100 drift).
 * Handles PHP symbols, commas, whitespace, leading +/-, and accounting parentheses `(123.45)`.
 */
export function parseSignedPhpCentavos(raw: string | undefined): number {
  if (!raw) return 0;
  let s = raw.trim();
  if (!s || s === '-' || s === '--') return 0;

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[₱,\s]|PHP|php/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  const match = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!match) return 0;

  const whole = Number(match[1]);
  const fracRaw = match[2] ?? '';
  const centsTwo = fracRaw.padEnd(2, '0').slice(0, 2);
  let cents = whole * 100 + Number(centsTwo);
  if (fracRaw.length > 2 && Number(fracRaw[2]) >= 5) {
    cents += 1;
  }
  const signed = negative ? -cents : cents;
  return signed === 0 ? 0 : signed;
}

export function parseCsvMoneyCentavos(raw: string | undefined): number {
  return Math.max(0, parseSignedPhpCentavos(raw));
}

export function parseCsvNullableMoneyCentavos(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = raw.replace(/[₱,\s()\-+]|PHP|php/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  return parseSignedPhpCentavos(raw);
}

/**
 * Parses common PH marketplace & bank CSV date formats strictly into YYYY-MM-DD calendar strings
 * without converting through UTC ISO slices (Law 4).
 */
export function parseManilaCsvDate(raw: string | undefined, fallbackDate: string): string {
  const s = (raw ?? '').trim();
  if (!s) return fallbackDate;

  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const slashMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    let month = a;
    let day = b;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return fallbackDate;
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildHeaderIndex(headers: string[]): Map<string, number> {
  const map = new Map<string, number>();
  headers.forEach((h, idx) => {
    const norm = normalizeHeader(h);
    if (norm && !map.has(norm)) {
      map.set(norm, idx);
    }
  });
  return map;
}

function findHeaderCol(headerMap: Map<string, number>, candidates: readonly string[]): number {
  for (const cand of candidates) {
    const exact = headerMap.get(cand);
    if (exact !== undefined) return exact;
  }
  for (const cand of candidates) {
    for (const [key, idx] of headerMap.entries()) {
      if (key.includes(cand)) return idx;
    }
  }
  return -1;
}

function splitVatForRegime(
  grossCentavos: number,
  taxRegime: TaxRegime,
  isVatableApplicable: boolean,
): { vatable_sales_centavos: number; vat_amount_centavos: number; vat_exempt_centavos: number } {
  if (isVatableApplicable && taxRegime === 'VAT_12' && grossCentavos > 0) {
    const split = splitInclusiveVat(grossCentavos);
    return {
      vatable_sales_centavos: split.vatable_sales_centavos,
      vat_amount_centavos: split.vat_amount_centavos,
      vat_exempt_centavos: 0,
    };
  }
  return {
    vatable_sales_centavos: 0,
    vat_amount_centavos: 0,
    vat_exempt_centavos: Math.max(0, grossCentavos),
  };
}

function mapLegacyPositionalRow(params: {
  cols: string[];
  category: DocumentCategoryCode;
  artifactId: string;
  taxRegime: TaxRegime;
  rowIndex: number;
  fallbackDate: string;
}): MappedCsvEntryInput {
  const { cols, category, artifactId, taxRegime, rowIndex, fallbackDate } = params;
  const txDate = parseManilaCsvDate(cols[0], fallbackDate);
  const catMeta = DOCUMENT_CATEGORY_MAP[category];
  const description = cols[1]?.trim() || `${catMeta.label} #${rowIndex + 1}`;
  const referenceNo = cols[2]?.trim() || null;
  const debit = parseCsvMoneyCentavos(cols[3]);
  const credit = parseCsvMoneyCentavos(cols[4]);

  let flowDirection = catMeta.flow_direction;
  let gross = 0;
  let coaCode: CoaCode = catMeta.default_coa_code;
  let paymentChannel: PaymentChannel = 'BANK';

  if (category === 'MARKETPLACE_PAYOUT') {
    if (credit > 0 && debit === 0) {
      flowDirection = 'INCOMING';
      gross = credit;
      coaCode = '4020';
      paymentChannel = 'EWALLET';
    } else {
      flowDirection = 'OUTGOING';
      gross = debit > 0 ? debit : credit;
      paymentChannel = 'EWALLET';
      if (/inventory|supplier|restock|cogs|merchandise/i.test(description)) {
        coaCode = '5010';
      } else if (/shipping|j&t|lbc|packaging|freight/i.test(description)) {
        coaCode = '6080';
      } else {
        coaCode = '6070';
      }
    }
  } else if (catMeta.flow_direction === 'INCOMING') {
    flowDirection = 'INCOMING';
    gross = credit > 0 ? credit : debit;
    coaCode = catMeta.default_coa_code;
    paymentChannel = category === 'POS_Z_READING' ? 'CASH' : 'BANK';
  } else if (catMeta.flow_direction === 'OUTGOING') {
    flowDirection = 'OUTGOING';
    gross = debit > 0 ? debit : credit;
    coaCode = catMeta.default_coa_code;
    paymentChannel = 'BANK';
  } else {
    flowDirection = catMeta.flow_direction;
    gross = Math.max(debit, credit);
    coaCode = category === 'PRIOR_TAX_OPENING_BALANCE' ? '2200' : catMeta.default_coa_code;
    paymentChannel = 'NON_CASH';
  }

  const ra11976 = classifyRa11976Document(category, referenceNo);
  const isVatableRegime =
    category !== 'PAYROLL_STATUTORY_PROOF' &&
    category !== 'PRIOR_TAX_OPENING_BALANCE' &&
    !(category === 'OFFICIAL_COLLECTION_RECEIPT' && coaCode === '1100');
  const vat = splitVatForRegime(gross, taxRegime, isVatableRegime);

  return {
    source_artifact_id: artifactId,
    document_category: category,
    flow_direction: flowDirection,
    ra11976_doc_class: ra11976.ra11976_doc_class,
    merchant_or_counterparty: description,
    tin: null,
    document_number: referenceNo,
    transaction_date: txDate,
    coa_code: coaCode,
    payment_channel: paymentChannel,
    gross_centavos: gross,
    vatable_sales_centavos: vat.vatable_sales_centavos,
    vat_amount_centavos: vat.vat_amount_centavos,
    vat_exempt_centavos: vat.vat_exempt_centavos,
    zero_rated_centavos: 0,
    withholding_tax_centavos: 0,
    shipping_clawback_centavos: 0,
    provenance: 'CSV_IMPORTED',
    is_informal_cash: false,
    confidence_score: 0.99,
    math_mismatch: false,
    duplicate_suspect: false,
    needs_review: false,
    include_in_books: true,
    notes: 'Imported from structured CSV schedule.',
  };
}

export function detectAndMapBookkeepingCsv(params: {
  bytes: Uint8Array;
  category: DocumentCategoryCode;
  artifactId: string;
  taxRegime: TaxRegime;
  referenceDate?: string;
}): CsvMappingResult {
  const { bytes, category, artifactId, taxRegime, referenceDate } = params;
  const fallbackDate =
    referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
      ? referenceDate
      : toManilaDateString();

  const lines = parseCsvLines(Buffer.from(bytes).toString('utf8'));
  if (lines.length === 0) {
    return {
      format: 'LEGACY_POSITIONAL',
      rowCount: 0,
      entries: [],
      bankLines: [],
      shippingClawbackCentavos: 0,
    };
  }

  const firstCell = (lines[0]?.[0] ?? '').trim();
  const startsWithDateRow = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(firstCell);
  const rawHeaders = startsWithDateRow ? [] : lines[0] ?? [];
  const dataRows = startsWithDateRow ? lines : lines.slice(1);
  const headerMap = buildHeaderIndex(rawHeaders);
  const normList = rawHeaders.map(normalizeHeader);

  const hasHeader = (needle: string) => normList.some((h) => h.includes(needle));

  // 1. Shopee Seller Centre Income CSV
  const isShopee =
    hasHeader('order id') &&
    (hasHeader('total released amount') ||
      hasHeader('escrow amount') ||
      hasHeader('merchandise subtotal') ||
      hasHeader('product price') ||
      hasHeader('commission fee'));

  if (isShopee) {
    const colOrderId = findHeaderCol(headerMap, ['order id']);
    const colDate = findHeaderCol(headerMap, [
      'payout completed date',
      'completion date',
      'order creation date',
      'transaction date',
      'date',
    ]);
    const colBuyer = findHeaderCol(headerMap, ['username buyer', 'buyer username', 'store name', 'product name']);
    const colMerch = findHeaderCol(headerMap, [
      'merchandise subtotal',
      'original price',
      'product price',
      'total buyer payment',
      'gross sales',
    ]);
    const colReleased = findHeaderCol(headerMap, ['total released amount', 'escrow amount', 'net payout']);
    const colComm = findHeaderCol(headerMap, ['commission fee']);
    const colService = findHeaderCol(headerMap, ['service fee']);
    const colTxFee = findHeaderCol(headerMap, ['transaction fee']);
    const colCampaign = findHeaderCol(headerMap, ['voucher', 'campaign fee', 'seller coin']);
    const colSellerShip = findHeaderCol(headerMap, [
      'actual shipping fee',
      'shipping fee charged by courier',
      'seller shipping fee',
      'estimated shipping fee',
    ]);
    const colBuyerShip = findHeaderCol(headerMap, [
      'buyer paid shipping fee',
      'shipping fee paid by buyer',
    ]);
    const colShipRebate = findHeaderCol(headerMap, [
      'shipping rebate from shopee',
      'shopee shipping rebate',
      'shipping rebate',
    ]);
    const colWht = findHeaderCol(headerMap, ['withholding tax', 'bir withholding tax', 'income tax']);

    let totalShippingClawback = 0;
    const entries: MappedCsvEntryInput[] = dataRows.map((cols, idx) => {
      const orderId = (colOrderId >= 0 ? cols[colOrderId] : '')?.trim() || `SHP-${idx + 1}`;
      const buyer = (colBuyer >= 0 ? cols[colBuyer] : '')?.trim();
      const txDate = parseManilaCsvDate(colDate >= 0 ? cols[colDate] : undefined, fallbackDate);

      const commFee = Math.abs(colComm >= 0 ? parseSignedPhpCentavos(cols[colComm]) : 0);
      const serviceFee = Math.abs(colService >= 0 ? parseSignedPhpCentavos(cols[colService]) : 0);
      const txFee = Math.abs(colTxFee >= 0 ? parseSignedPhpCentavos(cols[colTxFee]) : 0);
      const campaignFee = Math.abs(colCampaign >= 0 ? parseSignedPhpCentavos(cols[colCampaign]) : 0);

      const sellerShip = Math.abs(colSellerShip >= 0 ? parseSignedPhpCentavos(cols[colSellerShip]) : 0);
      const buyerShip = Math.abs(colBuyerShip >= 0 ? parseSignedPhpCentavos(cols[colBuyerShip]) : 0);
      const shipRebate = Math.abs(colShipRebate >= 0 ? parseSignedPhpCentavos(cols[colShipRebate]) : 0);
      const shippingClawback = Math.max(0, sellerShip - (buyerShip + shipRebate));
      totalShippingClawback += shippingClawback;

      const whtRaw = Math.abs(colWht >= 0 ? parseSignedPhpCentavos(cols[colWht]) : 0);
      const platformFees = commFee + serviceFee + txFee + campaignFee + shippingClawback;
      const releasedAmt = Math.max(0, colReleased >= 0 ? parseSignedPhpCentavos(cols[colReleased]) : 0);
      const merchGross = Math.max(0, colMerch >= 0 ? parseSignedPhpCentavos(cols[colMerch]) : 0);
      const gross = merchGross > 0 ? merchGross : releasedAmt + platformFees + whtRaw;

      const clampedWht = Math.min(gross, whtRaw);
      const clampedFees = Math.min(Math.max(0, gross - clampedWht), platformFees);
      const vat = splitVatForRegime(gross, taxRegime, true);

      return {
        source_artifact_id: artifactId,
        document_category: 'MARKETPLACE_PAYOUT',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'SETTLEMENT_STATEMENT',
        merchant_or_counterparty: buyer ? `Shopee Order (${buyer})` : `Shopee Seller Order ${orderId}`,
        tin: null,
        document_number: orderId,
        transaction_date: txDate,
        coa_code: '4020',
        payment_channel: 'EWALLET',
        gross_centavos: gross,
        vatable_sales_centavos: vat.vatable_sales_centavos,
        vat_amount_centavos: vat.vat_amount_centavos,
        vat_exempt_centavos: vat.vat_exempt_centavos,
        zero_rated_centavos: 0,
        withholding_tax_centavos: clampedWht,
        marketplace_fee_centavos: clampedFees,
        shipping_clawback_centavos: shippingClawback,
        provenance: 'CSV_IMPORTED',
        is_informal_cash: false,
        confidence_score: 0.99,
        math_mismatch: false,
        duplicate_suspect: false,
        needs_review: false,
        include_in_books: true,
        notes:
          shippingClawback > 0
            ? `Shopee Income CSV · Shipping clawback: ₱${(shippingClawback / 100).toFixed(2)}`
            : 'Imported from Shopee Seller Centre Income CSV.',
      };
    });

    return {
      format: 'SHOPEE_INCOME',
      rowCount: dataRows.length,
      entries,
      bankLines: [],
      shippingClawbackCentavos: totalShippingClawback,
    };
  }

  // 2. TikTok Shop Settlement CSV
  const isTiktok =
    (hasHeader('order/adjustment id') || hasHeader('statement id') || hasHeader('order id')) &&
    (hasHeader('total settlement amount') ||
      hasHeader('tiktok shop commission fee') ||
      hasHeader('affiliate commission') ||
      hasHeader('subtotal after seller discounts') ||
      hasHeader('gross sales'));

  if (isTiktok) {
    const colOrderId = findHeaderCol(headerMap, ['order/adjustment id', 'order id', 'statement id']);
    const colDate = findHeaderCol(headerMap, [
      'statement date',
      'settlement date',
      'order settled time',
      'order created time',
      'transaction date',
      'date',
    ]);
    const colGross = findHeaderCol(headerMap, [
      'subtotal after seller discounts',
      'gross sales',
      'product subtotal',
      'total revenue',
    ]);
    const colSettle = findHeaderCol(headerMap, ['total settlement amount', 'settlement amount', 'net payout']);
    const colComm = findHeaderCol(headerMap, ['tiktok shop commission fee', 'commission fee', 'platform commission']);
    const colAff = findHeaderCol(headerMap, ['affiliate commission', 'creator commission']);
    const colPayFee = findHeaderCol(headerMap, ['payment fee', 'transaction fee', 'handling fee']);
    const colActualShip = findHeaderCol(headerMap, ['actual shipping fee', 'seller shipping fee', 'shipping fee charged']);
    const colBuyerShip = findHeaderCol(headerMap, ['customer shipping fee', 'platform shipping subsidy', 'buyer shipping fee']);
    const colClawbackDirect = findHeaderCol(headerMap, ['shipping clawback', 'shipping fee deduction']);
    const colWht = findHeaderCol(headerMap, ['withholding tax', 'income tax withheld', 'bir tax']);

    let totalShippingClawback = 0;
    const entries: MappedCsvEntryInput[] = dataRows.map((cols, idx) => {
      const orderId = (colOrderId >= 0 ? cols[colOrderId] : '')?.trim() || `TT-${idx + 1}`;
      const txDate = parseManilaCsvDate(colDate >= 0 ? cols[colDate] : undefined, fallbackDate);

      const commFee = Math.abs(colComm >= 0 ? parseSignedPhpCentavos(cols[colComm]) : 0);
      const affFee = Math.abs(colAff >= 0 ? parseSignedPhpCentavos(cols[colAff]) : 0);
      const payFee = Math.abs(colPayFee >= 0 ? parseSignedPhpCentavos(cols[colPayFee]) : 0);

      let shippingClawback = Math.abs(
        colClawbackDirect >= 0 ? parseSignedPhpCentavos(cols[colClawbackDirect]) : 0,
      );
      if (shippingClawback === 0 && colActualShip >= 0) {
        const actualShip = Math.abs(parseSignedPhpCentavos(cols[colActualShip]));
        const buyerShip = Math.abs(colBuyerShip >= 0 ? parseSignedPhpCentavos(cols[colBuyerShip]) : 0);
        shippingClawback = Math.max(0, actualShip - buyerShip);
      }
      totalShippingClawback += shippingClawback;

      const whtRaw = Math.abs(colWht >= 0 ? parseSignedPhpCentavos(cols[colWht]) : 0);
      const totalFees = commFee + affFee + payFee + shippingClawback;
      const settleAmt = Math.max(0, colSettle >= 0 ? parseSignedPhpCentavos(cols[colSettle]) : 0);
      const rawGross = Math.max(0, colGross >= 0 ? parseSignedPhpCentavos(cols[colGross]) : 0);
      const gross = rawGross > 0 ? rawGross : settleAmt + totalFees + whtRaw;

      const clampedWht = Math.min(gross, whtRaw);
      const clampedFees = Math.min(Math.max(0, gross - clampedWht), totalFees);
      const vat = splitVatForRegime(gross, taxRegime, true);

      return {
        source_artifact_id: artifactId,
        document_category: 'MARKETPLACE_PAYOUT',
        flow_direction: 'INCOMING',
        ra11976_doc_class: 'SETTLEMENT_STATEMENT',
        merchant_or_counterparty: `TikTok Shop Order ${orderId}`,
        tin: null,
        document_number: orderId,
        transaction_date: txDate,
        coa_code: '4020',
        payment_channel: 'EWALLET',
        gross_centavos: gross,
        vatable_sales_centavos: vat.vatable_sales_centavos,
        vat_amount_centavos: vat.vat_amount_centavos,
        vat_exempt_centavos: vat.vat_exempt_centavos,
        zero_rated_centavos: 0,
        withholding_tax_centavos: clampedWht,
        marketplace_fee_centavos: clampedFees,
        shipping_clawback_centavos: shippingClawback,
        provenance: 'CSV_IMPORTED',
        is_informal_cash: false,
        confidence_score: 0.99,
        math_mismatch: false,
        duplicate_suspect: false,
        needs_review: false,
        include_in_books: true,
        notes:
          shippingClawback > 0
            ? `TikTok Settlement CSV · Shipping clawback: ₱${(shippingClawback / 100).toFixed(2)}`
            : 'Imported from TikTok Shop Settlement CSV.',
      };
    });

    return {
      format: 'TIKTOK_SETTLEMENT',
      rowCount: dataRows.length,
      entries,
      bankLines: [],
      shippingClawbackCentavos: totalShippingClawback,
    };
  }

  // 3. Lazada Transaction Statement CSV
  const isLazada =
    (hasHeader('order number') || hasHeader('transaction number')) &&
    (hasHeader('fee name') || hasHeader('transaction type')) &&
    hasHeader('amount');

  if (isLazada) {
    const colOrderNo = findHeaderCol(headerMap, ['order number', 'transaction number']);
    const colDate = findHeaderCol(headerMap, ['transaction date', 'date', 'created at']);
    const colFeeName = findHeaderCol(headerMap, ['fee name', 'transaction type', 'description']);
    const colAmount = findHeaderCol(headerMap, ['amount', 'total amount']);

    let totalShippingClawback = 0;
    type LazadaGroup = {
      orderNo: string;
      date: string;
      grossSales: number;
      fees: number;
      wht: number;
      shippingClawback: number;
      feeLines: Array<{ label: string; amount: number; isShipping: boolean }>;
    };
    const grouped = new Map<string, LazadaGroup>();

    dataRows.forEach((cols, idx) => {
      const orderNo = (colOrderNo >= 0 ? cols[colOrderNo] : '')?.trim() || `LZD-${idx + 1}`;
      const txDate = parseManilaCsvDate(colDate >= 0 ? cols[colDate] : undefined, fallbackDate);
      const feeName = (colFeeName >= 0 ? cols[colFeeName] : '')?.trim() || 'Lazada Entry';
      const signedAmt = colAmount >= 0 ? parseSignedPhpCentavos(cols[colAmount]) : 0;

      const group = grouped.get(orderNo) ?? {
        orderNo,
        date: txDate,
        grossSales: 0,
        fees: 0,
        wht: 0,
        shippingClawback: 0,
        feeLines: [],
      };

      if (signedAmt > 0 && !/fee|commission|shipping|withholding|tax/i.test(feeName)) {
        group.grossSales += signedAmt;
      } else {
        const absAmt = Math.abs(signedAmt);
        if (/withholding|wht|bir/i.test(feeName)) {
          group.wht += absAmt;
        } else {
          const isShipping = /shipping|freight|clawback/i.test(feeName);
          if (isShipping) {
            group.shippingClawback += absAmt;
            totalShippingClawback += absAmt;
          }
          group.fees += absAmt;
          group.feeLines.push({ label: feeName, amount: absAmt, isShipping });
        }
      }
      grouped.set(orderNo, group);
    });

    const entries: MappedCsvEntryInput[] = [];
    for (const group of grouped.values()) {
      if (group.grossSales > 0) {
        const clampedWht = Math.min(group.grossSales, group.wht);
        const clampedFees = Math.min(Math.max(0, group.grossSales - clampedWht), group.fees);
        const vat = splitVatForRegime(group.grossSales, taxRegime, true);
        entries.push({
          source_artifact_id: artifactId,
          document_category: 'MARKETPLACE_PAYOUT',
          flow_direction: 'INCOMING',
          ra11976_doc_class: 'SETTLEMENT_STATEMENT',
          merchant_or_counterparty: `Lazada Order ${group.orderNo}`,
          tin: null,
          document_number: group.orderNo,
          transaction_date: group.date,
          coa_code: '4020',
          payment_channel: 'EWALLET',
          gross_centavos: group.grossSales,
          vatable_sales_centavos: vat.vatable_sales_centavos,
          vat_amount_centavos: vat.vat_amount_centavos,
          vat_exempt_centavos: vat.vat_exempt_centavos,
          zero_rated_centavos: 0,
          withholding_tax_centavos: clampedWht,
          marketplace_fee_centavos: clampedFees,
          shipping_clawback_centavos: group.shippingClawback,
          provenance: 'CSV_IMPORTED',
          is_informal_cash: false,
          confidence_score: 0.99,
          math_mismatch: false,
          duplicate_suspect: false,
          needs_review: false,
          include_in_books: true,
          notes:
            group.shippingClawback > 0
              ? `Lazada Statement CSV · Shipping clawback: ₱${(group.shippingClawback / 100).toFixed(2)}`
              : 'Imported from Lazada Seller Statement CSV.',
        });
      } else {
        for (const fl of group.feeLines) {
          const vat = splitVatForRegime(fl.amount, taxRegime, true);
          entries.push({
            source_artifact_id: artifactId,
            document_category: 'MARKETPLACE_PAYOUT',
            flow_direction: 'OUTGOING',
            ra11976_doc_class: 'SETTLEMENT_STATEMENT',
            merchant_or_counterparty: `Lazada ${fl.label}`,
            tin: null,
            document_number: group.orderNo,
            transaction_date: group.date,
            coa_code: fl.isShipping ? '6080' : '6070',
            payment_channel: 'EWALLET',
            gross_centavos: fl.amount,
            vatable_sales_centavos: vat.vatable_sales_centavos,
            vat_amount_centavos: vat.vat_amount_centavos,
            vat_exempt_centavos: vat.vat_exempt_centavos,
            zero_rated_centavos: 0,
            withholding_tax_centavos: 0,
            shipping_clawback_centavos: fl.isShipping ? fl.amount : 0,
            provenance: 'CSV_IMPORTED',
            is_informal_cash: false,
            confidence_score: 0.99,
            math_mismatch: false,
            duplicate_suspect: false,
            needs_review: false,
            include_in_books: true,
            notes: 'Imported from Lazada Seller Statement CSV.',
          });
        }
      }
    }

    return {
      format: 'LAZADA_STATEMENT',
      rowCount: dataRows.length,
      entries,
      bankLines: [],
      shippingClawbackCentavos: totalShippingClawback,
    };
  }

  // 4. PH Bank & E-Wallet Statements (BDO / BPI / UnionBank / GCash / Maya) — ONLY when category === BANK_EWALLET_STATEMENT
  if (category === 'BANK_EWALLET_STATEMENT') {
    const colDate = findHeaderCol(headerMap, ['posting date', 'transaction date', 'value date', 'date']);
    const colDesc = findHeaderCol(headerMap, ['description', 'particulars', 'remarks', 'details', 'merchant']);
    const colRef = findHeaderCol(headerMap, ['reference no', 'reference_no', 'ref no', 'reference']);
    const colDebit = findHeaderCol(headerMap, ['debit php', 'debit_php', 'debit', 'withdrawal', 'money out', 'outflow']);
    const colCredit = findHeaderCol(headerMap, ['credit php', 'credit_php', 'credit', 'deposit', 'money in', 'inflow']);
    const colBal = findHeaderCol(headerMap, ['running balance php', 'running_balance_php', 'running balance', 'balance']);
    const colSignedAmt = findHeaderCol(headerMap, ['amount']);

    if (!startsWithDateRow && (colDate >= 0 || colDesc >= 0) && (colDebit >= 0 || colCredit >= 0 || colSignedAmt >= 0)) {
      const bankLines: MappedCsvBankLine[] = dataRows.map((cols) => {
        const txDate = parseManilaCsvDate(colDate >= 0 ? cols[colDate] : cols[0], fallbackDate);
        const description = (colDesc >= 0 ? cols[colDesc] : cols[1])?.trim() || 'CSV Bank Entry';
        const referenceNo = (colRef >= 0 ? cols[colRef] : cols[2])?.trim() || null;

        let debitCentavos = colDebit >= 0 ? parseCsvMoneyCentavos(cols[colDebit]) : 0;
        let creditCentavos = colCredit >= 0 ? parseCsvMoneyCentavos(cols[colCredit]) : 0;

        if (colDebit < 0 && colCredit < 0 && colSignedAmt >= 0) {
          const signed = parseSignedPhpCentavos(cols[colSignedAmt]);
          if (signed >= 0) {
            creditCentavos = signed;
          } else {
            debitCentavos = -signed;
          }
        }

        const runningBalance =
          colBal >= 0 ? parseCsvNullableMoneyCentavos(cols[colBal]) : null;

        return {
          transaction_date: txDate,
          description,
          reference_no: referenceNo,
          debit_centavos: debitCentavos,
          credit_centavos: creditCentavos,
          running_balance_centavos: runningBalance,
        };
      });

      return {
        format: 'PH_BANK_EWALLET',
        rowCount: dataRows.length,
        entries: [],
        bankLines,
        shippingClawbackCentavos: 0,
      };
    }

    // Positional fallback for bank CSV
    const bankLines: MappedCsvBankLine[] = dataRows.map((cols) => ({
      transaction_date: parseManilaCsvDate(cols[0], fallbackDate),
      description: cols[1]?.trim() || 'CSV Bank Entry',
      reference_no: cols[2]?.trim() || null,
      debit_centavos: parseCsvMoneyCentavos(cols[3]),
      credit_centavos: parseCsvMoneyCentavos(cols[4]),
      running_balance_centavos: parseCsvNullableMoneyCentavos(cols[5]),
    }));

    return {
      format: 'LEGACY_POSITIONAL',
      rowCount: dataRows.length,
      entries: [],
      bankLines,
      shippingClawbackCentavos: 0,
    };
  }

  // 5. Legacy 5-Column Positional Fallback (preserves 100% compatibility with existing tests & fixtures)
  const entries = dataRows.map((cols, idx) =>
    mapLegacyPositionalRow({
      cols,
      category,
      artifactId,
      taxRegime,
      rowIndex: idx,
      fallbackDate,
    }),
  );

  return {
    format: 'LEGACY_POSITIONAL',
    rowCount: dataRows.length,
    entries,
    bankLines: [],
    shippingClawbackCentavos: 0,
  };
}
