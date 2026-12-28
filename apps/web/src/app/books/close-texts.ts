import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import { dayAfter } from '../tax/filing-view.ts';
import { codeProblem } from '../settings/authenticator-texts.ts';
import type { BooksCloses } from './close-api.ts';

export const day = (date: string) => formatDay(date, 0);

export const count = (many: number, one: string, more: string) => `${many} ${many === 1 ? one : more}`;

export const closedWords = (through: string | null) =>
  through ? `The books are closed through ${day(through)}. Nothing can be booked on or before that day: late items go on the first open day.` : 'The books are not closed.';

export const closingWords = (through: string) => `After closing, nothing can be booked on or before ${day(through)}: late items go on the first open day. The books can be opened again on this page.`;

export function reopeningWords(closed: string, to: string | null): string {
  const what = to ? (dayAfter(to) === closed ? day(closed) : `The days from ${day(dayAfter(to))} to ${day(closed)}`) : `Everything on or before ${day(closed)}`;
  return `${what} can be booked on again, except for days the ledger itself keeps closed.`;
}

export function changeWords({ from, to }: BooksCloses['history'][number]): string {
  if (to && (!from || to > from)) return `Closed through ${day(to)}`;
  return to ? `Reopened after ${day(to)}` : 'Reopened everything';
}

export const nextCode = 'A code works only once: wait for the next one before you try again.';

export function closeProblem(error: ApiError, timeZone: string, sent: 'plan' | 'code'): string {
  const [detail] = error.details;
  const value = detail?.value;
  const refusals: Record<string, string> = {
    close_not_past: 'Choose a day before today.',
    close_not_later: value ? `The books are already closed through ${day(value)}. Choose a later day.` : 'Choose a later day.',
    close_not_earlier: value ? `The books are closed through ${day(value)} only. Choose an earlier day.` : 'The books are no longer closed, so there is nothing to reopen.',
    close_pending: 'Bookings dated in these days are still on their way to the ledger, so the books were not closed. Wait a few minutes and try again.',
  };
  const used = sent === 'code' ? ` ${nextCode}` : '';
  if (detail && Object.hasOwn(refusals, detail.code)) return refusals[detail.code] + used;
  if (error.status === 403) return 'You are not allowed to do this. Ask an owner of the books.';
  if (sent === 'code' && error.retryable && error.status !== 429) return `It is not known whether this was done. What is closed now is shown above. ${nextCode}`;
  return codeProblem(error, timeZone);
}
