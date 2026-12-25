const decimals = new Map([['NZD', 2]]);

export const maxDigits = 15;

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
