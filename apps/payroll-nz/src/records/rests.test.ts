import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { paidPast, restsOnBirth, restsOnEnd, type ApprovedPay } from './rests.ts';

const pay: ApprovedPay = {
  employmentId: 'm1',
  from: parseDate('2027-03-01'),
  to: parseDate('2027-03-07'),
  payDate: parseDate('2027-03-10'),
  sawEnd: true,
  replaced: false,
};
const born = (was: string, now: string) => restsOnBirth([pay], parseDate(was), parseDate(now)) !== undefined;

test('a date of birth that approved pay read an age from stays', () => {
  assert.equal(born('1990-05-05', '1991-05-05'), false);
  assert.equal(born('2011-02-01', '2012-02-01'), true);
  assert.equal(born('2007-03-04', '2008-03-04'), true);
  assert.equal(born('1962-03-10', '1963-03-10'), true);
  assert.equal(born('2011-03-11', '2011-03-12'), false);
  assert.equal(born('2011-03-01', '2011-02-28'), false);
  assert.equal(born('2011-03-02', '2011-02-28'), true);
});

test('an age read on the pay date alone is not read in the period', () => {
  assert.equal(born('1962-03-05', '1962-03-06'), false);
  assert.equal(born('1962-03-10', '1962-03-11'), true);
});

test('an end stays once a run worked out with it paid the employment to that day or later', () => {
  const rests = (was: string, employment = 'm1', sawEnd = true) => restsOnEnd([{ ...pay, sawEnd }], employment, parseDate(was)) !== undefined;
  assert.equal(rests('2027-03-31'), false);
  assert.equal(rests('2027-03-07'), true);
  assert.equal(rests('2027-03-03'), true);
  assert.equal(rests('2027-03-03', 'm2'), false);
  assert.equal(rests('2027-03-03', 'm1', false), false);
});

test('pay past a last day is named once, unless it was worked out on that day or has been corrected', () => {
  const late = { ...pay, sawEnd: false };
  const period = [{ from: pay.from, to: pay.to }];
  assert.deepEqual(paidPast([late, late], 'm1', pay.from), period);
  for (const none of [{ ...late, sawEnd: true }, { ...late, replaced: true }, { ...late, employmentId: 'm2' }]) assert.deepEqual(paidPast([none], 'm1', pay.from), []);
  assert.deepEqual(paidPast([late], 'm1', pay.to), []);
});
