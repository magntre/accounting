import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readFacts } from '../../../../libs/database/src/check.ts';
import { Database } from '../../../../libs/database/src/database.ts';
import { run } from '../../src/commands.ts';
import { judge } from '../../src/database/check.ts';
import { loadMigrations } from '../../src/database/migrations.ts';
import { getPeople, registerPerson, listPeople } from '../../src/persons/store.ts';
import { addUser, disableUser, listUsers } from '../../../../libs/signin/src/users.ts';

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
    IRD_NZ_INSECURE_DATABASE_CONNECTION: '1',
    ...(command === 'migrate'
      ? { IRD_NZ_MIGRATOR_DATABASE: at('ird_nz_migrator') }
      : { IRD_NZ_DATABASE: at('ird_nz_server') }),
  };
  const status = await run([command], env, { say: (line) => lines.push(line), warn: (line) => lines.push(line) }, async () => {});
  return { status, last: lines.at(-1) };
}

const all = (database: Database, tenant: string, text: string) =>
  database.withTenant(tenant, async (client) => (await client.query(text)).rows);
const register = (tenant: string, ref: string, person: string, by = 'payroll') =>
  registerPerson(server, tenant, by, { ref, name: person });

before(async () => {
  await admin(`CREATE DATABASE ${name} OWNER ird_nz_migrator`);
  const migrated = await ran('migrate');
  assert.equal(migrated.status, 0, migrated.last);
  server = new Database(new pg.Pool({ connectionString: at('ird_nz_server') }));
  owner = new Database(new pg.Pool({ connectionString: at('ird_nz_migrator') }));
});

after(async () => {
  await server?.close();
  await owner?.close();
  await admin(`DROP DATABASE ${name}`);
});

test('the migrated database passes the check as the server, and not as its owner', async () => {
  assert.equal((await ran('migrate')).status, 0);
  assert.deepEqual(await ran('check'), { status: 0, last: 'check passed' });
  assert.match(judge(await owner.read(readFacts), loadMigrations()).join('\n'), /the role owns persons/);
  const asOwner = { IRD_NZ_INSECURE_DATABASE_CONNECTION: '1', IRD_NZ_DATABASE: at('ird_nz_migrator') };
  const silent = { say: () => {}, warn: () => {} };
  const listened: string[] = [];
  for (const [command, env] of [['check', asOwner], ['listen', asOwner]] as const) {
    assert.equal(await run([command], env, silent, async () => void listened.push('as the owner')), 3);
  }
  const asServer = { ...asOwner, IRD_NZ_DATABASE: at('ird_nz_server') };
  assert.equal(await run(['listen'], asServer, silent, async () => void listened.push('as the server')), 0);
  assert.deepEqual(listened, ['as the server']);
});

test('registering again changes at most the name, and only a change is recorded', async () => {
  await register(mine, 'emp/1', 'Aroha Example');
  await register(mine, 'emp/1', 'Aroha Example');
  await Promise.all([register(mine, 'emp/1', 'A Example', 'other'), register(mine, 'emp/1', 'A Example', 'other')]);
  assert.deepEqual(await all(server, mine, 'SELECT ref, name FROM persons'), [{ ref: 'emp/1', name: 'A Example' }]);
  assert.deepEqual(await all(server, mine, 'SELECT kind, name, made_by FROM person_events ORDER BY made_at'), [
    { kind: 'person-registered', name: 'Aroha Example', made_by: 'payroll' },
    { kind: 'person-renamed', name: 'A Example', made_by: 'other' },
  ]);
  await Promise.all([register(mine, 'emp/3', 'New Example'), register(mine, 'emp/3', 'New Example')]);
  assert.deepEqual(await all(server, mine, "SELECT kind FROM person_events WHERE person_ref = 'emp/3'"), [
    { kind: 'person-registered' },
  ]);
});

test('a tenant sees and renames only its own persons, under the same reference as another\'s', async () => {
  await register(mine, 'emp/2', 'Mine Example');
  assert.deepEqual(await getPeople(server, theirs, ['emp/2', 'emp/9']), [
    { ref: 'emp/2', state: 'not-registered' },
    { ref: 'emp/9', state: 'not-registered' },
  ]);
  await register(theirs, 'emp/2', 'Theirs Example');
  await register(theirs, 'emp/2', 'Theirs Renamed');
  assert.deepEqual(await all(server, mine, "SELECT name FROM persons WHERE ref = 'emp/2'"), [{ name: 'Mine Example' }]);
  assert.deepEqual(await getPeople(server, mine, ['emp/9', 'emp/2']), [
    { ref: 'emp/9', state: 'not-registered' },
    { ref: 'emp/2', state: 'not-given' },
  ]);
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT name FROM persons'), [{ name: 'Theirs Renamed' }]);
  }
  await assert.rejects(
    all(server, mine, `INSERT INTO persons (tenant_id, ref, name) VALUES ('${theirs}', 'x', 'x')`),
    /row-level security/,
  );
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT name FROM person_events ORDER BY made_at'), [
      { name: 'Theirs Example' },
      { name: 'Theirs Renamed' },
    ]);
  }
  await assert.rejects(
    all(
      server,
      mine,
      `INSERT INTO person_events (tenant_id, id, person_ref, kind, name, made_by)
       VALUES ('${theirs}', gen_random_uuid(), 'emp/2', 'person-renamed', 'x', 'x')`,
    ),
    /row-level security/,
  );
});

test('without a tenant neither table answers', async () => {
  const client = new pg.Client(at('ird_nz_server'));
  await client.connect();
  try {
    for (const table of ['persons', 'person_events']) {
      await assert.rejects(client.query(`SELECT * FROM ${table}`), /app\.tenant_id is not set/, table);
    }
  } finally {
    await client.end();
  }
});

test('a person and its events are kept, even by the owner', async () => {
  for (const statement of [
    'DELETE FROM persons',
    "UPDATE persons SET ref = 'x'",
    'UPDATE persons SET tenant_id = tenant_id',
    'UPDATE persons SET registered_at = now()',
    'TRUNCATE persons CASCADE',
    'DELETE FROM person_events',
    "UPDATE person_events SET made_by = 'x'",
    'TRUNCATE person_events',
  ]) {
    await assert.rejects(all(server, mine, statement), /permission denied/, statement);
    await assert.rejects(all(owner, mine, statement), /is not allowed/, statement);
  }
});

test('a user of one tenant is not seen by another, and can be disabled but not removed', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  const operator = { database: server, tenant: mine, by: 'Aroha', now: new Date() };
  const added = await addUser(operator, { name: 'Wiremu', provider: 'google', role: 'owner', minutes: 30 });
  assert.ok('user' in added);
  assert.deepEqual(await disableUser({ ...operator, tenant: theirs }, added.user), {
    refused: [{ code: 'unknown_user', message: 'there is no such user' }],
    more: 0,
  });
  assert.equal((await listUsers(server, mine)).length, 1);
  assert.deepEqual(await listUsers(server, theirs), []);
  assert.equal(await disableUser(operator, added.user), undefined);
  assert.equal((await listUsers(server, mine))[0]!.state, 'disabled');
  await assert.rejects(all(server, mine, 'DELETE FROM users'), /permission denied/);
  await assert.rejects(all(owner, mine, 'DELETE FROM events'), /DELETE on events is not allowed/);
});

test('the page lists only its own tenant, by name, and says when there are more', async () => {
  const tenant = randomUUID();
  await register(tenant, 'b', 'Bea');
  await register(tenant, 'a', 'Ana');
  await register(randomUUID(), 'c', 'Cai');
  assert.deepEqual(await listPeople(server, tenant, 2), { rows: [{ ref: 'a', name: 'Ana' }, { ref: 'b', name: 'Bea' }], more: false });
  assert.deepEqual(await listPeople(server, tenant, 1), { rows: [{ ref: 'a', name: 'Ana' }], more: true });
});
