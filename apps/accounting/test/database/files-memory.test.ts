import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addFile, fileParts, maxFileBytes } from '../../src/files/store.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenants = [randomUUID(), randomUUID()];
const context = { by: { operator: 'Olive' }, now: new Date('2027-04-02T00:00:00Z') };

let server: Database;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', async (client) => migrate(client, await loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of tenants)
    await server.withTenant(tenant, (client) => client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('the most uploads allowed at once, at the largest size, stay far inside the memory of the server', async () => {
  const stored = await Promise.all(
    [0, 1, 2, 3].map(async (number) => {
      const content = Buffer.alloc(maxFileBytes - number, number);
      content.write('%PDF-');
      const tenant = tenants[number % 2]!;
      const added = await addFile(server, tenant, { name: 'large.pdf', content }, 3 * maxFileBytes, context);
      assert.ok('id' in added);
      return { tenant, id: added.id, content };
    }),
  );
  for (const { tenant, id, content } of stored) {
    const parts: Buffer[] = [];
    for await (const part of fileParts(server, tenant, id, content.length)) parts.push(part);
    assert.ok(Buffer.concat(parts).equals(content));
  }
  const peak = process.resourceUsage().maxRSS / 1024;
  assert.ok(peak < 600, `peak of ${Math.round(peak)} MiB`);
});
