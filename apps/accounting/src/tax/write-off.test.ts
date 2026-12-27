import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { judgeWriteOff, readWriteOff, type Due } from './write-off.ts';

const due: Due = {
  bill: true, account: 'gear', tax: 600n, purchase: true, adjustment: false, state: 'booked', undone: false,
  supplyInfo: 'not_held', claimed: false, written: null, undoing: false,
};

test('only the unclaimed tax of a booked bill payment is written off', () => {
  assert.equal(judgeWriteOff(due), undefined);
  const wrongs: [Partial<Due>, string][] = [
    [{ bill: false }, 'not-built'],
    [{ account: null }, 'not-built'],
    [{ purchase: false }, 'no_tax'],
    [{ adjustment: true }, 'no_tax'],
    [{ tax: 0n }, 'no_tax'],
    [{ tax: -1n }, 'no_tax'],
    [{ undone: true }, 'no_tax'],
    [{ state: 'pending' }, 'not_booked'],
    [{ written: 'first' }, 'written_off'],
    [{ undoing: true }, 'not_booked'],
    [{ claimed: true }, 'claimed'],
    [{ supplyInfo: 'held' }, 'held_already'],
  ];
  for (const [change, code] of wrongs) assert.equal(judgeWriteOff({ ...due, ...change })?.refused[0]!.code, code, code);
  assert.equal(judgeWriteOff({ ...due, written: 'first' })?.refused[0]!.value, 'first');
});

test('a write-off names its id, its due and a reason of one line', () => {
  const given = { id: randomUUID(), due: randomUUID(), reason: 'the supplier is gone' };
  assert.deepEqual(readWriteOff(given), given);
  assert.ok(readWriteOff({ ...given, reason: 'a'.repeat(500) }));
  for (const change of [{ id: 'one' }, { due: 1 }, { reason: '' }, { reason: 'a\nb' }, { reason: 'a'.repeat(501) }]) {
    assert.equal(readWriteOff({ ...given, ...change }), undefined);
  }
  assert.equal(readWriteOff(undefined), undefined);
});
