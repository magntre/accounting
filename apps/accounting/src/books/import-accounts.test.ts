import assert from 'node:assert/strict';
import test from 'node:test';
import { refused } from '../refusal.ts';
import type { Database } from '../database/database.ts';
import { importAccounts, judgeChart } from './import-accounts.ts';

const judged = (...accounts: [string, string, string?][]) =>
  judgeChart(accounts.map(([code, name, type = 'asset'], index) => ({ row: index + 2, fields: { code, name, type } })))
    .map(({ row, code }) => `${row} ${code}`);

test('codes, names and types have their limits', () => {
  assert.deepEqual(judged(['a'.repeat(20), 'x'.repeat(100)], ['1.2-b', '🙂'.repeat(100), 'expense']), []);
  assert.deepEqual(
    judged(['a'.repeat(21), 'x'], ['', 'x'], ['b', 'x'.repeat(101)], ['c', ''], ['d', 'a\tb'], ['e', 'x', 'Asset']),
    ['2 bad_code', '3 bad_code', '4 bad_name', '5 bad_name', '6 bad_name', '7 bad_type'],
  );
  assert.deepEqual(judged(['1', 'a'], ['1', 'b']), ['3 repeated_code']);
  const twice = judgeChart([2, 3].map((row) => ({ row, fields: { code: '1', name: 'a', type: 'asset' } })));
  assert.equal(twice[0]?.value, '1');
});

test('only the first problems are listed, and the rest counted', () => {
  const problem = { code: 'x', message: 'x' };
  const result = refused(...Array.from({ length: 23 }, () => problem));
  assert.equal(result.refused.length, 20);
  assert.equal(result.more, 3);
});

test('an import that writes takes the tenant lock before it reads, and a look takes none', async () => {
  const asked: string[] = [];
  const query = async (text: string) => (asked.push(text), { rows: /^SELECT 1 FROM books/.test(text) ? [{}] : [] });
  const database = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const file = Buffer.from('code,name,type\n1000,Bank,asset\n');
  const tenant = '00000000-0000-4000-8000-000000000001';
  await importAccounts(database, tenant, file, { by: { user: 'u' }, dryRun: true });
  assert.ok(!asked.some((text) => text.includes('advisory')));
  asked.length = 0;
  await importAccounts(database, tenant, file, { by: { user: 'u' } });
  assert.match(asked[0]!, /pg_advisory_xact_lock/);
});
