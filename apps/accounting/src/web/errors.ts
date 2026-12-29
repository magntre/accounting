import type { Refused } from '../refusal.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';

export * from '../../../../libs/signin/src/web/errors.ts';

const conflicts = ['registered', 'no_books', 'chart_exists', 'code_taken', 'type_held', 'type_booked', 'opening_exists', 'opening_added', 'opening_changed', 'opening_unbooked', 'reversal_pending', 'bank_first_date', 'pay_run_date', 'difference', 'coded', 'plan_changed', 'not_coded', 'coding_pending', 'not_held', 'held_changed', 'not_left_out', 'not_booked', 'entry_refused', 'dealt_already', 'journal_before_opening', 'journal_exists', 'history_covers', 'contact_exists', 'contact_changed', 'from_sender', 'bill_exists', 'payment_exists', 'write_off_exists', 'recovery_exists', 'credit_exists', 'credit_number', 'proposal_changed', 'connection_ended', 'assistant_not_allowed'];

export function rejected({ refused }: Refused): ApiError {
  const details = refused.map(({ code, row, column, value, on }) => ({ code, row, column, value, on }));
  if (refused.some(({ code }) => code === 'too_large')) return new ApiError('too_large', { details });
  const conflict = refused.some(({ code }) => conflicts.includes(code));
  return new ApiError(conflict ? 'conflict' : 'refused', { details });
}
