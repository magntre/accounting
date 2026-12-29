import type { AssistantScope } from './routes.ts';

export type Addition = {
  tick: AssistantScope;
  words: string;
  tools?: readonly string[];
  fields?: Readonly<Record<string, readonly string[]>>;
};

export type Levels = Partial<Record<AssistantScope, number>>;

export const tickReads: Record<AssistantScope, string> = {
  'books.reports':
    'Profit and loss, balance sheet, trial balance, the accounts, the dates and amounts on each account without their text, bookings the books did not take, and the year marked final.',
  'books.bank': 'Bank accounts and their lines, and the descriptions, names and notes behind each amount.',
  'books.prepare':
    'It can propose how a bank line is coded, with the open invoices and bills and the GST codes, or one booking for money moved between your own accounts in two currencies. Nothing is booked until you confirm it under Bank, Waiting for you. Needs the bank lines tick.',
};

export const tickScopes = Object.keys(tickReads) as AssistantScope[];

export const additions: readonly Addition[] = [];

const of = (list: readonly Addition[], tick: AssistantScope) => list.filter((addition) => addition.tick === tick);

export const levelNow = (tick: AssistantScope, list = additions): number => 1 + of(list, tick).length;

export const addedSince = (levels: Levels, ticks: readonly AssistantScope[], list = additions): Addition[] =>
  ticks.flatMap((tick) => of(list, tick).slice(Math.max((levels[tick] ?? 1) - 1, 0)));

export const levelsShown = (ticks: readonly AssistantScope[], list = additions): Levels =>
  Object.fromEntries(ticks.map((tick) => [tick, levelNow(tick, list)]));

export function levelsKept(shown: unknown, ticks: readonly AssistantScope[], list = additions, before: Levels = {}): Levels {
  const sent = (typeof shown === 'object' && shown !== null ? shown : {}) as Record<string, unknown>;
  return Object.fromEntries(
    ticks.map((tick) => {
      const level = sent[tick];
      const seen = typeof level === 'number' && Number.isInteger(level) && level > 0 ? Math.min(level, levelNow(tick, list)) : 1;
      return [tick, Math.max(seen, before[tick] ?? 1)];
    }),
  );
}
