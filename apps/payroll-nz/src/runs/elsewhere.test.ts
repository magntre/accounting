import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate as day } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { recordingAsked } from '../web/pay-runs.ts';
import { problemWith } from './elsewhere.ts';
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
  assert.match(problem({ leave: [{ date: day('2027-03-29'), kind: 'sick' }] })!, /from 2027-03-22 to 2027-03-28/);
  assert.match(problem({ days: [...record.days, ...record.days] })!, /day of work is given twice/);
  assert.match(problem({ leave: [...record.leave, ...record.leave] })!, /day of leave is given twice/);
  assert.match(problem({ publicHolidays: [{ date: day('2027-03-24'), worked: true, alternativeOwed: false }] })!, /not a public holiday/);
  assert.match(problem({ publicHolidays: [{ date: day('2027-03-26'), worked: false, alternativeOwed: true }] })!, /only for a public holiday that was worked/);
  assert.match(problem({ days: [] })!, /days worked or on paid leave/);
  const only = (kind: 'reimbursement' | 'other-pay') => problem({ days: [], lines: [{ ...record.lines[0]!, kind }] });
  assert.match(only('reimbursement')!, /pay for work or leave/);
  assert.equal(only('other-pay'), undefined);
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
  for (const amount of [800, '-1', '1.5', '10000000.00']) {
    assert.throws(() => recordingAsked({ ...body, lines: [{ ...body.lines[0], amount }] }), { code: 'bad_request' });
  }
  assert.throws(() => recordingAsked({ ...body, leave: [{ date: '2027-03-23', kind: 'holiday' }] }), { code: 'bad_request' });
  assert.throws(() => recordingAsked({ ...body, days: [{ date: '2027-03-22', day: 'worked', hoursHundredths: 2401 }] }), { code: 'bad_request' });
});
