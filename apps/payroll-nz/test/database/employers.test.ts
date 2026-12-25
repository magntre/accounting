import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readFacts } from '../../../../libs/database/src/check.ts';
import { Database } from '../../../../libs/database/src/database.ts';
import { run } from '../../src/commands.ts';
import { judge } from '../../src/database/check.ts';
import { loadMigrations } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => `postgres://${user}@postgres:5432/${database}`;
const insecure = { PAYROLL_NZ_INSECURE_DATABASE_CONNECTION: '1' };
const [mine, theirs] = [randomUUID(), randomUUID()];

let server: Database;
let owner: Database;

async function admin(text: string) {
  const client = new pg.Client(at('postgres', 'postgres'));
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

async function ran(argv: string[], role: 'server' | 'migrator' = 'server') {
  const lines: string[] = [];
  const setting = role === 'server' ? 'PAYROLL_NZ_DATABASE' : 'PAYROLL_NZ_MIGRATOR_DATABASE';
  const env = { ...insecure, [setting]: at(`payroll_nz_${role}`) };
  const status = await run(argv, env, { say: (line) => lines.push(line), warn: (line) => lines.push(line) });
  return { status, last: lines.at(-1) };
}

const setup = (tenant: string, zone: string) => ran(['setup', '--tenant', tenant, '--time-zone', zone]);
const all = (database: Database, tenant: string, text: string, values: unknown[] = []) =>
  database.withTenant(tenant, async (client) => (await client.query(text, values)).rows);

before(async () => {
  await admin(`CREATE DATABASE ${name} OWNER payroll_nz_migrator`);
  assert.equal((await ran(['migrate'], 'migrator')).status, 0);
  server = new Database(new pg.Pool({ connectionString: at('payroll_nz_server') }));
  owner = new Database(new pg.Pool({ connectionString: at('payroll_nz_migrator') }));
});

after(async () => {
  await server?.close();
  await owner?.close();
  await admin(`DROP DATABASE ${name}`);
});

test('the migrated database passes the check as the server, and not as its owner', async () => {
  assert.deepEqual(await ran(['check']), { status: 0, last: 'check passed' });
  assert.match(judge(await owner.read(readFacts), loadMigrations()).join('\n'), /the role owns employers/);
});

test('a command does nothing on a database that fails the check', async () => {
  const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_migrator') };
  const argv = ['setup', '--tenant', theirs, '--time-zone', 'UTC'];
  assert.equal(await run(argv, env, { say: () => {}, warn: () => {} }), 3);
  assert.deepEqual(await all(server, theirs, 'SELECT * FROM employers'), []);
});

test('an employer is set up once, and only the same setup may be repeated', async () => {
  assert.deepEqual(await setup(mine, 'pacific/auckland'), { status: 0, last: 'the employer is set up' });
  assert.deepEqual(await setup(mine, 'Pacific/Auckland'), { status: 0, last: 'the employer was already set up like this' });
  assert.deepEqual(await setup(mine, 'Pacific/Chatham'), {
    status: 2,
    last: 'the employer is already set up with the time zone Pacific/Auckland',
  });
  assert.equal((await setup(theirs, 'Nowhere/Else')).status, 2);
  assert.equal((await setup('not-a-tenant', 'Pacific/Auckland')).status, 2);
});

test('row-level security alone hides another tenant and takes nothing in its name', async () => {
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT * FROM employers'), []);
  }
  assert.equal((await all(server, mine, 'SELECT * FROM employers')).length, 1);
  const insert = "INSERT INTO employers (tenant_id, time_zone) VALUES ($1, 'UTC')";
  await assert.rejects(all(server, mine, insert, [theirs]), /row-level security/);
});

test('an employer is never changed or removed, even by the owner', async () => {
  for (const statement of ["UPDATE employers SET time_zone = 'UTC'", 'DELETE FROM employers']) {
    await assert.rejects(all(server, mine, statement), /permission denied/, statement);
    await assert.rejects(all(owner, mine, statement), /is not allowed/, statement);
  }
  await assert.rejects(all(owner, mine, 'TRUNCATE employers'), /TRUNCATE on employers is not allowed/);
});
