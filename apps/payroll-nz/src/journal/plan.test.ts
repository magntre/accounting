import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dueRuns, refusedRuns, type Run } from './plan.ts';
import type { Answer, Posting } from './posting.ts';

const posting = (id: string): Posting => ({ id, pay_date: '2027-01-08', currency: 'NZD', lines: [{ role: 'ROLE_WAGES', amount: '1' }] });
const answer = (state: Answer['state']): Answer => ({ state, reason: '' });
const sent = (id: string, state: Answer['state'], replaces?: string): Run => ({
  id,
  approved: true,
  posting: posting(id),
  answer: answer(state),
  ...(replaces && { replaces }),
});
const approved = (id: string, replaces?: string): Run => ({ id, approved: true, ...(replaces && { replaces }) });

test('only an approved run is sent, and a sent one until it is booked or refused', () => {
  assert.deepEqual(dueRuns([{ id: 'a', approved: false }, approved('b')]), [{ run: 'b' }]);
  for (const state of ['SAVED', 'HELD', 'NOT_SAVED'] as const) {
    assert.deepEqual(dueRuns([sent('a', state)]), [{ run: 'a', posting: posting('a') }]);
  }
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), sent('b', 'REFUSED')]), []);
  assert.deepEqual(dueRuns([{ ...sent('a', 'NOT_SAVED'), answer: { state: 'NOT_SAVED', reason: 'BEFORE_OPENING' } }]), []);
});

test('a correction names the nearest earlier posting that still stands', () => {
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), approved('b', 'a')]), [{ run: 'b', replaces: 'a' }]);
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), sent('b', 'REFUSED', 'a'), approved('c', 'b')]), [{ run: 'c', replaces: 'a' }]);
  assert.deepEqual(dueRuns([sent('a', 'REFUSED'), approved('b', 'a')]), [{ run: 'b' }]);
  const reversal: Run = { ...sent('b', 'BOOKED', 'a'), posting: { ...posting('b'), lines: [] } };
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), reversal, approved('c', 'b')]), [{ run: 'c' }]);
  for (const state of ['SAVED', 'HELD'] as const) {
    assert.deepEqual(dueRuns([sent('a', state), approved('b', 'a')]), [
      { run: 'a', posting: posting('a') },
      { run: 'b', replaces: 'a' },
    ]);
  }
  assert.deepEqual(dueRuns([approved('a'), approved('b', 'a')]), [{ run: 'b' }]);
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), { id: 'b', approved: false, replaces: 'a' }, approved('c', 'b')]), [
    { run: 'c', replaces: 'a' },
  ]);
});

test('a correction waits for an earlier posting that has no answer, which goes first', () => {
  const unanswered: Run = { id: 'a', approved: true, posting: posting('a') };
  assert.deepEqual(dueRuns([approved('b', 'a'), unanswered]), [{ run: 'a', posting: posting('a') }]);
});

test('a run that accounting never saved is dropped once a correction of it is approved', () => {
  assert.deepEqual(dueRuns([sent('a', 'NOT_SAVED'), approved('b', 'a')]), [{ run: 'b' }]);
});

test('a refused run is reported until a correction of it is approved', () => {
  assert.deepEqual(refusedRuns([sent('a', 'REFUSED'), sent('b', 'BOOKED')]), [
    { run: 'a', payDate: '2027-01-08', answer: answer('REFUSED') },
  ]);
  assert.deepEqual(refusedRuns([sent('a', 'REFUSED'), approved('b', 'a')]), []);
});
