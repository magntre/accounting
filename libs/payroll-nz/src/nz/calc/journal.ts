import type { CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import type { CalculatedPay } from './pay-run.ts';

const roles = [
  ['wages', 'debit', (pay: CalculatedPay) => pay.gross.minor],
  ['employer-kiwisaver', 'debit', (pay: CalculatedPay) => pay.kiwisaverEmployer.minor],
  ['paye-payable', 'credit', (pay: CalculatedPay) => pay.paye.minor],
  ['student-loan-payable', 'credit', (pay: CalculatedPay) => pay.studentLoan.minor],
  [
    'kiwisaver-payable',
    'credit',
    (pay: CalculatedPay) => pay.kiwisaverEmployee.minor + pay.kiwisaverEmployer.minor - pay.esct.minor,
  ],
  ['esct-payable', 'credit', (pay: CalculatedPay) => pay.esct.minor],
  [
    'other-deductions-payable',
    'credit',
    (pay: CalculatedPay) => pay.deductions.reduce((cents, { amount }) => cents + amount.minor, 0n),
  ],
  ['net-pay-payable', 'credit', (pay: CalculatedPay) => pay.net.minor],
] as const;

export type JournalRole = (typeof roles)[number][0];

export type Journal = {
  readonly sourceId: string;
  readonly date: CalendarDate;
  readonly currency: 'NZD';
  readonly lines: readonly { readonly role: JournalRole; readonly side: 'debit' | 'credit'; readonly minor: bigint }[];
};

export function journalOf(runId: string, pays: readonly CalculatedPay[]): Journal {
  const date = pays[0]?.payDate;
  if (!date || pays.some(({ payDate }) => payDate !== date)) {
    throw new InvalidInput('invalid-date', 'A journal is for one run: at least one pay, all with the same pay date.');
  }
  return {
    sourceId: runId,
    date,
    currency: 'NZD',
    lines: roles
      .map(([role, side, of]) => ({ role, side, minor: pays.reduce((cents, pay) => cents + of(pay), 0n) }))
      .filter(({ minor }) => minor !== 0n),
  };
}
