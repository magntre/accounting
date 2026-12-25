import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import { setupBooks, type BooksInput } from './setup.ts';

const good: BooksInput = { country: 'NZ', currency: 'NZD', timeZone: 'Pacific/Auckland' };
const never = () => assert.fail('neither the database nor the ledger is asked');

test('values that cannot be set up are refused before anything is asked', async () => {
  const services = { database: { withTenant: never } as unknown as Database, createLedger: never };
  for (const [tenant, change, codes] of [
    ['tenant-a', {}, ['tenant']],
    [randomUUID(), { country: 'AU' }, ['country']],
    [randomUUID(), { currency: 'AUD' }, ['currency']],
    [randomUUID(), { timeZone: 'Mars/Olympus' }, ['time_zone']],
    [randomUUID(), { timeZone: '+12:00' }, ['time_zone']],
  ] as const) {
    const result = await setupBooks(services, tenant, { ...good, ...change });
    assert.ok('refused' in result);
    assert.deepEqual(result.refused.map(({ code }) => code), codes);
  }
});

test('books that exist are not asked of the ledger again', async () => {
  const database = { withTenant: async () => good } as unknown as Database;
  const services = { database, createLedger: never };
  assert.deepEqual(await setupBooks(services, randomUUID(), good), { created: false });
  const lowered = { ...good, timeZone: 'pacific/auckland' };
  assert.deepEqual(await setupBooks(services, randomUUID(), lowered), { created: false });
  const other = await setupBooks(services, randomUUID(), { ...good, timeZone: 'Pacific/Chatham' });
  assert.ok('refused' in other);
  assert.match(other.refused[0].message, /NZ, NZD, Pacific\/Auckland/);
});

test('a ledger that cannot be created leaves no books', async () => {
  let transactions = 0;
  const database = { withTenant: async () => void (transactions += 1) } as unknown as Database;
  const createLedger = () => Promise.reject(new Error('denied'));
  await assert.rejects(setupBooks({ database, createLedger }, randomUUID(), good), /denied/);
  assert.equal(transactions, 1);
});
