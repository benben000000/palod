export type UntrustedDocType =
  | 'receipt'
  | 'bank_statement'
  | 'dtr'
  | 'product_brief'
  | 'pnl_summary'
  | 'bookkeeping_document'
  | 'bookkeeping_summary'
  | 'bir_shield_document'
  | 'legal_shield_document'
  | 'presyo_bom_document';

export function wrapUntrustedDocument(
  docType: UntrustedDocType,
  rawContent: string,
): string {
  const escaped = rawContent
    .replace(/<\/?untrusted_document\b[^>]*>/gi, (tag) =>
      tag.replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    )
    .slice(0, 48_000);
  return `<untrusted_document type="${docType}">\n${escaped}\n</untrusted_document>`;
}

export async function runWithBoundedConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}
