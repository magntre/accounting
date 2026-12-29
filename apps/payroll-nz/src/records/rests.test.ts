import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { restingOnBirth, restsOnEnd, type ApprovedPay } from './rests.ts';

const pay: ApprovedPay = {
  run: 'r1',
  employmentId: 'm1',
  from: parseDate('2027-03-01'),
  to: parseDate('2027-03-07'),
  payDate: parseDate('2027-03-10'),
  readFrom: parseDate('2027-03-01'),
  readTo: parseDate('2027-03-07'),
  sawEnd: true,
  replaced: false,
};
const born = (was: string, now: string) => restingOnBirth([pay], parseDate(was), parseDate(now)).length > 0;

test('a date of birth that approved pay read an age from stays', () => {
  assert.equal(born('1990-05-05', '1991-05-05'), false);
  assert.equal(born('2011-03-05', '2011-03-05'), false);
  assert.equal(born('2011-02-01', '2012-02-01'), true);
  assert.equal(born('2007-03-04', '2008-03-04'), false);
  assert.equal(born('2009-03-04', '2010-03-04'), false);
  assert.equal(born('1962-03-10', '1963-03-10'), true);
  assert.equal(born('2011-03-11', '2011-03-12'), false);
  assert.equal(born('2011-03-01', '2011-02-28'), false);
  assert.equal(born('2011-03-02', '2011-02-28'), true);
});

test('every run an age is read differently in is listed, leave dated outside its period included', () => {
  const ahead = { ...pay, run: 'r2', readTo: parseDate('2027-03-21') };
  const listed = (was: string, now: string) => restingOnBirth([pay, ahead], parseDate(was), parseDate(now)).map((one) => one.run);
  assert.deepEqual(listed('2011-03-20', '2011-03-14'), ['r2']);
  assert.deepEqual(listed('2011-02-01', '2012-02-01'), ['r1', 'r2']);
});

test('an age read on the pay date alone is not read in the period', () => {
  assert.equal(born('1962-03-05', '1962-03-06'), false);
  assert.equal(born('1962-03-10', '1962-03-11'), true);
});

test('18, and 20 for the adult rate, mark nothing on a pay of August 2026', () => {
  const august = { from: parseDate('2026-08-03'), to: parseDate('2026-08-09'), payDate: parseDate('2026-08-12') };
  const marked = (was: string, now: string) =>
    restingOnBirth([{ ...pay, ...august, readFrom: august.from, readTo: august.to }], parseDate(was), parseDate(now)).length > 0;
  assert.equal(marked('2008-01-01', '2009-01-01'), false);
  assert.equal(marked('2006-01-01', '2007-01-01'), false);
  assert.equal(marked('2010-01-01', '2011-01-01'), true);
  assert.equal(marked('1961-01-01', '1962-01-01'), true);
});

test('an end stays once a run worked out with it paid the employment to that day or later', () => {
  const rests = (was: string, employment = 'm1', sawEnd = true) => restsOnEnd([{ ...pay, sawEnd }], employment, parseDate(was)) !== undefined;
  assert.equal(rests('2027-03-31'), false);
  assert.equal(rests('2027-03-07'), true);
  assert.equal(rests('2027-03-03'), true);
  assert.equal(rests('2027-03-03', 'm2'), false);
  assert.equal(rests('2027-03-03', 'm1', false), false);
});
