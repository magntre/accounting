import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate, weekday, type CalendarDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { matariki, movableHolidays } from '../rules/public-holidays.ts';
import {
  alternativeHolidayPay,
  publicHolidayEntitlement,
  publicHolidaysFor,
  weekendHolidayDates,
  type Attendance,
  type HolidayCalendar,
  type PublicHolidayDay,
} from './public-holidays.ts';

const weekends = ['2027-01-02', '2027-02-06', '2027-04-25', '2027-12-25', '2027-12-26'];

function calendar(worked: readonly string[], changes: Partial<HolidayCalendar> = {}): HolidayCalendar {
  return {
    year: 2027,
    weekendDaysOtherwiseWorked: new Map(weekends.map((day) => [parseDate(day), worked.includes(day)])),
    transferAgreed: false,
    ...changes,
  };
}

const datesOf = (request: HolidayCalendar) => publicHolidaysFor(request).map(({ date }) => date.slice(5));

function easterSunday(year: number): CalendarDate {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const epact = (19 * golden + century - Math.floor(century / 4) - Math.floor((8 * century + 13) / 25) + 15) % 30;
  const shift = (32 + 2 * (century % 4) + 2 * Math.floor((year % 100) / 4) - epact - ((year % 100) % 4)) % 7;
  const excess = Math.floor((golden + 11 * epact + 22 * shift) / 451);
  const dayOfMarch = epact + shift - 7 * excess + 22;
  return addDays(parseDate(`${year}-03-01`), dayOfMarch - 1);
}

test('each year of dates has Easter, the Monday holidays and a Matariki Friday where the calendar puts them', () => {
  assert.deepEqual(
    movableHolidays.rows.map(({ from }) => from),
    matariki.rows.map(({ from }) => from),
  );
  for (const { from, to, value } of matariki.rows) assert.ok(from <= value && value <= to);
  for (const { from, value } of movableHolidays.rows) {
    const year = Number(from.slice(0, 4));
    assert.equal(value.goodFriday, addDays(easterSunday(year), -2));
    assert.equal(value.easterMonday, addDays(easterSunday(year), 1));
    for (const [date, first, last] of [
      [value.sovereignsBirthday, '06-01', '06-07'],
      [value.labourDay, '10-22', '10-28'],
    ] as const) {
      assert.equal(weekday(date), 1);
      assert.ok(date >= `${year}-${first}` && date <= `${year}-${last}`);
    }
  }
  for (const { value } of matariki.rows) assert.equal(weekday(value), 5);
  assert.deepEqual(matariki.rows.map(({ value }) => value), ['2026-07-10', '2027-06-25', '2028-07-14']);
});

test('a weekend holiday stays for those who work that day and otherwise moves to Monday or Tuesday', () => {
  const rest = ['03-26', '03-29', '06-07', '06-25', '10-25'];
  const all = (moved: readonly string[]) => [...moved, ...rest].sort();
  assert.deepEqual(datesOf(calendar([])), all(['01-01', '01-04', '02-08', '04-26', '12-27', '12-28']));
  assert.deepEqual(datesOf(calendar(weekends)), all(['01-01', '01-02', '02-06', '04-25', '12-25', '12-26']));
  assert.deepEqual(datesOf(calendar(['2027-12-25'])), all(['01-01', '01-04', '02-08', '04-26', '12-25', '12-28']));
});

test('New Year on a weekend moves to Monday and Tuesday for those who do not work it', () => {
  assert.deepEqual(weekendHolidayDates(2027), weekends.map(parseDate));
  const undecided = new Map(weekendHolidayDates(2028).map((day) => [day, false]));
  assert.deepEqual(datesOf(calendar([], { year: 2028, weekendDaysOtherwiseWorked: undecided })).slice(0, 2), ['01-03', '01-04']);
});

test('a provincial anniversary is added once and two holidays on one day are one', () => {
  const anniversary = (date: string) => publicHolidaysFor(calendar([], { provinceAnniversary: parseDate(date) }));
  assert.equal(anniversary('2027-02-01').length, 12);
  assert.equal(anniversary('2027-03-29').length, 11);
  assert.equal(anniversary('2027-03-29').find(({ date }) => date === '2027-03-29')?.name, 'Easter Monday');
  assert.throws(() => anniversary('2028-01-31'), { code: 'invalid-leave' });
});

test('an undecided weekend day, an agreed transfer and a year with no dates are not guessed', () => {
  assert.throws(() => publicHolidaysFor(calendar([], { weekendDaysOtherwiseWorked: new Map() })), {
    message: 'Decide first whether 2027-01-02 would otherwise be a working day.',
  });
  assert.throws(() => publicHolidaysFor(calendar([], { transferAgreed: true })), { code: 'public-holiday-transfer' });
  assert.throws(() => publicHolidaysFor(calendar([], { year: 2029 })), { code: 'public-holidays-not-entered' });
});

const timing = { employedSince: parseDate('2025-01-06'), leavePayPeriodStartsOn: parseDate('2027-06-21') };

function entitlement(attendance: Attendance, changes: Partial<PublicHolidayDay> = {}) {
  return publicHolidayEntitlement({
    ...timing,
    otherwiseWorking: true,
    worksOnlyOnPublicHolidays: false,
    dayPay: parseNzd('200'),
    attendance,
    ...changes,
  });
}

function worked(minutes: bigint, penal: string, otherPay = '0'): Attendance {
  const hours = [{ minutes, rate: parseNzd('25'), penalRate: parseNzd(penal) }];
  return { kind: 'worked', time: { date: parseDate('2027-06-25'), hours }, otherPay: parseNzd(otherPay) };
}

test('work on a public holiday is paid the greater of time and a half without penal rates and the rate with them', () => {
  assert.deepEqual(entitlement(worked(360n, '15')), { pay: parseNzd('240'), alternativeHoliday: true });
  assert.deepEqual(entitlement(worked(300n, '0')), { pay: parseNzd('187.50'), alternativeHoliday: true });
  assert.deepEqual(entitlement(worked(20n, '0', '0.01')).pay, parseNzd('12.52'));
  assert.deepEqual(entitlement(worked(180n, '0'), { otherwiseWorking: false }), {
    pay: parseNzd('112.50'),
    alternativeHoliday: false,
  });
  assert.equal(entitlement(worked(60n, '0'), { worksOnlyOnPublicHolidays: true }).alternativeHoliday, false);
});

test('a holiday not worked is paid only on a working day, and earns another only when on call took the day', () => {
  const none = nzd(0n);
  const onCall = (hadNoWholeHoliday: boolean): Attendance => ({ kind: 'on-call-not-called', hadNoWholeHoliday });
  const sick: Attendance = { kind: 'was-to-work-but-sick-bereaved-or-affected-by-family-violence' };
  for (const attendance of [{ kind: 'did-not-work' } as const, sick, onCall(false)]) {
    assert.deepEqual(entitlement(attendance), { pay: parseNzd('200'), alternativeHoliday: false });
    assert.deepEqual(entitlement(attendance, { otherwiseWorking: false }), { pay: none, alternativeHoliday: false });
  }
  assert.equal(entitlement(onCall(true)).alternativeHoliday, true);
  assert.equal(entitlement(onCall(true), { otherwiseWorking: false }).alternativeHoliday, false);
  assert.equal(entitlement(onCall(true), { worksOnlyOnPublicHolidays: true }).alternativeHoliday, false);
  assert.throws(() => entitlement(sick, { dayPay: nzd(-1n) }), { code: 'invalid-leave' });
  assert.throws(() => entitlement(sick, { leavePayPeriodStartsOn: parseDate('2028-08-06') }), {
    code: 'employment-leave-act-2026',
  });
});

test('an alternative holiday is paid at the day taken, which is a working day and no public holiday', () => {
  const taken = (changes: Partial<Parameters<typeof alternativeHolidayPay>[0]>) =>
    alternativeHolidayPay({
      ...timing,
      takenOn: parseDate('2027-06-24'),
      otherwiseWorking: true,
      publicHolidays: publicHolidaysFor(calendar([])),
      dayPay: parseNzd('180'),
      ...changes,
    });
  assert.deepEqual(taken({}), parseNzd('180'));
  for (const wrong of [{ otherwiseWorking: false }, { takenOn: parseDate('2027-06-25') }, { dayPay: nzd(-1n) }]) {
    assert.throws(() => taken(wrong), { code: 'invalid-leave' });
  }
});

test('work on a holiday can be worked out from a portion of average daily pay (Holidays Act 2003 s 50(1)(a))', () => {
  const averaged = (portion: string, withPenalRates: string | null): Attendance => ({
    kind: 'worked-on-average-daily-pay',
    portion: parseNzd(portion),
    withPenalRates: withPenalRates === null ? 'cannot-be-determined' : parseNzd(withPenalRates),
  });
  assert.deepEqual(entitlement(averaged('160.01', null)), { pay: parseNzd('240.02'), alternativeHoliday: true });
  assert.deepEqual(entitlement(averaged('160', '250')).pay, parseNzd('250'));
  assert.deepEqual(entitlement(averaged('160', '239.99')).pay, parseNzd('240'));
  assert.throws(() => entitlement({ ...averaged('160', null), withPenalRates: undefined } as unknown as Attendance), { code: 'invalid-leave' });
  for (const negative of [{ portion: nzd(-1n) }, { withPenalRates: nzd(-1n) }]) {
    assert.throws(() => entitlement({ ...averaged('160', null), ...negative } as Attendance), { code: 'invalid-leave' });
  }
});
