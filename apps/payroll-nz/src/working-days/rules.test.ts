import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { proposed, refusedAnswer, refusedPartDay, sameWeekdaysBefore, working, type Answer, type OnRecord } from './rules.ts';

const kingsBirthday = parseDate('2025-06-02');
const starts = parseDate('2024-03-04');
const today = parseDate('2025-06-03');
const varying = (worked: number) => ({
  workPattern: 'not-specified',
  starts,
  today,
  worked: new Set(sameWeekdaysBefore(kingsBirthday).slice(0, worked)),
});

test('the thirteen same weekdays before the day are looked at, newest first', () => {
  const days = sameWeekdaysBefore(kingsBirthday);
  assert.equal(days.length, 13);
  assert.equal(days[0], '2025-05-26');
  assert.equal(days[12], '2025-03-03');
});

test('terms that fix the weekdays answer without anyone confirming', () => {
  const terms = { workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8', starts, today, worked: new Set<never>() };
  const holiday = proposed(kingsBirthday, terms);
  assert.deepEqual(holiday, { from: 'terms', working: true });
  assert.equal(working(holiday, undefined), true);
  assert.equal(working(holiday, false), false);
  assert.deepEqual(proposed(parseDate('2025-06-07'), terms), { from: 'terms', working: false });
});

test('where the terms do not fix the weekdays, more than half of them is only a proposal', () => {
  assert.deepEqual(proposed(kingsBirthday, varying(9)), { from: 'history', working: true, worked: 9, weeks: 13 });
  assert.deepEqual(proposed(kingsBirthday, varying(6)), { from: 'history', working: false, worked: 6, weeks: 13 });
  assert.equal(proposed(kingsBirthday, { ...varying(7), workPattern: undefined }).from, 'history');
  const fourWeeks = { starts: parseDate('2025-05-05') };
  assert.deepEqual(proposed(kingsBirthday, { ...varying(2), ...fourWeeks }), { from: 'history', working: false, worked: 2, weeks: 4 });
  assert.equal(working(proposed(kingsBirthday, varying(9)), undefined), undefined);
  assert.equal(working(proposed(kingsBirthday, varying(9)), false), false);
});

test('hours worked on the public holiday itself do not make it a working day', () => {
  const onTheDay = { ...varying(0), worked: new Set([kingsBirthday]) };
  assert.deepEqual(proposed(kingsBirthday, onTheDay), { from: 'history', working: false, worked: 0, weeks: 13 });
});

test('weeks before the employment, and weeks still to come, are not counted', () => {
  const recent = { ...varying(4), starts: parseDate('2025-05-05') };
  assert.deepEqual(proposed(kingsBirthday, recent), { from: 'history', working: true, worked: 4, weeks: 4 });
  const ahead = { ...varying(4), today: parseDate('2025-05-13') };
  assert.deepEqual(proposed(kingsBirthday, ahead), { from: 'history', working: false, worked: 2, weeks: 11 });
  assert.deepEqual(proposed(kingsBirthday, { ...varying(0), starts: kingsBirthday }), { from: 'nothing' });
});

test('a way of paying the rest of a day needs a part day, and a sick day needs one left', () => {
  const code = (partDay: string | undefined, sickDay?: boolean) =>
    refusedPartDay(partDay, sickDay === undefined ? null : { sickDay })?.refused[0]!.code;
  assert.equal(code(undefined), undefined);
  assert.equal(code('paid'), 'not_part_day');
  assert.equal(code('sick-day', false), 'no_sick_day');
  assert.equal(code('sick-day', true), undefined);
  for (const partDay of ['paid', 'unpaid']) assert.equal(code(partDay, false), undefined);
});

test('an answer needs an employed day after the switch, a reason, and replaces only the current one', () => {
  const answer: Answer = { employmentId: 'e', date: kingsBirthday, working: true, reason: 'agreed on the day' };
  const onRecord: OnRecord = { switchesOn: undefined, employment: { starts, ends: null }, current: undefined };
  const code = (change: Partial<Answer>, held: Partial<OnRecord> = {}) =>
    refusedAnswer({ ...answer, ...change }, { ...onRecord, ...held })?.refused[0]!.code;
  assert.equal(code({}), undefined);
  assert.equal(code({}, { employment: undefined }), 'unknown_employment');
  assert.equal(code({}, { employment: { starts: today, ends: null } }), 'not_employed');
  assert.equal(code({}, { employment: { starts, ends: starts } }), 'not_employed');
  assert.equal(code({}, { switchesOn: today }), 'before_switch');
  assert.equal(code({}, { employment: { starts: kingsBirthday, ends: kingsBirthday }, switchesOn: kingsBirthday }), undefined);
  assert.equal(code({ reason: '😀'.repeat(200) }), undefined);
  assert.equal(code({ reason: '  ' }), 'bad_reason');
  assert.equal(code({ reason: 'a\nb' }), 'bad_reason');
  assert.equal(code({ reason: 'a'.repeat(201) }), 'bad_reason');
  assert.equal(code({}, { current: 'x' }), 'already_answered');
  assert.equal(code({ replaces: 'x' }, { current: 'x' }), undefined);
  assert.equal(code({ replaces: 'x' }, { current: 'y' }), 'not_current');
  assert.equal(code({ working: false, averagePay: true }), 'not_working');
  assert.equal(code({ working: false, payHundredths: 800n }), 'not_working');
  for (const payHundredths of [5n, 2400n]) assert.equal(code({ payHundredths, averagePay: true }), undefined);
  for (const payHundredths of [0n, 801n, 2405n]) assert.equal(code({ payHundredths }), 'bad_hours');
  assert.equal(code({ working: false, overtimeHundredths: 100n }), 'not_working');
  assert.equal(code({ working: false, partDay: 'paid' }), 'not_working');
  assert.equal(code({ partDay: 'half' }), 'unknown_choice');
  for (const partDay of ['sick-day', 'paid', 'unpaid']) assert.equal(code({ partDay }), undefined);
  assert.equal(code({ overtimeHundredths: 0n }), undefined);
  assert.equal(code({ payHundredths: 2300n, overtimeHundredths: 100n }), undefined);
  for (const [payHundredths, overtimeHundredths] of [[2300n, 105n], [800n, 2405n], [800n, -5n], [800n, 101n]] as const) {
    assert.equal(code({ payHundredths, overtimeHundredths }), 'bad_hours');
  }
  assert.equal(code({ overtimeHundredths: 100n, averagePay: true }), 'average_has_overtime');
});
