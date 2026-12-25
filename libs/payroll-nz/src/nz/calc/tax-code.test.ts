import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate, type CalendarDate } from '../../run/dates.ts';
import { parseTaxCode, tailoredTaxCode } from './tax-code.ts';

test('codes that are not built are refused by name', () => {
  for (const [code, refusal] of [
    ['CAE', 'tax-code-cae-edw-nsw'],
    ['EDW', 'tax-code-cae-edw-nsw'],
    ['NSW', 'tax-code-cae-edw-nsw'],
    ['WT', 'schedular-payment'],
    ['NRCT', 'schedular-payment'],
  ] as const) {
    assert.throws(() => parseTaxCode(code), { code: refusal }, code);
  }
});

test('anything else that is not an IR330 code is invalid', () => {
  for (const text of ['', 'm', 'M  SL', 'M SL SL', 'ND SL', 'SL', 'constructor']) {
    assert.throws(() => parseTaxCode(text), { code: 'invalid-tax-code' }, text);
  }
});

test('STC asks for its certificate', () => {
  assert.throws(() => parseTaxCode('STC'), { code: 'invalid-tax-code', message: /certificate/ });
});

test('a certificate takes rates from nothing up to their limits, and real dates', () => {
  const certificate = (rate: bigint, loanRate: bigint, from = '2027-04-01') => () =>
    tailoredTaxCode({
      from: from as CalendarDate,
      to: parseDate('2028-03-31'),
      rateBasisPoints: rate,
      studentLoan: { rateBasisPoints: loanRate, aboveThreshold: true },
    });
  assert.doesNotThrow(certificate(0n, 0n));
  assert.doesNotThrow(certificate(10_000n, 1200n));
  for (const wrong of [certificate(10_001n, 0n), certificate(0n, -1n), certificate(0n, 1201n)]) {
    assert.throws(wrong, { code: 'invalid-tax-code' });
  }
  assert.throws(certificate(0n, 0n, '0'), { code: 'invalid-date' });
});
