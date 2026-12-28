import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { PayRunDetail, PayRunSummary } from './pay-runs-api.ts';

export const shortStates: Record<PayRunSummary['state'], string> = {
  booked: 'Booked',
  reversed: 'Reversed',
  replaced: 'Replaced, never booked',
  cancels: 'Takes a run back',
  on_the_way: 'On the way to the ledger',
  refused: 'Refused by the ledger',
  conflicted: 'Differs from the ledger',
  held_account: 'Held, no account',
  held_opening: 'Held, before opening',
};

const sentences: Record<Exclude<PayRunSummary['state'], 'booked' | 'reversed'>, string> = {
  replaced: 'Not booked: a later run replaced it first.',
  cancels: 'It has no totals: it only takes back the run it replaces.',
  on_the_way: 'On the way to the ledger, so not in the books yet.',
  refused: 'The ledger did not take it, so it is not in the books.',
  conflicted: 'The ledger holds a different entry under its reference, so it is not in the books.',
  held_account: 'Not booked: a total had no account when it was sent. Choose it in Payroll accounts; the run is booked when the payroll system sends it again.',
  held_opening: 'Not booked: it is paid on or before the day of your opening balances.',
};

export function stateSentence({ state, bookedDate, reversedDate }: Pick<PayRunDetail, 'state' | 'bookedDate' | 'reversedDate'>): string {
  if (state === 'booked') return `Booked on ${formatDay(bookedDate!, 0)}.`;
  if (state === 'reversed') return `Booked on ${formatDay(bookedDate!, 0)}, and reversed on ${formatDay(reversedDate!, 0)} because another run replaced it.`;
  return sentences[state];
}

export const money = ({ amount, currency }: { amount: string; currency: string }, decimals: number) => `${currency} ${formatFigure(amount, decimals)}`;

export function listNote({ period, correction }: Pick<PayRunSummary, 'period' | 'correction'>): string {
  const span = period ? `For ${formatDay(period.from, 0)} to ${formatDay(period.to, 0)}` : '';
  if (!correction) return span;
  return span ? `${span}, correction` : 'Correction';
}
