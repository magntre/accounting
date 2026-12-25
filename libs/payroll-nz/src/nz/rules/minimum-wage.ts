import { parseDate } from '../../run/dates.ts';
import { nzd, type Money } from '../../run/money.ts';
import type { DatedTable } from './dated.ts';

export type MinimumRates = {
  readonly hour: Money;
  readonly day: Money;
  readonly week: Money;
  readonly fortnight: Money;
};

export type MinimumWage = {
  readonly adult: MinimumRates;
  readonly startingOut: MinimumRates;
  readonly training: MinimumRates;
};

const rates = (hour: bigint, day: bigint, week: bigint, fortnight: bigint): MinimumRates => ({
  hour: nzd(hour),
  day: nzd(day),
  week: nzd(week),
  fortnight: nzd(fortnight),
});

const lower2026 = rates(1916n, 15328n, 76640n, 153280n);

export const minimumWageRates: DatedTable<MinimumWage> = {
  missing: 'minimum-wage-not-entered',
  rows: [
    {
      from: parseDate('2026-04-01'),
      to: parseDate('2027-03-31'),
      source:
        'https://www.employment.govt.nz/pay-and-hours/pay-and-wages/minimum-wage/minimum-wage-rates-and-types',
      status: 'final',
      value: { adult: rates(2395n, 19160n, 95800n, 191600n), startingOut: lower2026, training: lower2026 },
    },
  ],
};
