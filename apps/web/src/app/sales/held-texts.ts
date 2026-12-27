import type { ApiError } from '../api.ts';

const reasons: Record<string, string> = {
  BAD_VALUE: 'Something in it cannot be read. Check its number, dates and amounts where it was made.',
  CREDIT_NOT_SUPPORTED: 'It has a credit note or credit applied, which cannot be taken in yet.',
  REFUND_NOT_SUPPORTED: 'It has a refund, which cannot be taken in yet.',
  FEE_NOT_SUPPORTED: 'A fee was taken from a payment, which cannot be taken in yet.',
  CURRENCY_OFF: 'It is in a currency the books do not know.',
  LINES_TOTAL: 'Its lines do not add up to its total.',
  TAX_RATE: 'The tax on a line is not at the standard rate.',
  NO_TAX_REASON: 'A line has no tax and does not say why.',
  PAYMENT_ID_IN_USE: 'Another payment already has the id of one of its payments.',
  NO_APPLIED_AMOUNT: 'A payment in another currency does not say how much of the invoice it paid.',
  OVERPAID: 'Its payments come to more than its total.',
  UNPAID_CLOSED: 'It is marked as closed, but its payments come to less than its total.',
  NUMBER_IN_USE: 'Another invoice already has this number.',
  UNKNOWN_GATEWAY: 'A payment came through a gateway that has no account here yet.',
  NO_RATE: 'There is no exchange rate for it yet, or a payment on it is in another currency. An owner adds rates in Settings, Exchange rates.',
  BEFORE_OPENING_UNMATCHED: 'It is dated before the opening balances and matches no invoice listed in them.',
  PAYMENT_REMOVED: 'A payment already booked is no longer on it.',
  CHANGED: 'It was changed after it was booked.',
};

export const reasonWords = (reason: string): string => (Object.hasOwn(reasons, reason) ? reasons[reason]! : `The books do not take it (${reason}).`);

export const noteProblem = (note: string): string | null => (note === '' || note.length > 500 ? 'Write a note of 1 to 500 characters first.' : null);

export function decideProblem(error: ApiError): string {
  if (error.details.some(({ code }) => code === 'note')) return 'A note is 1 to 500 characters on one line.';
  const role = error.details.find(({ code }) => code === 'no_role');
  if (role) return `It was not booked: no account has the role ${role.value}. Ask the person who runs the server to set one, then try again.`;
  if (error.status === 403) return 'You are not allowed to decide on held invoices.';
  if (error.retryable) return 'It is not known whether that was saved. Press the button again: an invoice is never booked twice.';
  return 'That could not be done. Try again.';
}

export function listProblem(error: ApiError): string {
  if (error.status === 403) return 'You are not allowed to see held invoices.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'The held invoices could not be read.';
}
