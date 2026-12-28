import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WaitingTransfer } from './coding-api.ts';
import { movingText, todoText } from './waiting-transfers-texts.ts';

const savings = { code: '130', name: 'Savings account' };

const waiting = (missing: WaitingTransfer['missing']): WaitingTransfer => ({
  line: 'one',
  date: '2026-10-03',
  amount: { amount: '50000', currency: 'NZD' },
  from: { code: '110', name: 'Everyday account' },
  to: savings,
  other: savings,
  missing,
});

test('money on the way says the day, the amount and both accounts', () => {
  assert.equal(movingText(waiting({ kind: 'not_found' }), 2, 2026), '3 Oct: 500.00 from Everyday account to Savings account');
});

test('each missing side says what to do', () => {
  const todo = (missing: WaitingTransfer['missing']) => todoText(waiting(missing), 2026);
  assert.match(todo({ kind: 'uncoded', line: 'two', date: '2026-10-04' }), /in Savings account on 4 Oct and is not coded yet\. Code it there as a transfer\.$/);
  assert.match(todo({ kind: 'coded', line: 'two', date: '2026-10-04', coded: { code: '6300', name: 'Travel' } }), /on 4 Oct in Savings account is coded to 6300 Travel\. If that was this transfer, code it again as one\.$/);
  assert.match(todo({ kind: 'not_taken_in', upTo: '2026-10-01' }), /^Savings account is taken in up to 1 Oct/);
  assert.match(todo({ kind: 'not_taken_in' }), /^Nothing is taken in for Savings account/);
  assert.match(todo({ kind: 'not_found' }), /^Savings account has no line of this amount/);
});
