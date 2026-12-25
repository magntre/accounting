import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { trialBalance } from './reports.ts';
import type { Reads } from './trial-balance.ts';

test('the count of unbooked postings is of all of them, not only of those listed', async () => {
  const waiting = { key: 'a', date: '2026-03-31', state: 'pending', refusal: null, count: 101 };
  const client = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
      return { rows: text.startsWith('SELECT external_id') ? [waiting] : [] };
    },
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) };
  const ledger = { getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }) };
  const found = await trialBalance(database as unknown as Database, ledger as unknown as Reads, 't', '2026-03-31');
  assert.ok('unsettled' in found);
  assert.deepEqual([found.unsettled.count, found.unsettled.postings.length], [101, 1]);
});
