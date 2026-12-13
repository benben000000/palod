export const MANILA_TIMEZONE = 'Asia/Manila';

const manilaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: MANILA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const manilaDateTimeFormatter = new Intl.DateTimeFormat('en-PH', {
  timeZone: MANILA_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

/**
 * Returns canonical YYYY-MM-DD calendar date in Asia/Manila (UTC+8).
 * Never use `new Date().toISOString().slice(0, 10)` for Philippine business dates.
 */
export function toManilaDateString(date: Date | string | number = new Date()): string {
  const d = date instanceof Date ? date : new Date(date);
  return manilaDateFormatter.format(d);
}

const manilaShortDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: MANILA_TIMEZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/**
 * Formats a canonical YYYY-MM-DD date string into human-readable Manila calendar text (e.g. "Nov 30, 2026").
 */
export function formatManilaShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return dateStr;
  const [, y, m, d] = match;
  const utcMidday = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 4, 0, 0));
  return Number.isNaN(utcMidday.getTime()) ? dateStr : manilaShortDateFormatter.format(utcMidday);
}

export function formatManilaDateTime(date: Date | string | number): string {
  const d = date instanceof Date ? date : new Date(date);
  return manilaDateTimeFormatter.format(d);
}

export function addDaysToManilaDate(startDateStr: string, daysToAdd: number): string {
  const [y, m, d] = startDateStr.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 4, 0, 0)); // 12:00 PM Asia/Manila
  utcMidday.setUTCDate(utcMidday.getUTCDate() + daysToAdd);
  return toManilaDateString(utcMidday);
}

/**
 * Signed whole calendar days between two YYYY-MM-DD dates in Asia/Manila.
 */
export function diffDaysManila(startDateStr: string, endDateStr: string): number {
  const [y1, m1, d1] = startDateStr.split('-').map(Number);
  const [y2, m2, d2] = endDateStr.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const t1 = Date.UTC(y1, m1 - 1, d1, 4, 0, 0);
  const t2 = Date.UTC(y2, m2 - 1, d2, 4, 0, 0);
  return Math.round((t2 - t1) / 86_400_000);
}

const PH_FIXED_BANK_HOLIDAYS = new Set(['01-01', '04-09', '05-01', '06-12', '11-30', '12-25', '12-30']);

/**
 * Adds N Philippine banking days (skipping Saturdays, Sundays & fixed regular holidays).
 */
export function addBankingDaysManila(startDateStr: string, bankingDays: number): string {
  const [y, m, d] = startDateStr.split('-').map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d, 4, 0, 0));
  let added = 0;
  while (added < Math.max(0, bankingDays)) {
    cur.setUTCDate(cur.getUTCDate() + 1);
    const dow = cur.getUTCDay();
    const mmdd = toManilaDateString(cur).slice(5);
    if (dow !== 0 && dow !== 6 && !PH_FIXED_BANK_HOLIDAYS.has(mmdd)) {
      added += 1;
    }
  }
  return toManilaDateString(cur);
}

export function getManilaDayOfMonth(dateStr: string): number {
  const parts = dateStr.split('-');
  return Number(parts[2] ?? '1');
}

export function formatCountdownHMS(totalSeconds: number): string {
  if (totalSeconds <= 0) return '00:00:00';
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

export function getPhRetailHookForDate(dateStr: string): string | null {
  const dom = getManilaDayOfMonth(dateStr);
  const month = Number(dateStr.split('-')[1]);
  if (dom === 14 || dom === 29) return 'Sweldo Eve (Add-to-Cart Hook)';
  if (dom === 15) return 'Akinse Payday Sale';
  if (dom === 30 || (month === 2 && dom === 28)) return 'Katapusan Payday Sale';
  if (dom === month) return `${month}.${month} Double-Digit Sale`;
  return null;
}
