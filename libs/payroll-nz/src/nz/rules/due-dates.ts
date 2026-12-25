import { parseDate } from '../../run/dates.ts';
import { nzd, type Money } from '../../run/money.ts';
import type { DatedTable } from './dated.ts';

export type DueDateRules = {
  readonly employmentInformationWorkingDays: number;
  readonly closedown: { readonly fromMonthDay: string; readonly toMonthDay: string };
  readonly twiceMonthlyFrom: Money;
  readonly monthlyDueDay: number;
  readonly firstHalfLastDay: number;
  readonly firstHalfDueDay: number;
  readonly secondHalfDueDay: number;
  readonly lateDecemberDueDay: number;
};

export const dueDateRules: DatedTable<DueDateRules> = {
  missing: 'no-rules-for-date',
  rows: [
    {
      from: parseDate('2027-04-01'),
      to: parseDate('2028-03-31'),
      source: 'https://www.legislation.govt.nz/act/public/2007/0097/latest/whole.html',
      status: 'final',
      value: {
        employmentInformationWorkingDays: 2,
        closedown: { fromMonthDay: '12-25', toMonthDay: '01-15' },
        twiceMonthlyFrom: nzd(500_000_00n),
        monthlyDueDay: 20,
        firstHalfLastDay: 15,
        firstHalfDueDay: 20,
        secondHalfDueDay: 5,
        lateDecemberDueDay: 15,
      },
    },
  ],
};
