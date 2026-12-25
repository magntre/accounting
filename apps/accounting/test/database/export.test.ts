import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { run, type Host } from '../../src/commands.ts';
import { exportedTables, leftOutTables, snapshot } from '../../src/reports/everything.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, moving] = [randomUUID(), randomUUID(), randomUUID()];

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
  for (const [tenant, owner, count] of [[mine, 'Mine ', 450], [theirs, 'Theirs ', 3], [moving, 'Moving ', 201]] as const)
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
      await client.query(
        `INSERT INTO accounts (tenant_id, id, code, name, type)
         SELECT $1, gen_random_uuid(), n::text, $2 || n, 'asset' FROM generate_series(1, $3) AS n`,
        [tenant, owner, count],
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
  assert.deepEqual(leftOutTables, ['authenticators', 'link_codes', 'sessions']);
  await connected('postgres', async (client) => {
    const { rows } = await client.query(
      "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id'",
    );
    assert.deepEqual(rows.map(({ name }) => name).sort(), [...exportedTables, ...leftOutTables].sort());
  });
});

test('an export holds every row of its own tenant, page by page, under the hashes of its manifest', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'export-'));
  const out = join(folder, 'books.zip');
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const host = {
    open: async () => ({ database: { withTenant: server.withTenant.bind(server), read: server.read.bind(server), close: async () => {} } }),
    stopSignal: () => new AbortController().signal,
  } as unknown as Host;
  const kept = [Buffer.from('a,b\r\n1,2\r\n'), Buffer.from([0, 255, 10, 34])];
  await server.withTenant(mine, async (client) => {
    for (const [at, file] of kept.entries()) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by)
         VALUES ($1, $2, 'tb', $3, $3, '{}', 1, 1, 'Olive')`,
        [mine, id, `202${at}-03-31`],
      );
      await client.query('INSERT INTO history_files VALUES ($1, $2, $3, $4)', [mine, id, createHash('sha256').update(file).digest('hex'), file]);
    }
  });
  const command = ['books', 'export', '--tenant', mine, '--out', out, '--by', 'Olive'];
  assert.equal(await run(command, {}, output, host), 0, said.join('\n'));
  assert.equal(await run(command, {}, output, host), 2);
  assert.match(said.at(-1)!, /already exists/);
  await connected('postgres', async (client) => {
    const { rows } = await client.query("SELECT 1 FROM events WHERE tenant_id = $1 AND action = 'exported'", [mine]);
    assert.equal(rows.length, 1);
  });
  const bytes = await readFile(out);
  await rm(folder, { recursive: true });
  const found = entries(bytes);
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  assert.equal(manifest.format, 1);
  const listed = manifest.tables.flatMap(({ files }: { files: { name: string; sha256: string }[] }) => files);
  for (const file of listed)
    assert.equal(createHash('sha256').update(found.get(file.name)!).digest('hex'), file.sha256);
  const table = (wanted: string) => manifest.tables.find((one: { table: string }) => one.table === wanted);
  assert.deepEqual([table('accounts').rows, table('accounts').files.length, table('events').rows], [450, 3, 1]);
  const lines = table('accounts').files.flatMap((file: { name: string }) =>
    found.get(file.name)!.toString().trimEnd().split('\r\n').slice(1),
  );
  assert.equal(new Set(lines).size, 450);
  assert.ok(lines.some((line: string) => line.includes(`${mine},`) && line.includes(',7,Mine 7,asset')));
  const held = table('history_files').files.map((file: { name: string }) => found.get(file.name)!.toString().split('\r\n')[1]);
  assert.equal(held.length, 2);
  assert.deepEqual(held.map((line: string) => line.split(',')[3]).sort(), kept.map((file) => `\\x${file.toString('hex')}`).sort());
  const [events] = table('events').files;
  const noted = found.get(events.name)!.toString();
  assert.ok(noted.includes('exported') && noted.includes('Olive'));
  assert.ok(![...found.values()].some((data) => data.includes('Theirs')));
});

test('an export is of one moment: what is booked while it runs is not in it', async () => {
  const parts: Buffer[] = [];
  const late = "INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'late', 'Late', 'asset')";
  await snapshot(server, moving, new Date(), async (chunks) => {
    for await (const part of chunks) {
      if (!parts.length) await server.withTenant(moving, (client) => client.query(late, [moving]));
      parts.push(part);
    }
  });
  const manifest = JSON.parse(entries(Buffer.concat(parts)).get('manifest.json')!.toString());
  assert.equal(manifest.tables.find((one: { table: string }) => one.table === 'accounts').rows, 201);
});

test('an export whose connection is cut between two pages fails, and the process goes on', async () => {
  const cut = "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = $1 AND state = 'idle in transaction'";
  const read = snapshot(server, moving, new Date(), async (chunks) => {
    await chunks.next();
    await connected('postgres', async (client) => assert.equal((await client.query(cut, [name])).rowCount, 1), 'postgres');
    await setTimeout(100);
    for await (const part of chunks) assert.ok(part);
  });
  await assert.rejects(read, /connection|terminating/i);
});
