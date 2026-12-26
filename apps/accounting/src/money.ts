const decimals = new Map([
  ['NZD', 2],
  ['EUR', 2],
  ['USD', 2],
]);

export const foreignCurrencies: readonly string[] = ['EUR', 'USD'];

export const maxDigits = 15;

export const decimalsOf = (currency: string) => decimals.get(currency)!;

export const knownCurrency = (currency: string) => decimals.has(currency);

export const largest = 10n ** BigInt(maxDigits) - 1n;

export const atMost = (currency: string) => `at most ${formatAmount(largest, currency)}`;

export function parseAmount(text: string, currency: string): bigint | undefined {
  const places = decimals.get(currency);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (places === undefined || !match) return undefined;
  const [, whole, fraction = ''] = match;
  if (fraction.length > places) return undefined;
  const digits = `${whole}${fraction.padEnd(places, '0')}`.replace(/^0+(?=\d)/, '');
  return digits.length > maxDigits ? undefined : BigInt(digits);
}

export type Money = { minor: bigint; currency: string };

export function formatAmount(minor: bigint, currency: string): string {
  const places = decimals.get(currency)!;
  const digits = String(minor < 0n ? -minor : minor).padStart(places + 1, '0');
  const sign = minor < 0n ? '-' : '';
  return places ? `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}` : `${sign}${digits}`;
}
