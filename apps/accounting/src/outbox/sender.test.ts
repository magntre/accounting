import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import type { LedgerCalls } from '../ledger.ts';
import { sender } from './sender.ts';

test('a send that fails does not fail the request that saved the posting', async () => {
  const logged: string[] = [];
  const database = { withTenant: () => Promise.reject(new Error('lock timeout')) } as unknown as Database;
  await sender(database, {} as LedgerCalls, (line) => logged.push(line))('tenant-a');
  assert.deepEqual(logged, ['tenant=tenant-a nothing more was sent: lock timeout']);
});
