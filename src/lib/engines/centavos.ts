/**
 * Deterministic Integer-Centavo Helpers (Law 2: Zero IEEE-754 float math on currency)
 */

export function pesosToCentavos(pesos: number | string): number {
  const num = typeof pesos === 'string' ? Number(pesos.replace(/[^0-9.-]/g, '')) : pesos;
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid peso amount: ${String(pesos)}`);
  }
  return Math.round(num * 100);
}

export function centavosToPesosNumber(centavos: number): number {
  return Math.trunc(centavos) / 100;
}

export function formatPhp(centavos: number): string {
  const sign = centavos < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(centavos));
  const pesos = Math.floor(abs / 100).toLocaleString('en-PH');
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}₱${pesos}.${cents}`;
}

export function formatPhpAscii(centavos: number): string {
  const sign = centavos < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(centavos));
  const pesos = Math.floor(abs / 100).toLocaleString('en-US');
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}PHP ${pesos}.${cents}`;
}

export function sumCentavos(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += Math.trunc(v);
  }
  return total;
}
