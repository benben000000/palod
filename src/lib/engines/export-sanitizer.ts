export function sanitizeSpreadsheetCell(value: string | number | boolean | null | undefined): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function toSanitizedCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>): string {
  const encodeCell = (raw: string | number | boolean | null | undefined): string => {
    const safe = String(sanitizeSpreadsheetCell(raw));
    if (/[",\n\r]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };

  const lines = [
    headers.map(encodeCell).join(','),
    ...rows.map((r) => r.map(encodeCell).join(',')),
  ];
  return lines.join('\r\n');
}
