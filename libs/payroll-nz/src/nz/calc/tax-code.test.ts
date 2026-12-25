import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTaxCode } from './tax-code.ts';

test('codes that are not built are refused by name', () => {
  for (const [code, refusal] of [
    ['CAE', 'tax-code-cae-edw-nsw'],
    ['EDW', 'tax-code-cae-edw-nsw'],
    ['NSW', 'tax-code-cae-edw-nsw'],
    ['WT', 'schedular-payment'],
    ['NRCT', 'schedular-payment'],
    ['STC', 'tailored-tax-code'],
  ] as const) {
    assert.throws(() => parseTaxCode(code), { code: refusal }, code);
  }
});

test('anything else that is not an IR330 code is invalid', () => {
  for (const text of ['', 'm', 'M  SL', 'M SL SL', 'ND SL', 'SL', 'constructor']) {
    assert.throws(() => parseTaxCode(text), { code: 'invalid-tax-code' }, text);
  }
});
