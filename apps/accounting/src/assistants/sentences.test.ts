import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { refusalSentence } from './sentences.ts';

const sources = ['../bank/parts.ts', '../bank/coding.ts', '../bank/transfers.ts', '../bank/allocation.ts', '../bank/annotation.ts', '../bank/conversion.ts', '../bank/conversion-screen.ts', '../bank/money-held.ts', './proposals.ts'];
const taxRaised = /\bno\('([a-zA-Z_-]+)'/g;
const raised = /(?:code: |bad\([^,()]+, |problem\((?:'[^']*', )?)'([a-zA-Z_-]+)'/g;

test('every code that preparing a coding can refuse with has a sentence', () => {
  const found = (source: string, pattern: RegExp) => [...readFileSync(new URL(source, import.meta.url), 'utf8').matchAll(pattern)].map((each) => each[1]!);
  const codes = [...sources.flatMap((source) => found(source, raised)), ...found('../countries/nz/tax.ts', taxRaised)];

  assert.ok(codes.includes('unknown-tax-code'));
  assert.ok(codes.length > 20);
  for (const tool of ['prepare_coding', 'prepare_conversion'] as const) assert.deepEqual(codes.filter((code) => !refusalSentence(tool, code)), [], tool);
});

test('a refusal says what the person sees and what has to be done', () => {
  assert.equal(refusalSentence('prepare_coding', 'held'), 'This line is held as a possible duplicate. A person says on the Bank page whether it is a duplicate, before it can be coded.');
  assert.match(refusalSentence('prepare_coding', 'other_currency')!, /Record this as a conversion instead\. Use prepare_conversion/);
  assert.match(refusalSentence('prepare_coding', 'no_rate', 'USD')!, /USD exchange rate/);
  assert.equal(refusalSentence('trial_balance', 'too_large'), 'Too many documents are open to list at this day. Choose an earlier date.');
  assert.equal(refusalSentence('prepare_coding', 'too_large'), 'This amount is too large to work out in NZ dollars.');
  assert.equal(refusalSentence('prepare_coding', 'toString'), undefined);
  assert.equal(refusalSentence('prepare_coding', 'bad_amount', undefined, 'fee'), 'The fee is a decimal amount without a sign, zero or more, less than what was taken and not too large to book.');
  assert.match(refusalSentence('prepare_coding', 'bad_amount', undefined, 'amount')!, /^Enter an amount/);
  assert.match(refusalSentence('prepare_coding', 'twice', undefined, 'account')!, /each currency/);
  assert.match(refusalSentence('prepare_coding', 'twice', undefined, 'document')!, /invoice or bill/);
  assert.match(refusalSentence('prepare_coding', 'unknown_account', undefined, 'feeAccount')!, /needs feeAccount/);
});
