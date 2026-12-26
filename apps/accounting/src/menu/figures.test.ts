import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import { dated, menuFigures } from './figures.ts';
import { explain } from './refused.ts';

test('a figure nobody may open is left out, not zero, and nothing is read for it', async () => {
  const untouched = { withTenant: () => Promise.reject(new Error('must not read')) } as unknown as Database;
  assert.deepEqual(await menuFigures(untouched, 'tenant', () => false, new Date()), {});
  const counting = { withTenant: async () => 3 } as unknown as Database;
  const may = (permission: string) => permission === 'invoices.held.read';
  assert.deepEqual(await menuFigures(counting, 'tenant', may, new Date()), { heldInvoices: 3 });
});

test('days to a return count from today, below zero once it is late', () => {
  const period = { start: '2026-09-01', end: '2026-10-31', due: '2026-11-30' };
  assert.equal(dated(period, '2026-11-27').days, 3);
  assert.equal(dated(period, '2026-11-30').days, 0);
  assert.equal(dated(period, '2026-12-26').days, -26);
});

test('a refused or conflicting booking says why and what can be done', () => {
  const said = (kind: string, state: 'refused' | 'conflicted', refusal: string | null) => Object.values(explain({ kind, state, refusal }));
  assert.deepEqual(said('journal', 'refused', 'PERIOD_LOCKED through 2026-03-31'), [
    'The period is locked through 2026-03-31.',
    'Enter the journal again.',
  ]);
  assert.deepEqual(said('reversal', 'refused', 'ALREADY_REVERSED by x'), [
    'The entry was already reversed in the ledger.',
    'Ask your operator: nothing is booked for it.',
  ]);
  assert.deepEqual(said('invoice', 'refused', null), [
    'The ledger refused it (no reason given).',
    'Ask your operator: nothing is booked for it.',
  ]);
  assert.match(said('bank', 'conflicted', null).join(' '), /different entry[^]*compare the books/);
});
