import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateOf } from './read.ts';
import type { Standing } from './take.ts';

const posting = (state: 'pending' | 'refused' | 'conflicted', sent = false) => ({ id: 'p', state, date: '2026-07-15', refusal: state === 'refused' ? 'UNKNOWN_ACCOUNT' : null, sent });
const of = (given: Partial<Omit<Standing, 'run'>> & { run?: Partial<Standing['run']> & { reversal?: unknown } }) =>
  stateOf({ target: undefined, superseded: false, waits: false, beforeOpening: false, ...given, run: { lines: 2, posting: null, reversal: null, ...given.run } } as Standing);

test('a run not yet booked says why', () => {
  assert.equal(of({}), 'held_account');
  assert.equal(of({ beforeOpening: true }), 'held_opening');
  assert.equal(of({ run: { posting: posting('pending') } }), 'on_the_way');
  assert.equal(of({ run: { posting: posting('refused') } }), 'refused');
  assert.equal(of({ run: { posting: posting('conflicted') } }), 'conflicted');
  assert.equal(of({ run: { posting: posting('refused') }, waits: true }), 'replaced');
  assert.equal(of({ superseded: true }), 'replaced');
  assert.equal(of({ run: { lines: 0 } }), 'cancels');
});
