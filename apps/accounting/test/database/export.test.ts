import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { everything, exportedTables, leftOutTables, noteExport } from '../../src/reports/everything.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];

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
  for (const tenant of [mine, theirs])
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
      await client.query(
        `INSERT INTO accounts (tenant_id, id, code, name, type)
         SELECT $1, gen_random_uuid(), n::text, $2 || n, 'asset' FROM generate_series(1, $3) AS n`,
        [tenant, tenant === mine ? 'Mine ' : 'Theirs ', tenant === mine ? 450 : 3],
      );
    });
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`), 'postgres');
});

function entries(bytes: Buffer): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  for (let from = 0; bytes.readUInt32LE(from) === 0x04034b50; ) {
    const [packed, length] = [bytes.readUInt32LE(from + 18), bytes.readUInt16LE(from + 26)];
    const data = from + 30 + length;
    found.set(bytes.toString('utf8', from + 30, data), inflateRawSync(bytes.subarray(data, data + packed)));
    from = data + packed;
  }
  return found;
}

test('every table of a tenant is exported or left out by name', async () => {
  await connected('postgres', async (client) => {
    const { rows } = await client.query(
      "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id'",
    );
    assert.deepEqual(rows.map(({ name }) => name).sort(), [...exportedTables, ...leftOutTables].sort());
  });
});

test('an export holds every row of its own tenant, page by page, under the hashes of its manifest', async () => {
  const user = randomUUID();
  await server.withTenant(mine, (client) => client.query("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Sam')", [mine, user]));
  await noteExport(server, mine, user, new Date());
  const parts: Buffer[] = [];
  for await (const part of everything(server, mine, new Date('2027-04-01T00:00:00Z'))) parts.push(part);
  const found = entries(Buffer.concat(parts));
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  assert.deepEqual([manifest.format, manifest.began], [1, '2027-04-01T00:00:00.000Z']);
  const listed = manifest.tables.flatMap(({ files }: { files: { name: string; sha256: string }[] }) => files);
  for (const file of listed)
    assert.equal(createHash('sha256').update(found.get(file.name)!).digest('hex'), file.sha256);
  const table = (wanted: string) => manifest.tables.find((one: { table: string }) => one.table === wanted);
  assert.deepEqual([table('accounts').rows, table('accounts').files.length, table('events').rows], [450, 3, 1]);
  const lines = table('accounts').files.flatMap((file: { name: string }) =>
    found.get(file.name)!.toString().trimEnd().split('\r\n').slice(1),
  );
  assert.equal(new Set(lines).size, 450);
  assert.ok(![...found.values()].some((data) => data.includes('Theirs')));
});
