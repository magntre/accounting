import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';
import { describe, fileProblem, type Words } from '../books/file-texts.ts';
import type { BankUpload, UploadedLine } from './upload-api.ts';

const words: Words = {
  bad_header: 'The headings are not the ones set for this account. Choose this account’s export from the bank.',
  field_count: 'This row does not have as many fields as the headings.',
  too_many_rows: 'The file has more than 5000 rows. Export a shorter period.',
  bad_date: 'This is not a date as this account’s export writes it.',
  future_date: 'The date is after today.',
  bad_amount: 'This is not an amount in the currency of the account.',
  both_amounts: 'Money in and money out are both filled. A line has one of them.',
  neither_amount: 'Neither money in nor money out is filled.',
  mixed_minus: 'Money out has a minus on some lines and not on others, so it is not clear which way this one goes. If it is money that came back, put it in the money in column of the file, without the minus.',
  signed_money_in: 'Money in has a minus sign. Check which columns are chosen.',
  long_description: 'The description is over 500 characters.',
  bad_add: 'This line can no longer be added. Check the file again.',
};

const needed = (headings: readonly string[]) =>
  `The headings are not the ones set for this account, which needs these: ${headings.join(', ')}. Choose this account’s export from the bank.`;

export const rowProblem = (detail: ErrorDetail, headings?: readonly string[]) => describe(detail, headings ? { ...words, bad_header: needed(headings) } : words);

export function problem(step: 'check' | 'take', error: ApiError): string {
  if (error.status === 403) return 'You do not have permission to take in a bank file. Ask an owner of the books.';
  if (error.status === 404) return 'That account is no longer there. Reload the page.';
  return fileProblem(error, step === 'take', { done: 'taken in', unsure: 'We could not tell whether the lines were taken in. Check the file again: lines already in are marked.' });
}

export const verdictWords: Record<UploadedLine['verdict'], string> = {
  new: 'New',
  possible: 'Possibly in already: a line has this amount on or near this date',
  known: 'In already: a line has the same date, amount and details',
  stored: 'Taken in from this file before',
};

const rank: Record<UploadedLine['verdict'], number> = { possible: 0, known: 1, new: 2, stored: 3 };

export const doubtfulFirst = (lines: readonly UploadedLine[]) => lines.toSorted((a, b) => rank[a.verdict] - rank[b.verdict]);

const lines = (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`;

export function summary({ lines: all }: BankUpload): string {
  const of = (verdict: UploadedLine['verdict']) => all.filter((line) => line.verdict === verdict).length;
  const parts = [
    [of('new'), 'new'],
    [of('possible'), 'possibly in already'],
    [of('known'), 'in already'],
    [of('stored'), 'taken in from this file before'],
  ] as const;
  const said = parts.filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`);
  return said.length ? `${lines(all.length)}: ${said.join(', ')}.` : 'The file has no lines to take in.';
}

export function leftOut({ zero, early }: BankUpload): string {
  const said = [zero > 0 && `${lines(zero)} of zero`, early > 0 && `${lines(early)} dated before the account’s first date`].filter(Boolean);
  return said.length ? `Left out: ${said.join(' and ')}.` : '';
}

export const takeLabel = (count: number) => `Take in ${lines(count)}`;

export function takenWords({ lines: all, upload }: BankUpload, shown: readonly number[]): string {
  if (upload === null) return 'Nothing was taken in. Check the file again to see what is in already.';
  const taken = all.filter((line) => line.chosen).map((line) => line.row);
  return taken.join() === shown.join() ? `Took in ${lines(taken.length)}.` : `Took in ${lines(taken.length)}, but not the ones shown: the account changed while they were stored.`;
}

const mostRows = 200;

export function preview(result: BankUpload) {
  const sorted = doubtfulFirst(result.lines);
  const doubtful = sorted.filter((line) => line.verdict === 'possible' || line.verdict === 'known').length;
  const rows = sorted.slice(0, Math.max(doubtful, mostRows));
  return { summary: summary(result), leftOut: leftOut(result), rows, more: sorted.length - rows.length };
}
