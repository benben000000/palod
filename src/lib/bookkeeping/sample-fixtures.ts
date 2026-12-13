import type { DocumentCategoryCode } from '@/lib/engines/bookkeeping-types';
import { addDaysToManilaDate, toManilaDateString } from '@/lib/time';

export interface BookkeepingSampleSpec {
  category: DocumentCategoryCode;
  filename: string;
  mimeType: 'image/jpeg' | 'text/csv';
  bytes: Uint8Array;
  pageCount: number;
  csvRowCount: number;
}

const MINIMAL_JPEG_PREFIX = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
  0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
]);

function makeValidSampleJpegBytes(saltByte: number): Uint8Array {
  const out = new Uint8Array(MINIMAL_JPEG_PREFIX.length + 7);
  out.set(MINIMAL_JPEG_PREFIX, 0);
  out.set([0xff, 0xfe, 0x00, 0x03, saltByte & 0xff, 0xff, 0xd9], MINIMAL_JPEG_PREFIX.length);
  return out;
}

function buildSampleBankCsvBytes(today: string): Uint8Array {
  const yesterday = addDaysToManilaDate(today, -1);
  const lines = [
    'transaction_date,description,reference_no,debit_php,credit_php,running_balance_php',
    `${today},Walk-in Retail Sales Deposit,SI-SAMPLE1,0.00,11200.00,36200.00`,
    `${today},Meralco Bayad Center Bills Pay,MER-SAMPLE,4480.00,0.00,31720.00`,
    `${yesterday},Bayanihan Collection Deposit,CR-SAMPLE,0.00,5000.00,36720.00`,
    `${yesterday},InstaPay Transfer Fee,FEE-01,15.00,0.00,36705.00`,
  ];
  return new TextEncoder().encode(lines.join('\n'));
}

export function buildBookkeepingSampleSpecs(referenceDate?: string): BookkeepingSampleSpec[] {
  const today =
    referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
      ? referenceDate
      : toManilaDateString();

  return [
    {
      category: 'SALES_SERVICE_INVOICE',
      filename: 'sample-sales-invoice.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(11),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'OFFICIAL_COLLECTION_RECEIPT',
      filename: 'sample-collection-receipt.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(22),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'POS_Z_READING',
      filename: 'sample-pos-z-reading.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(33),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'SUPPLIER_BILL_INVOICE',
      filename: 'sample-puregold-supplier-invoice.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(44),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'UTILITY_RENT_TELECOM',
      filename: 'sample-meralco-bill-mismatch.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(55),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'EXPENSE_RECEIPT',
      filename: 'sample-petron-fuel-receipt.jpg',
      mimeType: 'image/jpeg',
      bytes: makeValidSampleJpegBytes(66),
      pageCount: 1,
      csvRowCount: 0,
    },
    {
      category: 'BANK_EWALLET_STATEMENT',
      filename: 'sample-gcash-bpi-statement.csv',
      mimeType: 'text/csv',
      bytes: buildSampleBankCsvBytes(today),
      pageCount: 1,
      csvRowCount: 4,
    },
  ];
}

export function buildBookkeepingSampleFiles(referenceDate?: string): Array<{
  category: DocumentCategoryCode;
  file: File;
  filename: string;
  mimeType: string;
  pageCount: number;
  csvRowCount: number;
}> {
  return buildBookkeepingSampleSpecs(referenceDate).map((spec) => {
    const copy = new Uint8Array(spec.bytes.byteLength);
    copy.set(spec.bytes);
    const file = new File([copy.buffer], spec.filename, { type: spec.mimeType });
    return {
      category: spec.category,
      file,
      filename: spec.filename,
      mimeType: spec.mimeType,
      pageCount: spec.pageCount,
      csvRowCount: spec.csvRowCount,
    };
  });
}
