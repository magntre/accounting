import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd, parseNzd } from '../../run/money.ts';
import { extraPayDeductions, type ExtraPay } from './extra-pay.ts';
import { deductionsFor } from './paye.ts';
import { parseTaxCode, tailoredTaxCode } from './tax-code.ts';

const paidOn = (date: string, gross: string) => ({ paidOn: parseDate(date), gross: parseNzd(gross) });

type Wanted = Partial<ExtraPay> & { code?: string; amount: string; before: readonly string[] };

function extra({ code = 'M', amount, before, ...changes }: Wanted) {
  const dates = ['2027-06-04', '2027-05-28', '2027-05-21', '2027-05-14'];
  const found = extraPayDeductions({
    payDate: parseDate('2027-06-04'),
    frequency: 'weekly',
    taxCode: parseTaxCode(code),
    extra: parseNzd(amount),
    endsEmployment: false,
    payments: before.map((gross, index) => paidOn(dates[index]!, gross)),
    periodPay: parseNzd(before[0] ?? '0'),
    ...changes,
  });
  return [found.paye.minor, found.rateBasisPoints];
}

const fourWeeks = (gross: string) => [gross, gross, gross, gross];

test('SPEC 1 April 2027 draft, 4.11 examples, page 55', () => {
  assert.deepEqual(extra({ code: 'SH', amount: '1000', before: fourWeeks('125') }), [31830n, 3000n]);
  const fortnightly = [paidOn('2027-06-04', '2300'), paidOn('2027-05-21', '2395')];
  const second = extra({ code: 'ST', amount: '40000', before: [], frequency: 'fortnightly', payments: fortnightly });
  assert.deepEqual(second, [1_358_627n, 3300n]);
});

test('SPEC 4.11 bonus of 30,000.56 on 10,000 in 4 weeks', () => {
  assert.deepEqual(extra({ amount: '30000.56', before: fourWeeks('2500') }), [1_044_919n, 3300n]);
});

test('IR335 September 2026, page 40: a bonus and a payment when employment ends', () => {
  const payDate = parseDate('2026-09-18');
  const bonus = extra({ payDate, amount: '1000', before: [], payments: [paidOn('2026-09-18', '3075'), paidOn('2026-09-04', '3075')] });
  assert.deepEqual(bonus, [34750n, 3300n]);
  const leaving = [paidOn('2026-09-11', '1000'), paidOn('2026-09-04', '1000'), paidOn('2026-08-28', '9000')];
  const ending = extra({ payDate, amount: '400', before: [], payments: leaving, endsEmployment: true });
  assert.deepEqual(ending, [7700n, 1750n]);
});

test('past the levy maximum, 2026-27 takes no levy and 2027-28 levies the part below it', () => {
  const payments = [paidOn('2026-09-18', '10000'), paidOn('2026-09-11', '1900')];
  const before = extra({ payDate: parseDate('2026-09-18'), amount: '2000', before: [], payments });
  assert.deepEqual(before, [66_000n, 3300n]);
  assert.deepEqual(extra({ amount: '10000', before: fourWeeks('3000') }), [337_766n, 3300n]);
  assert.deepEqual(extra({ amount: '30000', before: fourWeeks('3000') }), [1_177_766n, 3900n]);
});

test('one pay so far is annualised by its frequency, and older pays are left out', () => {
  assert.deepEqual(extra({ amount: '100', before: ['1501'] })[1], 3300n);
  const payments = [paidOn('2027-06-04', '500'), paidOn('2027-05-07', '9000')];
  assert.deepEqual(extra({ amount: '100', before: [], payments })[1], 1050n);
});

test('a student loan on an extra pay is the difference it makes to the period', () => {
  const found = (code: string, periodPay: string) =>
    extraPayDeductions({
      payDate: parseDate('2027-06-04'),
      frequency: 'weekly',
      taxCode: parseTaxCode(code),
      extra: parseNzd('100'),
      endsEmployment: false,
      payments: [],
      periodPay: parseNzd(periodPay),
    }).studentLoan.minor;
  assert.equal(found('M SL', '1000'), 1200n);
  assert.equal(found('M SL', '400'), 432n);
  assert.equal(found('S SL', '0'), 1200n);
});

test('a tailored code takes the certificate rate for the dates it covers', () => {
  const taxCode = tailoredTaxCode({
    from: parseDate('2027-04-01'),
    to: parseDate('2028-03-31'),
    rateBasisPoints: 2000n,
    studentLoan: { rateBasisPoints: 800n, aboveThreshold: true },
  });
  const gross = parseNzd('964');
  const period = { payDate: parseDate('2027-06-04'), frequency: 'weekly' as const, taxCode, gross };
  const { paye, studentLoan } = deductionsFor(period);
  assert.deepEqual([paye.minor, studentLoan.minor], [19_280n, 4000n]);
  assert.deepEqual(extra({ amount: '1000', before: ['964'], taxCode }), [20_000n, 2000n]);
  assert.throws(() => deductionsFor({ ...period, payDate: parseDate('2028-04-01') }), { code: 'no-rules-for-date' });
  assert.throws(() => deductionsFor({ ...period, payDate: parseDate('2027-03-31') }), { code: 'invalid-tax-code' });
  assert.throws(() => tailoredTaxCode({ ...taxCode, rateBasisPoints: 10_001n }), { code: 'invalid-tax-code' });
});

test('RD 17(3): a secondary code adds its threshold to the earlier pays, not its flat rate', () => {
  assert.deepEqual(extra({ code: 'S', amount: '2000', before: fourWeeks('1000') }), [63_660n, 3000n]);
});

test('the levy stops exactly at the maximum, and takes nothing above it', () => {
  assert.deepEqual(extra({ amount: '4244', before: fourWeeks('3000') }), [147_818n, 3300n]);
  assert.deepEqual(extra({ amount: '1000', before: fourWeeks('3200') }), [33_000n, 3300n]);
});

test('a monthly pay is annualised by 12, and one older than 4 weeks is outside the period', () => {
  const monthly = (date: string) =>
    extra({ frequency: 'monthly', amount: '100', before: [], payments: [paidOn(date, '5000'), paidOn('2027-04-04', '5000')] })[1];
  assert.deepEqual([monthly('2027-05-10'), monthly('2027-05-04')], [3000n, 1050n]);
});

test('a certificate covers its first and last day, and a wrong one is refused however it is built', () => {
  const certificate = tailoredTaxCode({
    from: parseDate('2027-05-01'),
    to: parseDate('2027-06-30'),
    rateBasisPoints: 2000n,
    studentLoan: { rateBasisPoints: 800n, aboveThreshold: false },
  });
  const on = (payDate: string, taxCode = certificate) =>
    deductionsFor({ payDate: parseDate(payDate), frequency: 'weekly', taxCode, gross: parseNzd('964') });
  assert.equal(on('2027-05-01').studentLoan.minor, 7712n);
  assert.equal(on('2027-06-30').paye.minor, 19_280n);
  assert.equal(on('2027-05-01', { ...certificate, studentLoan: null }).studentLoan.minor, 0n);
  for (const day of ['2027-04-30', '2027-07-01']) assert.throws(() => on(day), { code: 'invalid-tax-code' });
  for (const wrong of [
    { rateBasisPoints: -1n },
    { studentLoan: { rateBasisPoints: 1201n, aboveThreshold: true } },
    { from: parseDate('2027-07-01') },
  ]) {
    assert.throws(() => on('2027-05-01', { ...certificate, ...wrong }), { code: 'invalid-tax-code' });
  }
});

test('negative money is refused', () => {
  for (const wrong of [{ extra: nzd(-1n) }, { periodPay: nzd(-1n) }, { payments: [{ paidOn: parseDate('2027-06-04'), gross: nzd(-1n) }] }]) {
    assert.throws(() => extra({ amount: '100', before: [], ...wrong }), { code: 'invalid-amount' });
  }
});

test('an extra pay outside the certificate dates is refused, and an ending with one pay or none still has a rate', () => {
  const taxCode = tailoredTaxCode({ from: parseDate('2027-07-01'), to: parseDate('2027-09-30'), rateBasisPoints: 2000n, studentLoan: null });
  assert.throws(() => extra({ amount: '100', before: [], taxCode }), { code: 'invalid-tax-code' });
  const leaving = (payments: ExtraPay['payments']) => extra({ amount: '100', before: [], endsEmployment: true, payments })[1];
  assert.deepEqual([leaving([paidOn('2027-05-28', '1501')]), leaving([])], [3300n, 1050n]);
});

test('the 4 weeks include the 27th day before, and an ending leaves out a pay made on the last day', () => {
  assert.equal(extra({ amount: '100', before: [], payments: [paidOn('2027-05-08', '4200'), paidOn('2027-06-04', '100')] })[1], 3000n);
  const last = [paidOn('2027-05-21', '1000'), paidOn('2027-05-28', '1000'), paidOn('2027-06-04', '9000')];
  assert.equal(extra({ amount: '100', before: [], endsEmployment: true, payments: last })[1], 1750n);
});

test('an extra pay on ND or a certificate takes its own rates', () => {
  const nd = parseTaxCode('ND');
  assert.deepEqual(extra({ amount: '1000', before: [], taxCode: nd }), [46_830n, 4500n]);
  const taxCode = tailoredTaxCode({
    from: parseDate('2027-04-01'),
    to: parseDate('2028-03-31'),
    rateBasisPoints: 2000n,
    studentLoan: { rateBasisPoints: 800n, aboveThreshold: true },
  });
  const { studentLoan } = extraPayDeductions({
    payDate: parseDate('2027-06-04'),
    frequency: 'weekly',
    taxCode,
    extra: parseNzd('1000'),
    endsEmployment: false,
    payments: [],
    periodPay: parseNzd('964'),
  });
  assert.equal(studentLoan.minor, 8000n);
});

test('RD 17(4): each secondary code adds its own threshold', () => {
  const rateJustUnder = (code: string, amount: string) => extra({ code, amount, before: [] })[1];
  assert.deepEqual([rateJustUnder('SB', '15600'), rateJustUnder('SB', '15601')], [1050n, 1750n]);
  assert.deepEqual([rateJustUnder('S', '37899'), rateJustUnder('S', '37900')], [1750n, 3000n]);
  assert.deepEqual([rateJustUnder('SH', '24599'), rateJustUnder('SH', '24600')], [3000n, 3300n]);
  assert.deepEqual([rateJustUnder('ST', '101899'), rateJustUnder('ST', '101900')], [3300n, 3900n]);
  assert.equal(rateJustUnder('SA', '1'), 3900n);
});

test('a result says whether its rules are draft or final', () => {
  const status = (payDate: string) =>
    extraPayDeductions({
      payDate: parseDate(payDate),
      frequency: 'weekly',
      taxCode: parseTaxCode('M'),
      extra: parseNzd('100'),
      endsEmployment: false,
      payments: [],
      periodPay: parseNzd('0'),
    }).rules.status;
  assert.deepEqual([status('2027-03-31'), status('2027-04-01')], ['final', 'draft']);
});

test('each pay frequency annualises by its own factor', () => {
  const rate = (frequency: ExtraPay['frequency'], amount: string, payments: ExtraPay['payments'], endsEmployment = false) =>
    extra({ frequency, amount, before: [], payments, endsEmployment })[1];
  const monthly = [paidOn('2027-06-04', '6000'), paidOn('2027-05-04', '6000')];
  const fortnightly = [paidOn('2027-05-28', '2100'), paidOn('2027-05-14', '2100')];
  assert.equal(rate('monthly', '200', monthly), 3000n);
  assert.equal(rate('fortnightly', '100', fortnightly.slice(0, 1)), 3000n);
  assert.equal(rate('fortnightly', '100', fortnightly, true), 3000n);
});

test('a pay dated after the extra pay is left out', () => {
  const payments = [paidOn('2027-06-04', '100'), paidOn('2027-06-11', '9000')];
  assert.equal(extra({ amount: '100', before: [], payments })[1], 1050n);
});

test('one four-weekly pay is annualised by 13', () => {
  const payments = [paidOn('2027-06-04', '4200')];
  assert.equal(extra({ frequency: 'four-weekly', amount: '100', before: [], payments })[1], 3000n);
});

test('a single earlier pay is annualised however old it is', () => {
  assert.equal(extra({ amount: '100', before: [], payments: [paidOn('2027-03-05', '1501')] })[1], 3300n);
});

test('the student loan on an extra pay counts what the period pay leaves of the threshold', () => {
  const { studentLoan } = extraPayDeductions({
    payDate: parseDate('2027-06-04'),
    frequency: 'weekly',
    taxCode: parseTaxCode('M SL'),
    extra: parseNzd('1000'),
    endsEmployment: false,
    payments: [],
    periodPay: parseNzd('100'),
  });
  assert.equal(studentLoan.minor, 7632n);
});

test('an extra pay before the first rules is refused', () => {
  assert.throws(() => extra({ payDate: parseDate('2026-03-31'), amount: '100', before: [] }), { code: 'no-rules-for-date' });
});

test('SPEC 4.11 step 3.1: two monthly pays inside the 4 weeks are multiplied by 13', () => {
  const payments = [paidOn('2027-06-04', '7000'), paidOn('2027-05-10', '7000')];
  assert.equal(extra({ frequency: 'monthly', amount: '100', before: [], payments })[1], 3900n);
});
