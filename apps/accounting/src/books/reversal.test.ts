import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeReversal, reversalKey, type Original } from './reversal.ts';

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
  assert.equal(code(undefined), 'no_posting');
  assert.equal(code({ ...booked, kind: 'reversal' }), 'reversal');
  assert.equal(code({ ...booked, refusedAsReversed: 'ALREADY_REVERSED by theirs' }), 'already_reversed');
  for (const state of ['pending', 'conflicted'] as const) assert.equal(code({ ...booked, state }), 'not_booked');
});
