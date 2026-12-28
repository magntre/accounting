import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import { setBooksName } from './name.ts';

const who = { by: { operator: 'test' }, now: new Date() };

test('a new name is stored with an event, and the same one changes nothing', async () => {
  for (const [stored, changed] of [[null, true], ['Old', true], ['Example Trading', false]] as const) {
    const written: string[] = [];
    const client = {
      query: async (sql: string) => {
        if (!sql.startsWith('SELECT')) written.push(sql.split(' ', 3).join(' '));
        return { rows: [{ name: stored }] };
      },
    };
    const database = {
      withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client),
    } as unknown as Database;
    assert.deepEqual(await setBooksName(database, 'tenant', 'Example Trading', who), { changed });
    assert.deepEqual(written, changed ? ['UPDATE books SET', 'INSERT INTO events'] : []);
  }
});

test('a name that cannot be one is refused before the database is asked, and books must exist', async () => {
  const never = { withTenant: () => assert.fail('the database is not asked') } as unknown as Database;
  for (const name of ['', ' ', 'a\nb', 'x'.repeat(101)]) {
    const result = await setBooksName(never, 'tenant', name, who);
    assert.equal('refused' in result && result.refused[0].code, 'name');
  }
  const client = { query: async () => ({ rows: [] }) };
  const empty = {
    withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client),
  } as unknown as Database;
  const result = await setBooksName(empty, 'tenant', 'Example Trading', who);
  assert.equal('refused' in result && result.refused[0].code, 'no_books');
});
