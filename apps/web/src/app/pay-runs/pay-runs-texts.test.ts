import assert from 'node:assert/strict';
import { test } from 'node:test';
import { money, shortStates, stateSentence, sharedDates } from './pay-runs-texts.ts';

test('a booked run says its day, and a reversed one both days', () => {
  assert.equal(stateSentence({ state: 'booked', bookedDate: '2026-03-20', reversedDate: null }), 'Booked on 20 Mar 2026.');
  assert.equal(
    stateSentence({ state: 'reversed', bookedDate: '2026-02-20', reversedDate: '2026-03-01' }),
    'Booked on 20 Feb 2026, and reversed on 1 Mar 2026 because another run replaced it.',
  );
});

test('every state has a short word and a sentence', () => {
  for (const state of Object.keys(shortStates) as (keyof typeof shortStates)[]) {
    assert.ok(stateSentence({ state, bookedDate: '2026-03-20', reversedDate: '2026-03-21' }).endsWith('.'), state);
  }
});

test('an amount carries its currency', () => {
  assert.equal(money({ amount: '412000', currency: 'NZD' }, 2), 'NZD 4,120.00');
});

test('only a pay date that two runs share needs the reference beside it', () => {
  const runs = ['2026-02-27', '2026-02-13', '2026-02-27'].map((payDate) => ({ payDate }));
  assert.deepEqual([...sharedDates(runs)], ['2026-02-27']);
});
