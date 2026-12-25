import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlyFor } from './submit-opening.ts';

test('only the served business is sent to the ledger, and any when none is named', async () => {
  const sent: string[] = [];
  const send = async (tenant: string) => sent.push(tenant);
  for (const [served, tenant] of [['a', 'a'], ['a', 'b'], [null, 'c']] as const) await onlyFor(served, send)(tenant);
  assert.deepEqual(sent, ['a', 'c']);
});
