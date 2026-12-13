import 'server-only';
import { PDFDocument } from 'pdf-lib';
import { TingiApiError } from './errors';

export type AllowedMimeType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | 'text/csv';

export const ALLOWED_MIME_TYPES = new Set<AllowedMimeType>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/csv',
]);

export function verifyMagicBytes(bytes: Uint8Array, expectedMime: string): boolean {
  if (bytes.length < 4) return false;
  if (expectedMime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (expectedMime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (expectedMime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  if (expectedMime === 'application/pdf') {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  }
  if (expectedMime === 'text/csv') {
    // Disallow binary executables (MZ / ELF / PNG / PDF) posing as CSV
    if (bytes[0] === 0x4d && bytes[1] === 0x5a) return false;
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return false;
    return !bytes.slice(0, 512).includes(0x00);
  }
  return false;
}

export async function inspectPdfServer(bytes: Uint8Array): Promise<number> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    return doc.getPageCount();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt')) {
      throw new TingiApiError(
        'ENCRYPTED_PDF_UNSUPPORTED',
        'Encrypted/password-protected PDFs are unsupported. Please print or save an unlocked copy first.',
      );
    }
    throw new TingiApiError('INVALID_FILE_TYPE', 'Corrupted or invalid PDF file.');
  }
}
