import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import { earliest } from '../dates.ts';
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
    [randomUUID(), { balanceMonth: '13' }, ['balance_month']],
    [randomUUID(), { balanceMonth: '03' }, ['balance_month']],
    [randomUUID(), { name: '  ' }, ['name']],
    [randomUUID(), { name: 'x'.repeat(101) }, ['name']],
  ] as const) {
    const result = await setupBooks(services, tenant, { ...good, ...change });
    assert.ok('refused' in result);
    assert.deepEqual(result.refused.map(({ code }) => code), codes);
  }
});

test('books that exist are not asked of the ledger again', async () => {
  const database = { withTenant: async () => ({ ...good, balanceMonth: 3 }) } as unknown as Database;
  const services = { database, createLedger: never };
  const kept = { created: false, balanceMonth: 3 };
  assert.deepEqual(await setupBooks(services, randomUUID(), good), kept);
  assert.deepEqual(await setupBooks(services, randomUUID(), { ...good, balanceMonth: '3' }), kept);
  assert.ok('refused' in (await setupBooks(services, randomUUID(), { ...good, balanceMonth: '6' })));
  const lowered = { ...good, timeZone: 'pacific/auckland' };
  assert.deepEqual(await setupBooks(services, randomUUID(), lowered), kept);
  const other = await setupBooks(services, randomUUID(), { ...good, timeZone: 'Pacific/Chatham' });
  assert.ok('refused' in other);
  assert.match(other.refused[0].message, /NZ, NZD, Pacific\/Auckland/);
  const named = { withTenant: async () => ({ ...good, balanceMonth: 3, name: 'Example Trading' }) } as unknown as Database;
  const same = { database: named, createLedger: never };
  assert.deepEqual(await setupBooks(same, randomUUID(), good), kept);
  assert.deepEqual(await setupBooks(same, randomUUID(), { ...good, name: 'Example Trading' }), kept);
  const renamed = await setupBooks(same, randomUUID(), { ...good, name: 'Another' });
  assert.match('refused' in renamed ? renamed.refused[0].message : '', /books name changes/);
  const undated = { withTenant: async () => ({ ...good, balanceMonth: null }) } as unknown as Database;
  const bare = { database: undated, createLedger: never };
  assert.deepEqual(await setupBooks(bare, randomUUID(), good), { created: false, balanceMonth: null });
  const asked = await setupBooks(bare, randomUUID(), { ...good, balanceMonth: '3' });
  assert.match('refused' in asked ? asked.refused[0].message : '', /no balance date/);
});

test('a ledger that cannot be created leaves no books', async () => {
  let transactions = 0;
  const database = { withTenant: async () => void (transactions += 1) } as unknown as Database;
  const createLedger = () => Promise.reject(new Error('denied'));
  await assert.rejects(setupBooks({ database, createLedger }, randomUUID(), good), /denied/);
  assert.equal(transactions, 1);
});

test('new books get the given month or the usual one of the country, from the start', async () => {
  for (const [balanceMonth, month, name] of [[undefined, 3, undefined], ['6', 6, 'x'.repeat(100)]] as const) {
    const written: unknown[][] = [];
    const named: unknown[] = [];
    const client = {
      query: async (sql: string, values: unknown[]) => {
        if (sql.includes('INSERT INTO balance_dates')) written.push(values);
        if (sql.includes('INSERT INTO books')) named.push(values.at(-1));
        if (sql.includes('INSERT INTO events')) named.push('event');
        return { rows: [], rowCount: 1 };
      },
    };
    const database = {
      withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client),
    } as unknown as Database;
    const tenant = randomUUID();
    const result = await setupBooks({ database, createLedger: async () => randomUUID() }, tenant, { ...good, balanceMonth, name });
    assert.deepEqual(result, { created: true, balanceMonth: month });
    assert.deepEqual(written, [[tenant, earliest, month]]);
    assert.deepEqual(named, name ? [name, 'event'] : [null]);
  }
});
