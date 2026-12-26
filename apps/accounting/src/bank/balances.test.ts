import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { bankBalances } from './balances.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const books = { ledgerId: 'l', timeZone: 'Pacific/Auckland' };
const account = { ...books, currency: 'NZD', balance: null, at: null, pulledAt: null };
const holding = (rows: object[]) =>
  ({ withTenant: async (_tenant: string, work: (client: object) => unknown) => work({ query: async () => ({ rows }) }) }) as unknown as Database;
const asked: unknown[][] = [];
const row = (account_id: string, external_id: string, currency: string, debits: string, credits: string) =>
  ({ account_id, external_id, currency, debits, credits });
const ledger = asTheLedger({
  getTrialBalance: async (...given: unknown[]) => {
    asked.push(given);
    const rows = [row('c', '', 'NZD', '100', '350'), row('c', '', 'USD', '7', '0'), row('n', 'acc:acct/new', 'NZD', '5', '0')];
    return { rows, final: false, locked_through: '' };
  },
}) as unknown as Reads;
const now = new Date('2026-04-01T12:30:00Z');

test('a balance is debits less credits in the account’s own currency today, and nothing posted is zero', async () => {
  const database = holding([
    { ...account, id: 'card', account: 'a', ledgerAccount: 'c', balance: '-500', at: new Date('2026-04-01T00:00:00Z') },
    { ...account, id: 'unnamed', account: 'new', ledgerAccount: null },
    { ...account, id: 'unused', account: 'b', ledgerAccount: 'e' },
  ]);
  const found = await bankBalances(database, ledger, 'tenant', now);
  assert.equal(found.date, '2026-04-02');
  assert.deepEqual(asked, [['tenant', 'l', '2026-04-02']]);
  assert.deepEqual(found.balances[0], {
    id: 'card',
    books: { amount: '-250', currency: 'NZD' },
    bank: { amount: { amount: '-500', currency: 'NZD' }, at: '2026-04-01T00:00:00.000Z' },
    pulledAt: null,
  });
  assert.deepEqual(found.balances.map(({ books }) => books?.amount), ['-250', '5', '0']);
  const blind = await bankBalances(database, null, 'tenant', now);
  assert.deepEqual(blind.balances.map(({ books }) => books), [null, null, null]);
});

test('books with no bank account are dated in their own time zone, without asking the ledger', async () => {
  const before = asked.length;
  const none = await bankBalances(holding([{ ...books, id: null }]), ledger, 'tenant', now);
  assert.deepEqual([none, asked.length], [{ date: '2026-04-02', balances: [] }, before]);
});
