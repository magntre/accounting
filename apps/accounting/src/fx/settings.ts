import type { Country } from '../countries/country.ts';
import { foreignCurrencies } from '../money.ts';
import { SettingsError, type Env } from '../settings.ts';
import { parseRange, type Range } from './guard.ts';

export type RateSettings = { maxChangePercent: bigint; maxAgeDays: number; ranges: ReadonlyMap<string, Range> };

function whole(env: Env, name: string, fallback: number, least: number, most: number): number {
  const text = env[name] || String(fallback);
  const value = /^\d{1,4}$/.test(text) ? Number(text) : NaN;
  if (!(value >= least && value <= most)) throw new SettingsError(`${name} must be a whole number from ${least} to ${most}`);
  return value;
}

function ranges(text: string | undefined): Map<string, Range> {
  const name = 'ACCOUNTING_RATE_RANGES';
  const found = new Map<string, Range>();
  for (const part of text ? text.split(',') : []) {
    const [currency, limits = '', ...more] = part.split(':');
    const range = parseRange(limits);
    if (!foreignCurrencies.includes(currency) || found.has(currency) || !range || more.length) {
      throw new SettingsError(`${name} is written like USD:1-3,EUR:1.2-3`);
    }
    found.set(currency, range);
  }
  return found;
}

export function rateSettings(env: Env): RateSettings {
  return {
    maxChangePercent: BigInt(whole(env, 'ACCOUNTING_RATE_MAX_CHANGE_PERCENT', 10, 1, 1000)),
    maxAgeDays: whole(env, 'ACCOUNTING_RATE_MAX_AGE_DAYS', 4, 0, 31),
    ranges: ranges(env.ACCOUNTING_RATE_RANGES),
  };
}

export function rangesFor({ rateRanges }: Country, { ranges }: RateSettings): Map<string, Range> {
  const usual = Object.entries(rateRanges).map(([currency, text]) => [currency, parseRange(text)!] as const);
  return new Map([...usual, ...ranges]);
}
