import type { Money, PayRunRef } from './routes.ts';

export type PayRunNamed = Pick<PayRunRef, 'payDate' | 'period' | 'correction' | 'tellingTotal'>;

export function payRunName(
  { payDate, period, correction, tellingTotal }: PayRunNamed,
  day: (date: string) => string,
  total: (money: Money) => string,
): string {
  return [
    `paid ${day(payDate)}`,
    period && `for ${day(period.from)} to ${day(period.to)}`,
    correction && 'correction',
    tellingTotal && total(tellingTotal),
  ]
    .filter(Boolean)
    .join(', ');
}
