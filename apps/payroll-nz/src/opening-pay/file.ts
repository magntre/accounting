import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PaymentKind } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { dateOf, readLines, textOf, type Line } from '../records/cells.ts';

export const openingPayColumns = [
  'employee',
  'role',
  'start',
  'period_start',
  'period_end',
  'earned_on',
  'kind',
  'amount',
  'contractual',
  'regular',
] as const;

type Column = (typeof openingPayColumns)[number];

const everyKind: Record<PaymentKind, true> = {
  'time-worked': true,
  'paid-leave': true,
  'other-pay': true,
  reimbursement: true,
  'employer-superannuation': true,
  'acc-weekly-compensation': true,
  'cash-up': true,
};
const kinds = Object.keys(everyKind) as PaymentKind[];
const mostCents = 999_999_999n;
const mostRows = 2000;

export type OpeningPay = {
  readonly row: number;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly periodStart: CalendarDate;
  readonly periodEnd: CalendarDate;
  readonly earnedOn: CalendarDate;
  readonly kind: PaymentKind;
  readonly amountCents: bigint;
  readonly contractual: boolean;
  readonly regular: boolean;
};

function amountOf({ cell, bad }: Line<Column>): bigint | undefined {
  try {
    const { minor } = parseNzd(cell('amount'));
    if (minor <= mostCents) return minor;
    bad('amount', 'is at most 9999999.99');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    bad('amount', error.message);
  }
  return undefined;
}

function yesOrNo({ cell, bad }: Line<Column>, column: Column): boolean | undefined {
  const text = cell(column);
  if (text !== 'yes' && text !== 'no') {
    bad(column, 'is yes or no');
    return undefined;
  }
  return text === 'yes';
}

export function readOpeningPay(text: string, today: CalendarDate): { values: readonly OpeningPay[] } | { refused: readonly string[] } {
  return readLines(
    text,
    openingPayColumns,
    'payments',
    (line): OpeningPay | undefined => {
      const { row, cell, bad } = line;
      const employee = textOf(line, 'employee', 20);
      const role = textOf(line, 'role', 100);
      const starts = dateOf(line, 'start');
      const periodStart = dateOf(line, 'period_start');
      const periodEnd = dateOf(line, 'period_end');
      const earnedOn = dateOf(line, 'earned_on');
      const kind = kinds.find((one) => one === cell('kind'));
      if (!kind) bad('kind', `is one of ${kinds.join(', ')}`);
      const amountCents = amountOf(line);
      const contractual = yesOrNo(line, 'contractual');
      const regular = yesOrNo(line, 'regular');
      if (!starts || !periodStart || !periodEnd || !earnedOn || !kind) return undefined;
      if (amountCents === undefined || contractual === undefined || regular === undefined) return undefined;
      if (periodEnd < periodStart) bad('period_end', 'is before period_start');
      else if (earnedOn < periodStart || earnedOn > periodEnd) bad('earned_on', 'is outside the pay period');
      if (periodEnd > today) bad('period_end', 'is after today');
      return { row, employee, role, starts, periodStart, periodEnd, earnedOn, kind, amountCents, contractual, regular };
    },
    mostRows,
  );
}
