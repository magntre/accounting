import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { boxes } from './nz-boxes.ts';
import { unanswered, type ApiError } from '../api.ts';
import type { TaxReturnFiling, TaxReturnRecord, TaxReturns } from '../../../../../libs/api/src/routes.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';

const refusals: Record<string, string> = {
  period_locked: 'What is closed has changed since you looked, so nothing was recorded. Check the day shown now, then record it again.',
  book_on: 'What is closed has changed since you looked, so nothing was recorded. Check the day shown now, then record it again.',
  no_preview: 'What this preview listed has changed. Check the figures again, then record it.',
  period_open: 'This period has not ended yet.',
  filed: 'A return for this period is already recorded. It is listed under Recorded returns.',
  earlier_period: 'An earlier period’s return is recorded first.',
  incomplete: 'This period starts before the books, so record it under Returns filed in the old system.',
  unsettled: 'A booking in this period is not in the ledger yet. Show the period again to see which, then record it.',
  rounding: 'Box 15 differs from the GST of the lines by more than a cent a line. Add a note to accept it.',
  filed_on: 'The date Inland Revenue got it must be after the period ends and not after today.',
  no_books: 'The books are not set up yet.',
  'not-registered': 'The business is not registered for GST. Record the registration under Settings, GST.',
  'not-built': 'This return cannot be recorded here yet: something in the GST registration, or the currency, is not built.',
  'unknown-tax-code': 'An entry has a GST code this return does not know. Ask the person who runs the server.',
  period: 'The GST periods have changed. Show the period again.',
  date: 'This is not a date that can be recorded. Choose the date again.',
  length: 'The reference or the note is too long.',
};

export const roundingBooked = 'The difference between box 15 and the GST of the lines is booked with it.';

export function filingProblem(error: ApiError): string {
  const role = error.details.find(({ code }) => code === 'no_role');
  if (role) return booksNeedSentence(role.value);
  const known = error.details.find(({ code }) => Object.hasOwn(refusals, code));
  if (known) return refusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to record a return.';
  if (error.status === 401) return 'Sign in again, then record it.';
  if (unanswered(error)) return 'No clear answer, so it may or may not be recorded. Press Record as filed again: a period is only recorded once.';
  return 'The return was not recorded. Show the period again and look at it before you record it.';
}

const amendmentRefusals: Record<string, string> = {
  ...refusals,
  requested: 'A request for this period is already recorded and waits for its outcome. Open it from Recorded returns.',
  requested_on: 'The date Inland Revenue got the request must be after the period ends and not after today.',
  unsettled: 'A booking of this period is not in the ledger yet. Try again once it is.',
  not_untaken: 'What can be added has changed. Check the list, then record the request.',
  not_requested: 'This return is not a request.',
  decided: 'The outcome of this request is already recorded.',
  decided_on: 'The date of the outcome must not be before the request or after today.',
};

export function amendmentProblem(error: ApiError): string {
  const role = error.details.find(({ code }) => code === 'no_role');
  if (role) return booksNeedSentence(role.value);
  const known = error.details.find(({ code }) => Object.hasOwn(amendmentRefusals, code));
  if (known) return amendmentRefusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to do this with a return.';
  if (error.status === 401) return 'Sign in again, then try again.';
  if (unanswered(error)) return 'No clear answer, so it may or may not be recorded. Try again: it is only recorded once.';
  return 'That was not done.';
}

export const problemWords = ({ end, words }: { readonly end: string; readonly words: string }, shown: string) =>
  end === shown ? words : `For the period ending ${formatDay(end, 0)}: ${words}`;

export const withReference = (words: string, { requestId }: ApiError) => (requestId ? `${words} Reference: ${requestId}` : words);

export function filingOf(previewId: string, filedOn: string, reference: string, note: string, bookOn?: string): TaxReturnFiling {
  return { previewId, filedOn, ...(bookOn && { bookOn }), ...(reference.trim() && { reference: reference.trim() }), ...(note.trim() && { note: note.trim() }) };
}

export type Standing = { readonly kind: 'open' | 'due' | 'none' } | { readonly kind: 'earlier'; readonly end: string; readonly ending: string };

export function standingOf(next: TaxReturns['next'], end: string, today: string): Standing {
  if (!next || next.end > end) return { kind: 'none' };
  if (next.end < end && next.end < today) return { kind: 'earlier', end: next.end, ending: formatDay(next.end, 0) };
  return { kind: end < today ? 'due' : 'open' };
}

function shifted(day: string, days: number): string {
  const moved = new Date(`${day}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

export const dayAfter = (day: string) => shifted(day, 1);

export const dayBefore = (day: string) => shifted(day, -1);

export function stateWords({ state, filedOn, requestedOn, decidedOn }: TaxReturnRecord): string {
  if (state === 'external') return 'Filed elsewhere';
  const [words, day] = {
    filed: ['Filed', filedOn],
    requested: ['Amendment requested', requestedOn],
    accepted: ['Amendment accepted', decidedOn],
    declined: ['Amendment declined', decidedOn],
    withdrawn: ['Withdrawn', null],
  }[state];
  return `${words} ${day ? formatDay(day, 0) : ''}`.trim();
}

const toPay = ({ boxes }: TaxReturnRecord) => boxes?.['15']?.amount;

export function recordViews(records: readonly TaxReturnRecord[], decimals: number) {
  return records.map((record) => {
    const view = recordView(record, decimals);
    const same = records.filter(({ period }) => period.end === record.period.end);
    if (same.some(({ version, state }) => state === 'accepted' && version > record.version)) return { ...view, state: `${view.state}, superseded by an amendment` };
    const before = same.filter(({ version, state }) => version < record.version && (state === 'filed' || state === 'accepted')).sort((a, b) => b.version - a.version).at(0);
    const [now, then] = [toPay(record), record.changeOnly ? '0' : before && toPay(before)];
    if (record.state === 'declined' || record.state === 'withdrawn' || now === undefined || then === undefined || record.version === 1) return view;
    const difference = BigInt(now) - BigInt(then);
    const size = formatFigure(String(difference < 0n ? -difference : difference), decimals);
    return { ...view, state: `${view.state}: ${size} ${difference < 0n ? 'less' : 'more'} to pay than before` };
  });
}

export function recordView(record: TaxReturnRecord, decimals: number) {
  const { period, changeOnly, reference, note, boxes: figures } = record;
  return {
    id: record.id,
    period: `${formatDay(period.start, 0)} to ${formatDay(period.end, 0)}`,
    state: stateWords(record),
    changeOnly,
    reference: reference ?? '',
    note: note ?? '',
    boxes: figures && boxes.map(({ number, label }) => ({ number, label, amount: formatFigure(figures[number]!.amount, decimals) })),
  };
}
