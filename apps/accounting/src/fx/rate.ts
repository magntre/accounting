import { decimalsOf, maxDigits, type Money } from '../money.ts';

export const quotes = ['foreign_per_home', 'home_per_foreign'] as const;
export type Quote = (typeof quotes)[number];
export const isQuote = (text: string): text is Quote => (quotes as readonly string[]).includes(text);
export type Rate = { currency: string; date: string; quoted: string; quote: Quote };

const places = 10;
export const one = 10n ** BigInt(places);
const limit = 10n ** BigInt(maxDigits);

export function scaledRate(text: string): bigint | undefined {
  const match = /^(\d{1,10})(?:\.(\d{1,10}))?$/.exec(text);
  if (!match) return undefined;
  const scaled = BigInt(`${match[1]}${(match[2] ?? '').padEnd(places, '0')}`);
  return scaled > 0n ? scaled : undefined;
}

function known(quoted: string): bigint {
  const scaled = scaledRate(quoted);
  if (scaled === undefined) throw new Error(`not a rate: ${quoted}`);
  return scaled;
}

export const halfDown = (part: bigint, whole: bigint) => (2n * part + whole - 1n) / (2n * whole);

export function homePerForeign({ quoted, quote }: Pick<Rate, 'quoted' | 'quote'>): bigint {
  const scaled = known(quoted);
  return quote === 'home_per_foreign' ? scaled : halfDown(one * one, scaled);
}

export function toHome({ minor, currency }: Money, rate: Rate, home: string): Money | undefined {
  if (currency !== rate.currency) throw new Error(`a ${rate.currency} rate does not convert ${currency}`);
  const scaled = known(rate.quoted);
  const [times, over] = rate.quote === 'home_per_foreign' ? [scaled, one] : [one, scaled];
  const size = minor < 0n ? -minor : minor;
  const value = halfDown(size * times * 10n ** BigInt(decimalsOf(home)), over * 10n ** BigInt(decimalsOf(currency)));
  if (value >= limit) return undefined;
  return { minor: minor < 0n ? -value : value, currency: home };
}
