import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeReversal, judgeReversalByHand, reversalKey, type Original } from './reversal.ts';

const booked: Original = {
  id: 'a',
  key: 'acc:opening/1',
  kind: 'opening',
  date: '2026-04-01',
  state: 'booked',
  lines: 2,
  refusedAsReversed: null,
};

test('only a booked posting that is not itself a reversal is reversed, under its own key with /void', () => {
  assert.equal(reversalKey(booked.key), 'acc:opening/1/void');
  assert.equal(judgeReversal(booked), undefined);
  const code = (original?: Original) => judgeReversal(original)!.refused[0].code;
  assert.equal(code({ ...booked, undone: true, disputed: true }), 'conflicted');
  assert.equal(code(undefined), 'no_posting');
  assert.equal(code({ ...booked, kind: 'reversal' }), 'reversal');
  assert.equal(code({ ...booked, refusedAsReversed: 'ALREADY_REVERSED by theirs' }), 'already_reversed');
  for (const state of ['pending', 'conflicted'] as const) assert.equal(code({ ...booked, state }), 'not_booked');
});

test('a bank posting is not reversed by hand, because its line would stay coded and its documents paid', () => {
  assert.equal(judgeReversalByHand({ kind: 'opening' }), undefined);
  assert.equal(judgeReversalByHand({ kind: 'bank' })?.refused[0].code, 'bank_posting');
  assert.equal(judgeReversalByHand({ kind: 'tax_writeoff' })?.refused[0].code, 'write_off_posting');
  assert.equal(judgeReversalByHand({ kind: 'invoice' })?.refused[0].code, 'sent_posting');
  assert.equal(judgeReversalByHand({ kind: 'payment' })?.refused[0].code, 'sent_posting');
  assert.equal(judgeReversalByHand({ kind: 'pay_run' })?.refused[0].code, 'pay_run_posting');
  assert.equal(judgeReversalByHand({ kind: 'bill' })?.refused[0].code, 'bill_posting');
  assert.equal(judgeReversalByHand({ kind: 'return' })?.refused[0].code, 'return_posting');
  assert.equal(judgeReversalByHand({ kind: 'credit' })?.refused[0].code, 'credit_posting');
});
