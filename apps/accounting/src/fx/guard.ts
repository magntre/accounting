import { refused, type Refusal, type Refused } from '../refusal.ts';
import { homePerForeign, scaledRate, type Rate } from './rate.ts';
import type { RateRow } from './rate-file.ts';

export type Range = { low: bigint; high: bigint; shown: string };
export type Limits = { ranges: ReadonlyMap<string, Range>; maxChangePercent: bigint };
export type Stored = Rate & { source: string };
export type Replaced = Rate & { source: string; was: Pick<Stored, 'quoted' | 'quote' | 'source'> };
export type Judged = { added: RateRow[]; corrected: number; replaces: Replaced[]; unchanged: number };

export function parseRange(text: string): Range | undefined {
  const parts = text.split('-');
  const [low, high] = parts.map(scaledRate);
  if (parts.length !== 2 || low === undefined || high === undefined || low >= high) return undefined;
  return { low, high, shown: parts.join(' to ') };
}

const dayOf = ({ currency, date }: Rate) => `${currency} ${date}`;

const sameAs = (row: RateRow, stored: Stored) =>
  stored.quote === row.quote && scaledRate(stored.quoted) === scaledRate(row.quoted) && stored.source === row.source;

function previousOf(row: RateRow, known: Iterable<Stored>): Stored | undefined {
  let latest: Stored | undefined;
  for (const next of known) {
    if (next.currency !== row.currency || next.date >= row.date) continue;
    if (!latest || next.date > latest.date) latest = next;
  }
  return latest;
}

export function judgeRates(
  rows: readonly RateRow[],
  current: readonly Stored[],
  { ranges, maxChangePercent }: Limits,
  confirmed: boolean,
): Judged | Refused {
  const byDay = new Map(current.map((stored) => [dayOf(stored), stored]));
  const added = rows.filter((row) => {
    const stored = byDay.get(dayOf(row));
    return !stored || !sameAs(row, stored);
  });
  const replaces = added.flatMap((row) => {
    const was = byDay.get(dayOf(row));
    if (!was) return [];
    const { currency, date, quoted, quote, source } = row;
    return [{ currency, date, quoted, quote, source, was: { quoted: was.quoted, quote: was.quote, source: was.source } }];
  });
  for (const row of added) byDay.set(dayOf(row), row);
  const problems: Refusal[] = [];
  for (const row of added) {
    const bad = (code: string, message: string) => problems.push({ code, row: row.row, column: 'rate', message });
    const value = homePerForeign(row);
    const range = ranges.get(row.currency);
    if (!range) {
      bad('no_range', `no plausible range is set for ${row.currency}`);
    } else if (value < range.low || value > range.high) {
      bad('rate_range', `one ${row.currency} is outside ${range.shown} at home: check the quote`);
    } else if (!confirmed) {
      const previous = previousOf(row, byDay.values());
      if (!previous) continue;
      const before = homePerForeign(previous);
      const change = value > before ? value - before : before - value;
      if (change * 100n > before * maxChangePercent) {
        bad('rate_change', `over ${maxChangePercent}% from the rate of ${previous.date}: check it, then run it again with --confirm`);
      }
    }
  }
  if (problems.length && problems.every(({ code }) => code === 'rate_change')) return { refused: problems, more: 0 };
  return problems.length ? refused(...problems) : { added, corrected: replaces.length, replaces, unchanged: rows.length - added.length };
}
