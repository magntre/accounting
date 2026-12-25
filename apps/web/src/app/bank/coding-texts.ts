import type { ApiError } from '../api.ts';
import { formatFigure } from '../format.ts';
import type { Unfinished } from './parts-draft.ts';

const missing = { pays: 'choose an account or a document', amount: 'enter an amount', tax: 'choose a tax code' };

export function unfinishedText(unfinished: Unfinished, decimals: number): string {
  if ('left' in unfinished) {
    const { left } = unfinished;
    const figure = formatFigure(String(left < 0n ? -left : left), decimals);
    return `The parts do not add up to the line: ${figure} ${left < 0n ? 'too much' : 'is left'}.`;
  }
  return `Part ${unfinished.row}: ${missing[unfinished.field]}.`;
}

const faults: Record<string, string> = {
  coded: 'this line is coded already',
  excluded: 'this line is left out',
  held: 'this line is held as a possible duplicate',
  gone: 'the bank no longer has this line',
  no_line: 'this line is no longer there',
  before_start: 'this line is dated before the bank account starts in the books',
  no_amount: 'a line of zero takes no coding',
  unknown_account: 'no account has this code',
  account: 'this account cannot be used here',
  unknown_document: 'this document is no longer open',
  twice: 'the same document is in two parts',
  bad_amount: 'this is not an amount that can be used',
  sum: 'the parts do not add up to the line',
  'tax-reason': 'choose the reason that goes with this tax code',
  supply_info: 'say whether the tax invoice is held for a purchase with tax, and leave it out otherwise',
  'not-registered': 'no tax code applies on this date',
  no_role: 'an account needed for this booking has no role yet. An administrator sets it',
  no_tax_account: 'no account is set for tax. An administrator sets it',
  plan_changed: 'what would be booked has changed. Look again before booking',
};

export function codingProblems(error: ApiError, saving: boolean): string[] {
  const listed = error.details.map(({ code, row }) => {
    const fault = Object.hasOwn(faults, code) ? faults[code]! : `the books do not take this (${code})`;
    return row === undefined ? `${fault[0]!.toUpperCase()}${fault.slice(1)}.` : `Part ${row}: ${fault}.`;
  });
  if (listed.length) return listed;
  if (error.status === 403) return ['You are not allowed to code bank lines.'];
  if (saving && error.retryable) return ['It is not known whether the line was booked. Press Book again: a line is never booked twice.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return ['The coding could not be checked. Try again.'];
}
