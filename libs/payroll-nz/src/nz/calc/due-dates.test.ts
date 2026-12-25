import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd } from '../../run/money.ts';
import { deductionPaymentFor, employmentInformationDueOn } from './due-dates.ts';

test('employment information is due two working days after pay day', () => {
  const cases = [
    ['2027-04-01', '2027-04-05', 'the first day covered'],
    ['2028-03-31', '2028-04-04', 'the last day covered'],
    ['2027-05-03', '2027-05-05', 'two weekdays'],
    ['2027-05-06', '2027-05-10', 'over a weekend'],
    ['2027-05-08', '2027-05-11', 'paid on a Saturday'],
    ['2027-06-03', '2027-06-08', 'over the Sovereign’s Birthday'],
    ['2027-06-23', '2027-06-28', 'over Matariki'],
    ['2027-04-23', '2027-04-28', 'over ANZAC Day moved to Monday'],
    ['2027-12-22', '2027-12-24', 'the last day before the closedown'],
    ['2027-12-23', '2028-01-17', 'one day counted before the closedown'],
    ['2027-12-24', '2028-01-18', 'none counted before the closedown'],
    ['2027-12-31', '2028-01-18', 'paid in the closedown'],
    ['2028-01-10', '2028-01-18', 'paid after New Year in the closedown'],
  ];
  for (const [paid, due, what] of cases) {
    assert.equal(employmentInformationDueOn(parseDate(paid!)), due, what);
  }
});

const small = nzd(499_999_99n);
const large = nzd(500_000_00n);

test('a smaller employer pays by the 20th of the next month', () => {
  assert.equal(deductionPaymentFor(parseDate('2027-04-01'), nzd(0n)).frequency, 'monthly');
  for (const [paid, due] of [
    ['2027-04-01', '2027-05-20'],
    ['2027-04-30', '2027-05-20'],
    ['2027-12-31', '2028-01-20'],
    ['2028-03-31', '2028-04-20'],
  ]) {
    assert.deepEqual(deductionPaymentFor(parseDate(paid!), small), { frequency: 'monthly', dueOn: due }, paid);
  }
});

test('an employer from 500,000 dollars pays twice a month, with 15 January for late December', () => {
  for (const [paid, due] of [
    ['2027-05-01', '2027-05-20'],
    ['2027-05-15', '2027-05-20'],
    ['2027-05-16', '2027-06-05'],
    ['2027-12-15', '2027-12-20'],
    ['2027-12-16', '2028-01-15'],
    ['2028-02-29', '2028-03-05'],
  ]) {
    assert.deepEqual(deductionPaymentFor(parseDate(paid!), large), { frequency: 'twice-monthly', dueOn: due }, paid);
  }
});

test('refuses a date with no rules and an amount below zero', () => {
  for (const paid of ['2027-03-31', '2028-04-01']) {
    assert.throws(() => employmentInformationDueOn(parseDate(paid)), { code: 'no-rules-for-date' });
    assert.throws(() => deductionPaymentFor(parseDate(paid), small), { code: 'no-rules-for-date' });
  }
  assert.throws(() => deductionPaymentFor(parseDate('2027-05-01'), nzd(-1n)), { code: 'invalid-amount' });
});
