import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate as day } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { recordingAsked } from '../web/pay-runs.ts';
import { holidaysIn, problemWith, sameRecord } from './elsewhere.ts';
import type { PaidElsewhere } from './past.ts';

const record: PaidElsewhere = {
  paidOn: day('2027-03-31'),
  lines: [{ kind: 'time-worked', amountCents: 80_000n, contractual: true, regular: true }],
  days: [{ date: day('2027-03-22'), day: 'worked', hoursHundredths: 800 }],
  leave: [{ date: day('2027-03-23'), kind: 'sick' }],
  publicHolidays: [{ date: day('2027-03-26'), worked: false, alternativeOwed: false }],
};

const problem = (change: Partial<PaidElsewhere>) => problemWith({ ...record, ...change }, day('2027-03-22'), day('2027-03-28'), day('2027-04-01'));

test('a record of pay paid elsewhere holds only what its period can hold', () => {
  assert.equal(problem({}), undefined);
  assert.match(problem({ lines: [] })!, /pay for work or leave/);
  assert.match(problem({ paidOn: day('2027-03-21') })!, /from 2027-03-22 to today/);
  assert.match(problem({ paidOn: day('2027-04-02') })!, /from 2027-03-22 to today/);
  assert.equal(problem({ paidOn: day('2027-03-22') }), undefined);
  assert.equal(problem({ paidOn: day('2027-04-01') }), undefined);
  assert.match(problem({ leave: [{ date: day('2027-03-29'), kind: 'sick' }] })!, /from 2027-03-22 to 2027-03-28/);
  assert.match(problem({ days: [...record.days, ...record.days] })!, /day of work is given twice/);
  assert.match(problem({ leave: [...record.leave, ...record.leave] })!, /day of leave is given twice/);
  const rest = (hoursHundredths: number) => [...record.days, { date: day('2027-03-22'), day: 'paid-leave' as const, hoursHundredths }];
  assert.equal(problem({ days: rest(1600) }), undefined);
  assert.match(problem({ days: rest(1601) })!, /more than 24 hours/);
  assert.match(problem({ publicHolidays: [{ date: day('2027-03-24'), worked: true, alternativeOwed: false }] })!, /not a public holiday/);
  assert.match(problem({ publicHolidays: [{ date: day('2027-03-26'), worked: false, alternativeOwed: true }] })!, /only for a public holiday that was worked/);
  assert.match(problem({ days: [] })!, /days worked or on paid leave/);
  const holiday = { date: day('2027-03-26'), worked: true, alternativeOwed: true };
  assert.match(problem({ publicHolidays: [holiday] })!, /2027-03-26 is answered as a public holiday worked/);
  const onHoliday = [...record.days, { date: day('2027-03-26'), day: 'worked' as const, hoursHundredths: 800 }];
  assert.equal(problem({ publicHolidays: [holiday], days: onHoliday }), undefined);
  assert.match(problem({ days: onHoliday })!, /2027-03-26 is among the days worked, so the public holiday on it cannot be answered as not worked/);
  const anniversary = { date: day('2027-03-22'), worked: true, alternativeOwed: true };
  assert.equal(problem({ anniversaryDay: anniversary }), undefined);
  assert.equal(problem({ anniversaryDay: null }), undefined);
  assert.match(problem({ anniversaryDay: { ...anniversary, date: day('2027-03-29') } })!, /from 2027-03-22 to 2027-03-28/);
  assert.match(problem({ anniversaryDay: { ...anniversary, date: day('2027-03-24') } })!, /2027-03-24 is answered as a public holiday worked/);
  assert.match(problem({ anniversaryDay: { ...anniversary, worked: false, alternativeOwed: false } })!, /2027-03-22 is among the days worked/);
  assert.match(problem({ anniversaryDay: { ...anniversary, date: day('2027-03-26') } })!, /public holiday is given twice/);
  const only = (kind: 'reimbursement' | 'other-pay') => problem({ days: [], lines: [{ ...record.lines[0]!, kind }] });
  assert.match(only('reimbursement')!, /pay for work or leave/);
  assert.equal(only('other-pay'), undefined);
});

test('a record sent again with its lists in another order is the same record', () => {
  const two = { ...record, days: [...record.days, { date: day('2027-03-24'), day: 'worked' as const, hoursHundredths: 800 }] };
  assert.ok(sameRecord(two, { ...two, days: [...two.days].reverse() }));
  assert.ok(!sameRecord(two, record));
  assert.ok(!sameRecord(two, null));
  assert.ok(sameRecord(null, null));
});

test('a record is read from the wire with money as a string, and anything else is refused', () => {
  const ids = { id: '00000000-0000-4000-8000-000000000001', employment: '00000000-0000-4000-8000-000000000002', replaces: null };
  const body = {
    ...ids,
    paidOn: '2027-03-31',
    lines: [{ kind: 'time-worked', amount: '800.00', contractual: true, regular: true }],
    days: [{ date: '2027-03-22', day: 'worked', hoursHundredths: 800 }],
    leave: [{ date: '2027-03-23', kind: 'sick' }],
    publicHolidays: [{ date: '2027-03-26', worked: false, alternativeOwed: false }],
  };
  assert.deepEqual(recordingAsked(body).record, record);
  assert.equal(recordingAsked({ ...ids, takeBack: true }).record, null);
  assert.equal(recordingAsked({ ...body, anniversaryDay: null }).record!.anniversaryDay, null);
  const anniversary = { date: '2027-03-22', worked: true, alternativeOwed: true };
  assert.deepEqual(recordingAsked({ ...body, anniversaryDay: anniversary }).record!.anniversaryDay, { ...anniversary, date: day('2027-03-22') });
  for (const amount of [800, '-1', '1.5', '10000000.00']) {
    assert.throws(() => recordingAsked({ ...body, lines: [{ ...body.lines[0], amount }] }), { code: 'bad_request' });
  }
  assert.throws(() => recordingAsked({ ...body, leave: [{ date: '2027-03-23', kind: 'holiday' }] }), { code: 'bad_request' });
  assert.throws(() => recordingAsked({ ...body, days: [{ date: '2027-03-22', day: 'worked', hoursHundredths: 2401 }] }), { code: 'bad_request' });
});

test('a period over the new year asks about the holidays of both years, each on the day it falls and the day it moves to', () => {
  assert.deepEqual(holidaysIn(day('2027-12-25'), day('2028-01-03')), ['2027-12-25', '2027-12-26', '2027-12-27', '2027-12-28', '2028-01-01', '2028-01-02', '2028-01-03']);
  assert.deepEqual(holidaysIn(day('2027-03-01'), day('2027-03-07')), []);
});
