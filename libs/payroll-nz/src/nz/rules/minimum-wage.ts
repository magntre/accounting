import { parseDate } from '../../run/dates.ts';
import { nzd, type Money } from '../../run/money.ts';
import type { DatedTable } from './dated.ts';

export type MinimumWage = {
  readonly adult: Money;
  readonly startingOut: Money;
  readonly training: Money;
};

export const minimumWagePerHour: DatedTable<MinimumWage> = {
  missing: 'minimum-wage-not-entered',
  rows: [
    {
      from: parseDate('2026-04-01'),
      to: parseDate('2027-03-31'),
      source:
        'https://www.employment.govt.nz/pay-and-hours/pay-and-wages/minimum-wage/minimum-wage-rates-and-types',
      status: 'final',
      value: { adult: nzd(2395n), startingOut: nzd(1916n), training: nzd(1916n) },
    },
  ],
};
