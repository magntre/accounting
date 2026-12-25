import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { averageDailyPay, relevantDailyPay } from './daily-pay.ts';
import type { Payment } from './earnings.ts';

const date = parseDate('2027-06-11');
const timing = { employedSince: parseDate('2025-01-06'), leavePayPeriodStartsOn: parseDate('2027-06-07') };

test('relevant daily pay is what the day would have paid, penal rate and other pay included, rounded up', () => {
  const found = relevantDailyPay(
    timing,
    {
      date,
      hours: [
        { minutes: 360n, rate: parseNzd('25'), penalRate: parseNzd('15') },
        { minutes: 20n, rate: parseNzd('37.51'), penalRate: nzd(0n) },
      ],
    },
    parseNzd('5'),
  );
  assert.deepEqual(found, parseNzd('257.51'));
});

test('relevant daily pay refuses the 2026 Act and a day that cannot be right', () => {
  const day = (minutes: bigint, rate = nzd(2500n), penalRate = nzd(0n)) => ({
    date,
    hours: [{ minutes, rate, penalRate }],
  });
  assert.throws(() => relevantDailyPay({ ...timing, leavePayPeriodStartsOn: parseDate('2028-08-06') }, day(60n), nzd(0n)), {
    code: 'employment-leave-act-2026',
  });
  assert.deepEqual(relevantDailyPay(timing, day(1440n), nzd(0n)), parseNzd('600'));
  for (const wrong of [day(-60n), day(1441n), day(60n, nzd(-1n)), day(60n, nzd(1n), nzd(-1n))]) {
    assert.throws(() => relevantDailyPay(timing, wrong, nzd(0n)), { code: 'invalid-leave' });
  }
  assert.throws(() => relevantDailyPay(timing, day(60n), nzd(-1n)), { code: 'invalid-leave' });
});

test('52 weekly payments of $1,000 over 260 days worked are $200 a day (s 9A(2))', () => {
  const end = parseDate('2027-06-06');
  const payments: Payment[] = Array.from({ length: 52 }, (_, week) => ({
    earnedOn: addDays(end, -7 * week),
    amount: parseNzd('1000'),
    kind: 'time-worked',
    contractual: true,
    regular: true,
  }));
  const found = averageDailyPay({ ...timing, lastPayPeriodEnd: end, payments, daysWorked: 260n, because: 'daily-pay-cannot-be-determined' });
  assert.deepEqual(found.pay, parseNzd('200'));
});

test('average daily pay divides 52 weeks of gross earnings by the days worked or on paid leave', () => {
  const end = parseDate('2027-06-06');
  const day = (back: number, amount: string): Payment => ({
    earnedOn: addDays(end, -back),
    amount: parseNzd(amount),
    kind: 'time-worked',
    contractual: true,
    regular: true,
  });
  const payments = [day(0, '100'), day(0, '20'), day(1, '80'), day(363, '50'), day(364, '999'), { ...day(2, '10'), kind: 'other-pay' as const }];
  const asked = { ...timing, lastPayPeriodEnd: end, payments, daysWorked: 3n, because: 'daily-pay-varies-within-the-pay-period' as const };
  const found = averageDailyPay(asked);
  assert.deepEqual([found.days, found.pay], [3, parseNzd('86.67')]);
  assert.deepEqual(found.unsettled.map(({ question }) => question), ['E2']);
  const sinceStarting = averageDailyPay({ ...asked, employedSince: end, daysWorked: 1n });
  assert.deepEqual([sinceStarting.days, sinceStarting.pay], [1, parseNzd('120')]);
  assert.equal(averageDailyPay({ ...asked, daysWorked: 364n }).days, 364);
  for (const daysWorked of [undefined as unknown as bigint, 3 as unknown as bigint, 0n, -1n, 365n]) {
    assert.throws(() => averageDailyPay({ ...asked, daysWorked }), { code: 'invalid-leave', message: /days or part days/ });
  }
  assert.throws(() => averageDailyPay({ ...asked, employedSince: end, daysWorked: 2n }), { code: 'invalid-leave' });
  assert.throws(() => averageDailyPay({ ...asked, payments: [] }), { code: 'invalid-leave', message: /no earnings/ });
});
