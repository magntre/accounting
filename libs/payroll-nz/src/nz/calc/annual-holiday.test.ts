import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate, type CalendarDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { annualHolidayPay, type AnnualHoliday } from './annual-holiday.ts';
import type { Payment, PaymentKind } from './earnings.ts';

function pay(earnedOn: CalendarDate, amount: string, extra: Partial<Payment> = {}): Payment {
  return { earnedOn, amount: parseNzd(amount), kind: 'time-worked', contractual: true, regular: true, ...extra };
}

function weeks(lastPayDay: CalendarDate, amounts: readonly string[]): Payment[] {
  return amounts.map((amount, index) => pay(addDays(lastPayDay, -7 * (amounts.length - 1 - index)), amount));
}

const steadyYear = (end: CalendarDate, amount: string) => weeks(end, Array<string>(52).fill(amount));

function holiday(changes: Partial<AnnualHoliday> & Pick<AnnualHoliday, 'payments'>): AnnualHoliday {
  return {
    leavePayPeriodStartsOn: parseDate('2028-04-01'),
    daysInHundredths: 400n,
    week: { daysInHundredths: 400n, agreedBy: 'both', agreedOn: parseDate('2027-01-01') },
    lastPayPeriod: { from: parseDate('2028-03-25'), to: parseDate('2028-03-31') },
    employedSince: parseDate('2025-01-06'),
    unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
    ...changes,
  };
}

const end = parseDate('2028-03-31');

test('Holidays Act s 5 and s 21: average weekly earnings take 12 months, so a bonus on the first day counts', () => {
  const bonus = pay(parseDate('2027-04-01'), '1500', { kind: 'other-pay', regular: false });
  const found = annualHolidayPay(holiday({ payments: [bonus, ...steadyYear(end, '1000')] }));
  assert.deepEqual([found.pay, found.basis], [parseNzd('1028.85'), 'average-weekly-earnings']);
  assert.deepEqual(found.ordinaryWeeklyPay, parseNzd('1000'));
});

test('varying hours: the last four weeks without the one-off payment against the year', () => {
  const lastFour = ['800', '450', '1000', '650'];
  const payments = [
    ...weeks(addDays(end, -28), ['600', ...Array<string>(47).fill('800')]),
    ...weeks(end, lastFour),
    pay(parseDate('2028-03-20'), '500', { kind: 'other-pay', regular: false }),
  ];
  const found = annualHolidayPay(holiday({ payments }));
  assert.deepEqual(found.ordinaryWeeklyPay, parseNzd('725'));
  assert.deepEqual([found.pay, found.averageWeeklyEarnings], [parseNzd('800'), parseNzd('800')]);
  const twoDays = annualHolidayPay(holiday({ payments, daysInHundredths: 200n }));
  assert.deepEqual(twoDays.pay, parseNzd('400'));
});

test('a monthly period is divided by 4 as section 8(2) reads, and says it is unsettled', () => {
  const found = annualHolidayPay(
    holiday({
      lastPayPeriod: { from: parseDate('2028-03-01'), to: end },
      payments: [pay(parseDate('2028-03-01'), '3428.57'), pay(end, '1000')],
    }),
  );
  assert.deepEqual(found.pay, parseNzd('1107.15'));
  assert.deepEqual(found.unsettled.map(({ question }) => question), ['E1']);
});

test('discretionary pay, reimbursements and employer superannuation are not gross earnings', () => {
  const excluded: Partial<Payment>[] = [
    { contractual: false },
    ...(['reimbursement', 'employer-superannuation', 'acc-weekly-compensation', 'cash-up'] as PaymentKind[]).map((kind) => ({ kind })),
  ];
  const payments = [...steadyYear(end, '1000'), ...excluded.map((extra) => pay(end, '900', extra))];
  assert.deepEqual(annualHolidayPay(holiday({ payments })).pay, parseNzd('1000'));
});

test('an ordinary week the employer can state is used when it is higher', () => {
  const found = annualHolidayPay(holiday({ payments: steadyYear(end, '900'), ordinaryWeeklyPay: parseNzd('1000') }));
  assert.deepEqual([found.pay, found.basis], [parseNzd('1000'), 'ordinary-weekly-pay']);
});

test('Holidays Act s 16(3): unpaid leave agreed to count lowers the divisor', () => {
  const payments = weeks(end, Array<string>(48).fill('800'));
  const found = annualHolidayPay(
    holiday({ payments, ordinaryWeeklyPay: parseNzd('1'), unpaidLeaveWeeks: { agreedToCount: 5n, notAgreed: 0n } }),
  );
  assert.deepEqual(found.pay, parseNzd('800'));
  const notAgreed = annualHolidayPay(holiday({ payments, unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 5n } }));
  assert.deepEqual(notAgreed.unsettled.map(({ question }) => question), ['E5']);
  assert.deepEqual(notAgreed.averageWeeklyEarnings, parseNzd('738.47'));
});

test('Holidays Act s 22(3): under 12 months the divisor is the weeks employed, part weeks whole', () => {
  const found = annualHolidayPay(
    holiday({ payments: weeks(end, Array<string>(10).fill('1000')), employedSince: parseDate('2028-01-25') }),
  );
  assert.deepEqual(found.averageWeeklyEarnings, parseNzd('1000'));
});

test('leave under the 2026 Act is not calculated', () => {
  const payments = steadyYear(end, '1000');
  const under2026Act = [
    { leavePayPeriodStartsOn: parseDate('2028-08-06') },
    { leavePayPeriodStartsOn: parseDate('2028-08-01'), employedSince: parseDate('2028-08-07') },
  ];
  for (const timing of under2026Act) {
    assert.throws(() => annualHolidayPay(holiday({ payments, ...timing })), { code: 'employment-leave-act-2026' });
  }
  const lastDay = annualHolidayPay(holiday({ payments, leavePayPeriodStartsOn: parseDate('2028-08-05') }));
  assert.deepEqual(lastDay.pay, parseNzd('1000'));
});

test('figures that cannot be right are refused', () => {
  const payments = steadyYear(end, '1000');
  const week = { daysInHundredths: 0n, agreedBy: 'both', agreedOn: parseDate('2027-01-01') };
  const wrong: Partial<AnnualHoliday>[] = [
    { daysInHundredths: 0n },
    { daysInHundredths: -100n },
    { week },
    { employedSince: parseDate('2028-04-01') },
    { lastPayPeriod: { from: parseDate('2028-04-01'), to: end } },
    { unpaidLeaveWeeks: { agreedToCount: 53n, notAgreed: 0n } },
    { unpaidLeaveWeeks: { agreedToCount: -1n, notAgreed: 0n } },
    { unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: -1n } },
  ];
  for (const changes of wrong) {
    assert.throws(() => annualHolidayPay(holiday({ payments, ...changes })), { code: 'invalid-leave' });
  }
});

test('employment from the first day of the 12 months divides by 52', () => {
  const found = annualHolidayPay(holiday({ payments: steadyYear(end, '1000'), employedSince: parseDate('2027-04-01') }));
  assert.deepEqual(found.averageWeeklyEarnings, parseNzd('1000'));
});

test('28 days are not longer than 4 weeks, 29 are', () => {
  const questions = (from: string) =>
    annualHolidayPay(holiday({ lastPayPeriod: { from: parseDate(from), to: end }, payments: steadyYear(end, '1000') }))
      .unsettled.map(({ question }) => question);
  assert.deepEqual(questions('2028-03-04'), []);
  assert.deepEqual(questions('2028-03-03'), ['E1']);
});

test('one week of unpaid leave not agreed to count raises no question', () => {
  const found = annualHolidayPay(
    holiday({ payments: steadyYear(end, '1000'), unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 1n } }),
  );
  assert.deepEqual(found.unsettled, []);
});

test('started a day into the 12 months: the 365 days count as 53 weeks', () => {
  const found = annualHolidayPay(holiday({ payments: steadyYear(end, '1000'), employedSince: parseDate('2027-04-02') }));
  assert.deepEqual(found.averageWeeklyEarnings, parseNzd('981.14'));
});

test('earnings that reverse to less than nothing are refused', () => {
  const payments = [pay(end, '100'), { ...pay(end, '0'), amount: { minor: -20000n, currency: 'NZD' as const } }];
  assert.throws(() => annualHolidayPay(holiday({ payments })), { code: 'invalid-leave' });
});

test('the day before the 12 months is left out, and paid leave is counted', () => {
  const dayBefore = pay(parseDate('2027-03-31'), '5200');
  const onLeave = steadyYear(end, '1000').map((payment) => ({ ...payment, kind: 'paid-leave' as const }));
  const found = annualHolidayPay(holiday({ payments: [dayBefore, ...onLeave] }));
  assert.deepEqual(found.averageWeeklyEarnings, parseNzd('1000'));
});

test('a higher ordinary weekly pay from the last four weeks is paid, by the days of the agreed week', () => {
  const payments = [...weeks(addDays(end, -28), Array<string>(48).fill('900')), ...weeks(end, Array<string>(4).fill('1000'))];
  const week = { daysInHundredths: 500n, agreedBy: 'both', agreedOn: parseDate('2027-01-01') };
  const found = annualHolidayPay(holiday({ payments, week, daysInHundredths: 200n }));
  assert.deepEqual([found.pay, found.basis], [parseNzd('400'), 'ordinary-weekly-pay']);
});

test('money dated before the employment started stays out, and a negative weekly pay is refused', () => {
  const payments = [...weeks(end, ['1000']), pay(parseDate('2028-03-20'), '9000'), pay(parseDate('2028-04-01'), '9000')];
  const found = annualHolidayPay(holiday({ payments, employedSince: parseDate('2028-03-25') }));
  assert.deepEqual([found.averageWeeklyEarnings, found.ordinaryWeeklyPay], [parseNzd('1000'), parseNzd('250')]);
  assert.throws(() => annualHolidayPay(holiday({ payments, ordinaryWeeklyPay: nzd(-100n) })), { code: 'invalid-leave' });
});

test('within 12 months, weeks of unpaid leave are not weeks worked (s 22(3))', () => {
  const asked = (agreedToCount: bigint, notAgreed: bigint) =>
    holiday({
      employedSince: addDays(end, -181),
      payments: [pay(end, '22000')],
      ordinaryWeeklyPay: parseNzd('800'),
      unpaidLeaveWeeks: { agreedToCount, notAgreed },
    });
  assert.deepEqual(annualHolidayPay(asked(0n, 4n)).pay, parseNzd('1000'));
  assert.deepEqual(annualHolidayPay(asked(1n, 3n)).pay, parseNzd('1000'));
  assert.deepEqual(annualHolidayPay(asked(0n, 0n)).pay, parseNzd('846.16'));
  assert.deepEqual(annualHolidayPay(asked(0n, 25n)).pay, parseNzd('22000'));
  assert.throws(() => annualHolidayPay(asked(0n, 26n)), { code: 'invalid-leave', message: /unpaid leave/ });
});

test('with overtime lately, a stated ordinary week gives way to a higher four week figure and no lower one', () => {
  const stated = (amount: string, overtimeInTheLastFourWeeks = true) =>
    annualHolidayPay(
      holiday({ payments: steadyYear(end, '1000'), ordinaryWeeklyPay: parseNzd(amount), overtimeInTheLastFourWeeks }),
    ).ordinaryWeeklyPay;
  assert.deepEqual(stated('800'), parseNzd('1000'));
  assert.deepEqual(stated('1200'), parseNzd('1200'));
  assert.deepEqual(stated('800', false), parseNzd('800'));
});
