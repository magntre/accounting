import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { deductionsFor } from './paye.ts';
import { parseTaxCode } from './tax-code.ts';

function weekly(code: string, gross: string, payDate = '2027-06-04') {
  return deductionsFor({
    payDate: parseDate(payDate),
    frequency: 'weekly',
    taxCode: parseTaxCode(code),
    gross: parseNzd(gross),
  });
}

test('the independent earner credit starts at 24,000, reduces above 66,000 and ends at 70,000', () => {
  for (const [gross, credit] of [
    ['461.52', 0n],
    ['461.54', 1000n],
    ['1269.23', 1000n],
    ['1307.69', 500n],
    ['1346.16', 0n],
    ['1400', 0n],
  ] as const) {
    assert.equal(weekly('M', gross).paye.minor - weekly('ME', gross).paye.minor, credit, gross);
  }
});

test('no pay means nothing to deduct', () => {
  for (const code of ['M SL', 'ME SL', 'SA SL', 'ND']) {
    const { paye, studentLoan } = weekly(code, '0');
    assert.deepEqual([paye, studentLoan], [nzd(0n), nzd(0n)], code);
  }
});

test('a student loan starts above the pay period threshold for a main job', () => {
  assert.equal(weekly('M SL', '464.99').studentLoan.minor, 0n);
  assert.equal(weekly('M SL', '465').studentLoan.minor, 12n);
});

test('the result says which rules were used and whether they are still a draft', () => {
  assert.equal(weekly('M', '900', '2027-03-31').rules.status, 'final');
  assert.equal(weekly('M', '900', '2027-04-01').rules.status, 'draft');
});

test('a pay date without rules and a negative gross are not calculated', () => {
  for (const payDate of ['2026-03-31', '2028-04-01']) {
    assert.throws(() => weekly('M', '900', payDate), { code: 'no-rules-for-date' });
  }
  assert.throws(
    () => deductionsFor({ payDate: parseDate('2027-06-04'), frequency: 'weekly', taxCode: parseTaxCode('M'), gross: nzd(-1n) }),
    { code: 'invalid-amount' },
  );
});

test('the first and last days of the tables are calculated', () => {
  assert.equal(weekly('M', '900', '2026-04-01').rules.status, 'final');
  assert.equal(weekly('M', '900', '2028-03-31').rules.status, 'draft');
});

test('2026-27 bands and the levy maximum, worked by hand from annual pay', () => {
  for (const [gross, paye] of [
    ['200', '24.50'],
    ['1500', '326.64'],
    ['2000', '500.33'],
    ['3000', '847.83'],
    ['3020', '854.65'],
    ['3500', '1015.36'],
  ] as const) {
    assert.deepEqual(weekly('M', gross, '2026-06-05').paye, parseNzd(paye), gross);
  }
});
