import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate, weekday } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import type { Payment } from './earnings.ts';
import { finalHolidayPay, holidaysWithinLeave, type FinalPay } from './final-pay.ts';

const paid = (earnedOn: string, amount: string, kind: Payment['kind'] = 'time-worked'): Payment => ({
  earnedOn: parseDate(earnedOn),
  amount: parseNzd(amount),
  kind,
  contractual: true,
  regular: true,
});

function final(changes: Partial<FinalPay> = {}): FinalPay {
  return {
    employedSince: parseDate('2026-09-07'),
    leavePayPeriodStartsOn: parseDate('2027-04-12'),
    endsOn: parseDate('2027-04-16'),
    payments: [paid('2026-09-11', '27400'), paid('2027-01-08', '600', 'paid-leave')],
    untakenHolidays: null,
    publicHolidaysInLeave: [],
    alternativeHolidays: { wholeDays: 0n, dayPay: parseNzd('0') },
    paidInAdvance: parseNzd('600'),
    ...changes,
  };
}

const twoWeeks = {
  daysInHundredths: 1000n,
  week: { daysInHundredths: 500n, agreedBy: 'both', agreedOn: parseDate('2025-03-01') },
  lastPayPeriod: { from: parseDate('2027-04-05'), to: parseDate('2027-04-09') },
  ordinaryWeeklyPay: parseNzd('900'),
  unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
};

const secondYear = final({
  employedSince: parseDate('2025-03-01'),
  payments: [paid('2026-04-30', '43100'), paid('2027-03-05', '6300')],
  untakenHolidays: twoWeeks,
  publicHolidaysInLeave: [{ on: parseDate('2027-04-26'), dayPay: parseNzd('190') }],
  paidInAdvance: parseNzd('0'),
});

test('within 12 months: 8% of everything earned, less holidays paid in advance (s 23)', () => {
  const pay = finalHolidayPay(final());
  assert.deepEqual(pay.eightPercent, { since: '2026-09-07', earnings: parseNzd('28000'), pay: parseNzd('1640') });
  assert.deepEqual(pay.total, parseNzd('1640'));
});

test('after 12 months: untaken weeks, the holiday within them, then 8% since the anniversary including both (ss 24-26, 40(3))', () => {
  const pay = finalHolidayPay(secondYear);
  assert.deepEqual(pay.untakenHolidays?.pay, parseNzd('1900'));
  assert.deepEqual(pay.publicHolidays, parseNzd('190'));
  assert.deepEqual(pay.eightPercent, { since: '2027-03-01', earnings: parseNzd('8390'), pay: parseNzd('671.20') });
  assert.deepEqual(pay.total, parseNzd('2761.20'));
});

test('alternative holidays are paid out and count for the 8%', () => {
  const pay = finalHolidayPay(final({ alternativeHolidays: { wholeDays: 2n, dayPay: parseNzd('200') } }));
  assert.deepEqual(pay.alternativeHolidays, parseNzd('400'));
  assert.deepEqual(pay.total, parseNzd('2072'));
});

test('holidays are due from the day after 12 months are complete, and an employer can say the date moved', () => {
  const lastDay = final({
    employedSince: parseDate('2026-04-17'),
    payments: [paid('2027-04-09', '1000')],
    untakenHolidays: 'all-taken',
    paidInAdvance: parseNzd('0'),
  });
  assert.equal(finalHolidayPay(lastDay).eightPercent.since, '2027-04-17');
  assert.deepEqual(finalHolidayPay(lastDay).total, parseNzd('0'));
  assert.equal(finalHolidayPay({ ...lastDay, untakenHolidays: null, endsOn: parseDate('2027-04-15') }).eightPercent.since, '2026-04-17');
  assert.equal(finalHolidayPay({ ...lastDay, untakenHolidays: null, lastEntitledOn: 'not-yet' }).eightPercent.since, '2026-04-17');
  assert.equal(finalHolidayPay({ ...secondYear, lastEntitledOn: parseDate('2027-03-15') }).eightPercent.since, '2027-03-15');
});

test('pay earned on the day holidays came due and on the last day is counted, and no other', () => {
  const days = ['2027-02-28', '2027-03-01', '2027-04-16', '2027-04-17'];
  const pay = finalHolidayPay({ ...secondYear, payments: days.map((day) => paid(day, '100')) });
  assert.deepEqual(pay.eightPercent.earnings, parseNzd('2190'));
});

test('someone who started on 29 February completes 12 months at the end of 28 February', () => {
  const leap = (endsOn: string, untakenHolidays: FinalPay['untakenHolidays']) =>
    finalHolidayPay(
      final({ employedSince: parseDate('2028-02-29'), endsOn: parseDate(endsOn), payments: [], untakenHolidays, paidInAdvance: parseNzd('0') }),
    ).eightPercent.since;
  assert.equal(leap('2029-02-27', null), '2028-02-29');
  assert.equal(leap('2029-02-28', 'all-taken'), '2029-03-01');
});

test('4 weeks due and not taken are paid, with 8% on them (ss 16(1), 24)', () => {
  const atTwelveMonths = (untakenHolidays: FinalPay['untakenHolidays']) =>
    final({
      employedSince: parseDate('2026-04-19'),
      leavePayPeriodStartsOn: parseDate('2027-04-19'),
      endsOn: parseDate('2027-04-18'),
      payments: [paid('2027-04-16', '1000')],
      untakenHolidays,
      paidInAdvance: parseNzd('0'),
    });
  const fourWeeks = {
    ...twoWeeks,
    daysInHundredths: 2000n,
    lastPayPeriod: { from: parseDate('2027-04-12'), to: parseDate('2027-04-18') },
    ordinaryWeeklyPay: parseNzd('1000'),
  };
  assert.deepEqual(finalHolidayPay(atTwelveMonths(fourWeeks)).total, parseNzd('4320'));
  assert.deepEqual(finalHolidayPay(atTwelveMonths('all-taken')).total, parseNzd('0'));
  assert.throws(() => finalHolidayPay(atTwelveMonths(null)), { code: 'invalid-leave', message: /all taken/ });
  assert.throws(() => finalHolidayPay(atTwelveMonths(undefined as unknown as null)), { code: 'invalid-leave', message: /all taken/ });
});

test('more paid in advance than the 8% is left to a person', () => {
  assert.deepEqual(finalHolidayPay(final({ paidInAdvance: parseNzd('2240') })).total, parseNzd('0'));
  assert.throws(() => finalHolidayPay(final({ paidInAdvance: parseNzd('3000') })), { code: 'leave-advance-above-final-pay' });
});

test('figures that cannot be right are refused, each for its own reason', () => {
  const holiday = (on: string, amount = parseNzd('190')) => ({ on: parseDate(on), dayPay: amount });
  const cases: readonly [FinalPay, RegExp][] = [
    [final({ endsOn: parseDate('2026-09-01') }), /end before it starts/],
    [final({ untakenHolidays: twoWeeks }), /No annual holidays are due yet/],
    [final({ untakenHolidays: 'all-taken' }), /No annual holidays are due yet/],
    [final({ publicHolidaysInLeave: [holiday('2027-04-26')] }), /within untaken holidays only/],
    [{ ...secondYear, untakenHolidays: 'all-taken' }, /within untaken holidays only/],
    [final({ lastEntitledOn: parseDate('2027-04-01') }), /first due after 12 months/],
    [{ ...secondYear, lastEntitledOn: parseDate('2026-02-28') }, /first due after 12 months/],
    [{ ...secondYear, lastEntitledOn: parseDate('2027-04-18') }, /first due after 12 months/],
    [{ ...secondYear, lastEntitledOn: 'not-yet', untakenHolidays: null, publicHolidaysInLeave: [] }, /after 24 months/],
    [final({ alternativeHolidays: { wholeDays: -1n, dayPay: parseNzd('200') } }), /cannot be negative/],
    [final({ alternativeHolidays: { wholeDays: 1n, dayPay: nzd(-1n) } }), /cannot be negative/],
    [final({ paidInAdvance: nzd(-1n) }), /cannot be negative/],
    [{ ...secondYear, publicHolidaysInLeave: [holiday('2027-04-26', nzd(-1n))] }, /cannot be negative/],
    [{ ...secondYear, publicHolidaysInLeave: [holiday('2027-04-16')] }, /in the year after/],
    [{ ...secondYear, publicHolidaysInLeave: [holiday('2028-04-17')] }, /in the year after/],
    [{ ...secondYear, publicHolidaysInLeave: [holiday('2027-04-26'), holiday('2027-04-26')] }, /in the year after/],
    [{ ...secondYear, endsOn: parseDate('2027-04-07') }, /cannot end after it/],
  ];
  for (const [wrong, message] of cases) {
    assert.throws(() => finalHolidayPay(wrong), { code: 'invalid-leave', message });
  }
});

test('the first and last dates that can be right are accepted', () => {
  for (const lastEntitledOn of ['2026-03-01', '2027-04-17']) {
    assert.equal(finalHolidayPay({ ...secondYear, lastEntitledOn: parseDate(lastEntitledOn) }).eightPercent.since, lastEntitledOn);
  }
  const yearAfter = [{ on: parseDate('2028-04-16'), dayPay: parseNzd('190') }];
  assert.deepEqual(finalHolidayPay({ ...secondYear, publicHolidaysInLeave: yearAfter }).publicHolidays, parseNzd('190'));
});

test('a moved first date can still be to come until the day before 24 months are complete', () => {
  const notYet = (endsOn: string) => finalHolidayPay(final({ employedSince: parseDate('2025-04-18'), endsOn: parseDate(endsOn), lastEntitledOn: 'not-yet' }));
  assert.equal(notYet('2027-04-16').eightPercent.since, '2025-04-18');
  assert.throws(() => notYet('2027-04-17'), { code: 'invalid-leave', message: /after 24 months/ });
});

test('a part of a cent of holiday pay is rounded up', () => {
  const pay = finalHolidayPay(final({ payments: [paid('2027-04-09', '100.01')], paidInAdvance: parseNzd('0') }));
  assert.deepEqual(pay.total, parseNzd('8.01'));
});

const weekdays = (date: ReturnType<typeof parseDate>) => weekday(date) !== 0 && weekday(date) !== 6;

test('Employment New Zealand, Final pay page (modified 2 November 2026), Tara: 5 days left take in 4 public holidays', () => {
  const holidays = ['2023-12-25', '2023-12-26', '2024-01-01', '2024-01-02', '2024-02-06'].map(parseDate);
  assert.deepEqual(holidaysWithinLeave(parseDate('2023-12-22'), 500n, weekdays, holidays), holidays.slice(0, 4));
});

test('a public holiday on a day not otherwise worked is not one of those within the leave', () => {
  const saturday = [parseDate('2027-04-24')];
  assert.deepEqual(holidaysWithinLeave(parseDate('2027-04-16'), 1000n, weekdays, saturday), []);
  assert.throws(() => holidaysWithinLeave(parseDate('2027-04-16'), -100n, weekdays, saturday), { code: 'invalid-leave' });
});

test('the same page, Jason: 4 weeks from 16 October take in Labour Day, which in 2026 is the 26th, not the 24th printed', () => {
  const holidays = [parseDate('2026-10-26')];
  assert.deepEqual(holidaysWithinLeave(parseDate('2026-10-16'), 2000n, weekdays, holidays), holidays);
  assert.deepEqual(holidaysWithinLeave(parseDate('2026-10-16'), 500n, weekdays, holidays), []);
  assert.deepEqual(holidaysWithinLeave(parseDate('2026-10-16'), 550n, weekdays, holidays), holidays);
  assert.throws(() => holidaysWithinLeave(parseDate('2026-10-16'), 100n, () => false, holidays), { code: 'invalid-leave' });
});
