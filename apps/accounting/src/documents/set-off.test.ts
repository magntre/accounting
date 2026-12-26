import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpenDocument } from '../bank/allocation.ts';
import { judgeSetOff, readSetOff } from './set-off.ts';

const owing = (gross: bigint, paid: bigint): OpenDocument => ({
  id: 'bill',
  kind: 'bill',
  number: '1',
  currency: 'NZD',
  paid,
  lines: [{ taxRow: 'row', gross, tax: 0n, dueGross: 0n, dueTax: 0n, supplyInfo: null }],
});

test('a set-off is at most what the supplier owes and what is owing on the bill', () => {
  const code = (amount: bigint, bill: OpenDocument, from: OpenDocument) => judgeSetOff(amount, bill, from)?.refused[0]!.code;
  const credited = owing(92000n, 115000n);
  assert.equal(code(23000n, owing(57500n, 0n), credited), undefined);
  assert.equal(code(23001n, owing(57500n, 0n), credited), 'outstanding');
  assert.equal(code(11501n, owing(11500n, 0n), credited), 'outstanding');
  assert.equal(code(11500n, owing(11500n, 0n), credited), undefined);
  assert.equal(code(1n, owing(57500n, 57500n), credited), 'paid_already');
  assert.equal(code(1n, owing(57500n, 0n), owing(57500n, 57500n)), 'not_owed');
});

test('a set-off names a new id, a day, the credited bill and whole minor units', () => {
  const id = '3f7a2b90-6d1e-4a55-b3c8-1d9e4f6a7b33';
  const asked = { id, date: '2027-04-02', from: id, amount: '1' };
  assert.deepEqual(readSetOff(asked), asked);
  assert.equal(readSetOff({ ...asked, from: id.toUpperCase() }), undefined);
  for (const amount of ['0', '01', '2.30', '-1', '1234567890123456', 1]) {
    assert.equal(readSetOff({ ...asked, amount }), undefined);
  }
  assert.equal(readSetOff({ ...asked, from: 'bill' }), undefined);
  assert.equal(readSetOff({ ...asked, date: '2027-02-30' }), undefined);
  assert.equal(readSetOff(null), undefined);
});
