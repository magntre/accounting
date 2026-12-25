import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { esctOn, esctRate, kiwisaverContributions, type DeductionNotice, type KiwisaverPayment } from './kiwisaver.ts';

function week(gross: string, changes: Partial<KiwisaverPayment> = {}) {
  const found = kiwisaverContributions({
    payDate: parseDate('2027-05-07'),
    calculatedOn: parseDate('2027-05-06'),
    bornOn: parseDate('1990-01-01'),
    deductionBase: parseNzd(gross),
    employerBase: parseNzd(gross),
    membership: 'member',
    notices: [],
    employerUsesReducedRate: false,
    contribution: 'on-top-of-pay',
    ...changes,
  });
  return [found.employee.minor, found.employer.minor];
}

const notice = (date: string, deduct: DeductionNotice['deduct']) => ({ receivedOn: parseDate(date), deduct });

test('CASE V0.8, 09 December 2026, 3.7, page 22: contributions and ESCT on 861.85', () => {
  for (const [rate, esct, contribution, tax] of [
    [350n, 1050n, 3016n, 315n],
    [400n, 1750n, 3447n, 595n],
    [600n, 3000n, 5171n, 1530n],
    [800n, 3300n, 6894n, 2244n],
    [1000n, 3900n, 8618n, 3354n],
  ] as const) {
    const [employee, employer] = week('861.85', { notices: [notice('2027-04-01', { basisPoints: rate })] });
    assert.equal(employee, contribution);
    assert.equal(esctOn(nzd(contribution), esct).minor, tax);
    assert.equal(employer, 3016n);
  }
});

test('a reduction applies from the pay calculated after notice, and the employer may follow it', () => {
  const reduced = [notice('2027-04-08', 'reduced')];
  const on = (calculatedOn: string) => week('1600', { notices: reduced, calculatedOn: parseDate(calculatedOn) });
  assert.deepEqual(on('2027-04-08'), [5600n, 5600n]);
  assert.deepEqual(on('2027-04-09'), [4800n, 5600n]);
  assert.deepEqual(week('3000', { notices: reduced, employerUsesReducedRate: true }), [9000n, 9000n]);
});

test('the latest notice wins, and nothing deducted means nothing from the employer', () => {
  const notices = [notice('2027-05-01', 'nothing'), notice('2027-04-01', { basisPoints: 800n })];
  assert.deepEqual(week('3000', { notices }), [0n, 0n]);
});

test('the two bases are worked separately', () => {
  assert.deepEqual(week('1500', { employerBase: parseNzd('900') }), [5250n, 3150n]);
});

test('the employer contributes from 16 until 65', () => {
  for (const [bornOn, employer] of [
    ['2011-05-08', 0n],
    ['2011-05-07', 3500n],
    ['1962-05-08', 3500n],
    ['1962-05-07', 0n],
  ] as const) {
    assert.deepEqual(week('1000', { bornOn: parseDate(bornOn) }), [3500n, employer], bornOn);
  }
});

test('a package that includes the contribution is split into pay and contribution', () => {
  assert.deepEqual(week('80000', { contribution: 'inside-the-pay-agreed' }), [270_531n, 270_531n]);
  const saving = week('80000', { contribution: 'inside-the-pay-agreed', notices: [notice('2027-04-01', { basisPoints: 800n })] });
  assert.deepEqual(saving, [618_357n, 270_531n]);
  assert.throws(() => week('900', { contribution: 'inside-the-pay-agreed', employerBase: parseNzd('800') }), {
    code: 'invalid-amount',
  });
});

test('a rate that cannot be chosen, and dates without rules, are not calculated', () => {
  assert.throws(() => week('900', { notices: [notice('2027-04-01', { basisPoints: 300n })] }), { code: 'invalid-rate' });
  assert.throws(() => week('900', { payDate: parseDate('2028-04-01') }), { code: 'no-rules-for-date' });
});

test('the ESCT rate follows the last dollar of the threshold amount', () => {
  const at = (amount: string, pastEmployee = false) =>
    esctRate({ payDate: parseDate('2027-05-07'), thresholdAmount: parseNzd(amount), pastEmployee });
  assert.deepEqual(['18720.99', '18721', '64200', '64201', '93720', '93721', '216000', '216001'].map((amount) => at(amount)), [
    1050n,
    1750n,
    1750n,
    3000n,
    3000n,
    3300n,
    3300n,
    3900n,
  ]);
  assert.equal(at('10000', true), 3300n);
  assert.equal(esctOn(parseNzd('98.80'), 1750n).minor, 1715n);
});

test('negative money is refused', () => {
  const refused = { code: 'invalid-amount' };
  assert.throws(() => week('900', { deductionBase: nzd(-1n) }), refused);
  assert.throws(() => week('900', { employerBase: nzd(-1n) }), refused);
  assert.throws(() => esctOn(nzd(-1n), 1750n), refused);
  assert.throws(() => esctRate({ payDate: parseDate('2027-05-07'), thresholdAmount: nzd(-1n), pastEmployee: false }), refused);
});

test('the ESCT rate is refused for dates without rules', () => {
  const rate = () => esctRate({ payDate: parseDate('2028-04-01'), thresholdAmount: parseNzd('50000'), pastEmployee: false });
  assert.throws(rate, { code: 'no-rules-for-date' });
});

test('the employer follows a reduced rate only for an employee who is on one', () => {
  assert.deepEqual(week('900', { employerUsesReducedRate: true }), [3150n, 3150n]);
});

test('a package follows a reduction and a stop', () => {
  const inside = (deduct: DeductionNotice['deduct']) =>
    week('80000', { contribution: 'inside-the-pay-agreed', notices: [notice('2027-04-01', deduct)], employerUsesReducedRate: true });
  assert.deepEqual(inside('reduced'), [233_009n, 233_009n]);
  assert.deepEqual(inside('nothing'), [0n, 0n]);
});

test('nothing is worked out for the day before the rules start', () => {
  const payDate = parseDate('2026-03-31');
  assert.throws(() => week('900', { payDate }), { code: 'no-rules-for-date' });
  assert.throws(() => esctRate({ payDate, thresholdAmount: parseNzd('900'), pastEmployee: false }), { code: 'no-rules-for-date' });
});

test('nothing is deducted or contributed for someone who is not a member (KiwiSaver Act 2006 ss 60, 101C)', () => {
  assert.deepEqual(week('800', { membership: 'not-a-member' }), [0n, 0n]);
  assert.deepEqual(week('800', { membership: 'not-a-member', contribution: 'inside-the-pay-agreed' }), [0n, 0n]);
});

test('someone to be enrolled pays and is paid for as a member is', () => {
  assert.deepEqual(week('800', { membership: 'to-be-enrolled' }), [2_800n, 2_800n]);
});

test('pay is refused until the membership is said', () => {
  for (const membership of [undefined, '', 'unknown'] as unknown as KiwisaverPayment['membership'][]) {
    assert.throws(() => week('800', { membership }), { code: 'invalid-choice', message: /member, to be enrolled or not a member/ });
  }
});
