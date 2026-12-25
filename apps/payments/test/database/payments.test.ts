import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readFacts } from '../../../../libs/database/src/check.ts';
import { Database } from '../../../../libs/database/src/database.ts';
import { run } from '../../src/commands.ts';
import { judge } from '../../src/database/check.ts';
import { loadMigrations } from '../../src/database/migrations.ts';
import { getPayees, registerPayee, listPayees } from '../../src/payees/store.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => `postgres://${user}@postgres:5432/${database}`;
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

async function ran(command: 'migrate' | 'check') {
  const lines: string[] = [];
  const env = {
    PAYMENTS_INSECURE_DATABASE_CONNECTION: '1',
    ...(command === 'migrate'
      ? { PAYMENTS_MIGRATOR_DATABASE: at('payments_migrator') }
      : { PAYMENTS_DATABASE: at('payments_server') }),
  };
  const status = await run([command], env, { say: (line) => lines.push(line), warn: (line) => lines.push(line) }, async () => {});
  return { status, last: lines.at(-1) };
}

const all = (database: Database, tenant: string, text: string) =>
  database.withTenant(tenant, async (client) => (await client.query(text)).rows);
const register = (tenant: string, ref: string, payee: string, by = 'payroll') =>
  registerPayee(server, tenant, by, { ref, name: payee });

before(async () => {
  await admin(`CREATE DATABASE ${name} OWNER payments_migrator`);
  const migrated = await ran('migrate');
  assert.equal(migrated.status, 0, migrated.last);
  server = new Database(new pg.Pool({ connectionString: at('payments_server') }));
  owner = new Database(new pg.Pool({ connectionString: at('payments_migrator') }));
});

after(async () => {
  await server?.close();
  await owner?.close();
  await admin(`DROP DATABASE ${name}`);
});

test('the migrated database passes the check as the server, and not as its owner', async () => {
  assert.deepEqual(await ran('check'), { status: 0, last: 'check passed' });
  assert.match(judge(await owner.read(readFacts), loadMigrations()).join('\n'), /the role owns payees/);
  const asOwner = { PAYMENTS_INSECURE_DATABASE_CONNECTION: '1', PAYMENTS_DATABASE: at('payments_migrator') };
  const silent = { say: () => {}, warn: () => {} };
  const listened: string[] = [];
  for (const command of ['check', 'listen']) {
    assert.equal(await run([command], asOwner, silent, async () => void listened.push('as the owner')), 3);
  }
  const asServer = { ...asOwner, PAYMENTS_DATABASE: at('payments_server') };
  assert.equal(await run(['listen'], asServer, silent, async () => void listened.push('as the server')), 0);
  assert.deepEqual(listened, ['as the server']);
});

test('registering again changes at most the name, and only a change is recorded', async () => {
  await register(mine, 'payroll/1', 'Aroha Example');
  await register(mine, 'payroll/1', 'Aroha Example');
  await Promise.all([register(mine, 'payroll/1', 'A Example', 'other'), register(mine, 'payroll/1', 'A Example', 'other')]);
  assert.deepEqual(await all(server, mine, 'SELECT ref, name FROM payees'), [{ ref: 'payroll/1', name: 'A Example' }]);
  assert.deepEqual(await all(server, mine, 'SELECT kind, name, made_by FROM payee_events ORDER BY made_at'), [
    { kind: 'payee-registered', name: 'Aroha Example', made_by: 'payroll' },
    { kind: 'payee-renamed', name: 'A Example', made_by: 'other' },
  ]);
  await Promise.all([register(mine, 'payroll/3', 'New Example'), register(mine, 'payroll/3', 'New Example')]);
  assert.deepEqual(await all(server, mine, "SELECT kind FROM payee_events WHERE payee_ref = 'payroll/3'"), [
    { kind: 'payee-registered' },
  ]);
});

test('a tenant sees and renames only its own payees, under the same reference as another\'s', async () => {
  await register(mine, 'payroll/2', 'Mine Example');
  assert.deepEqual(await getPayees(server, theirs, ['payroll/2', 'payroll/9']), [
    { ref: 'payroll/2', state: 'not-registered' },
    { ref: 'payroll/9', state: 'not-registered' },
  ]);
  await register(theirs, 'payroll/2', 'Theirs Example');
  await register(theirs, 'payroll/2', 'Theirs Renamed');
  assert.deepEqual(await all(server, mine, "SELECT name FROM payees WHERE ref = 'payroll/2'"), [{ name: 'Mine Example' }]);
  assert.deepEqual(await getPayees(server, mine, ['payroll/9', 'payroll/2']), [
    { ref: 'payroll/9', state: 'not-registered' },
    { ref: 'payroll/2', state: 'not-given' },
  ]);
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT name FROM payees'), [{ name: 'Theirs Renamed' }]);
  }
  await assert.rejects(
    all(server, mine, `INSERT INTO payees (tenant_id, ref, name) VALUES ('${theirs}', 'x', 'x')`),
    /row-level security/,
  );
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT name FROM payee_events ORDER BY made_at'), [
      { name: 'Theirs Example' },
      { name: 'Theirs Renamed' },
    ]);
  }
  await assert.rejects(
    all(
      server,
      mine,
      `INSERT INTO payee_events (tenant_id, id, payee_ref, kind, name, made_by)
       VALUES ('${theirs}', gen_random_uuid(), 'payroll/2', 'payee-renamed', 'x', 'x')`,
    ),
    /row-level security/,
  );
});

test('a payee and its events are kept, even by the owner', async () => {
  for (const statement of [
    'DELETE FROM payees',
    "UPDATE payees SET ref = 'x'",
    'UPDATE payees SET tenant_id = tenant_id',
    'UPDATE payees SET registered_at = now()',
    'TRUNCATE payees CASCADE',
    'DELETE FROM payee_events',
    "UPDATE payee_events SET made_by = 'x'",
    'TRUNCATE payee_events',
  ]) {
    await assert.rejects(all(server, mine, statement), /permission denied/, statement);
    await assert.rejects(all(owner, mine, statement), /is not allowed/, statement);
  }
});

test('the page lists only its own tenant, by name, and says when there are more', async () => {
  const tenant = randomUUID();
  await register(tenant, 'b', 'Bea');
  await register(tenant, 'a', 'Ana');
  await register(randomUUID(), 'c', 'Cai');
  assert.deepEqual(await listPayees(server, tenant, 2), { rows: [{ ref: 'a', name: 'Ana' }, { ref: 'b', name: 'Bea' }], more: false });
  assert.deepEqual(await listPayees(server, tenant, 1), { rows: [{ ref: 'a', name: 'Ana' }], more: true });
});
