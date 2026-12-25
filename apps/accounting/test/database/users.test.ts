import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { exit, run, type Host } from '../../src/commands.ts';
import { judge, readFacts } from '../../src/database/check.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { hashCode } from '../../../../libs/signin/src/code.ts';
import { hasOtherLinkedUser } from '../../../../libs/signin/src/users.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const token = Buffer.alloc(32, 7);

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

async function command(line: string, tenant = mine, env = {}): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.alloc(0),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const code = await run([...line.split(' '), '--tenant', tenant], env, output, host);
  return [code, lines.join('\n')];
}

const inTenant = (text: string, values: unknown[] = [], tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text, values)).rows);
const lookedUp = (key: string, table: string) =>
  server.withLookup(key, async (client) => (await client.query(`SELECT tenant_id FROM ${table}`)).rows);
const plain = (table: string) => server.read(async (client) => (await client.query(`SELECT tenant_id FROM ${table}`)).rows);

async function added(tenant = mine, env = {}): Promise<{ user: string; code: string }> {
  const [status, said] = await command('users add --provider google --name Sam', tenant, env);
  assert.equal(status, exit.done, said);
  return { user: /user: (\S+)/.exec(said)![1], code: /code: (\S+)/.exec(said)![1] };
}

async function signedIn(user: string) {
  await inTenant(
    'INSERT INTO sessions VALUES ($1, $2, $3, now(), now(), now())',
    [mine, token, user],
  );
  await inTenant(
    "INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject) VALUES ($1, $2, $3, 'google', 'https://issuer.test', $4)",
    [mine, randomUUID(), user, user],
  );
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool({ ...at('accounting_server'), max: 1 }));
  for (const tenant of [mine, theirs]) {
    await inTenant("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant], tenant);
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('the migrated database passes the check', async () => {
  assert.deepEqual(judge(await server.read(readFacts), loadMigrations()), []);
});

test('a lookup shows the one row of its key, and nothing before or after it on the same connection', async () => {
  const { user, code } = await added();
  await added(theirs);
  await signedIn(user);
  for (const [table, key] of [
    ['link_codes', hashCode(code).toString('hex')],
    ['sessions', token.toString('hex')],
    ['identities', `https://issuer.test ${user}`],
  ]) {
    assert.deepEqual(await lookedUp(key, table), [{ tenant_id: mine }], table);
    assert.deepEqual(await lookedUp('0'.repeat(64), table), [], table);
    assert.deepEqual(await lookedUp('', table), [], table);
    assert.deepEqual(await plain(table), [], table);
  }
  await assert.rejects(lookedUp(token.toString('hex'), 'users'), /app.tenant_id is not set/);
  await server.withLookup(token.toString('hex'), async (client) => {
    assert.equal((await client.query('DELETE FROM sessions')).rowCount, 0);
  });
  await assert.rejects(
    server.withLookup(token.toString('hex'), (client) =>
      client.query('INSERT INTO sessions VALUES ($1, $2, $3, now(), now(), now())', [mine, Buffer.alloc(32, 1), user]),
    ),
    /row-level security/,
  );
});

test('a new code replaces the old one, and unlinking or disabling signs the user out', async () => {
  const { user, code } = await added();
  const [status, said] = await command(`users code --user ${user}`);
  assert.equal(status, exit.done, said);
  assert.deepEqual(await lookedUp(hashCode(code).toString('hex'), 'link_codes'), []);
  await inTenant('DELETE FROM sessions WHERE tenant_id = $1', [mine]);
  await signedIn(user);
  assert.match((await command(`users code --user ${user}`))[1], /linked already/);
  assert.match((await command('users list'))[1], new RegExp(`${user} linked google - Sam`));
  assert.equal((await command(`users unlink --user ${user}`))[0], exit.done);
  assert.deepEqual(await lookedUp(`https://issuer.test ${user}`, 'identities'), []);
  assert.match((await command(`users unlink --user ${user}`))[1], /not linked/);
  assert.deepEqual(await inTenant('SELECT 1 FROM sessions WHERE tenant_id = $1', [mine]), []);
  assert.match((await command('users list'))[1], new RegExp(`${user} unlinked`));
  await signedIn(user);
  assert.equal((await command(`users disable --user ${user} --by Kim`))[0], exit.done);
  assert.deepEqual(await inTenant('SELECT 1 FROM sessions WHERE tenant_id = $1', [mine]), []);
  assert.match((await command(`users code --user ${user}`))[1], /disabled/);
  assert.match((await command(`users disable --user ${user}`))[1], /disabled/);
  const actions = await inTenant('SELECT action, operator FROM events WHERE tenant_id = $1 AND subject = $2 ORDER BY seq', [
    mine,
    user,
  ]);
  assert.deepEqual(
    actions.map(({ action }) => action),
    ['user_added', 'code_issued', 'code_issued', 'unlinked', 'disabled'],
  );
  assert.equal(actions.at(-1).operator, 'Kim');
});

test('a user of another tenant is unknown, and a refusal writes nothing', async () => {
  const { user, code } = await added(theirs);
  const written = () => inTenant('SELECT count(*) FROM events WHERE tenant_id = $1', [mine]);
  const before = await written();
  for (const line of ['users code', 'users disable', 'users unlink']) {
    assert.deepEqual(await command(`${line} --user ${user}`), [exit.refusedInput, 'there is no such user'], line);
  }
  assert.deepEqual(await command('users unlink --user nobody'), [exit.refusedInput, 'there is no such user']);
  assert.equal((await lookedUp(hashCode(code).toString('hex'), 'link_codes')).length, 1);
  assert.deepEqual(await written(), before);
  const [status, said] = await command('users add --provider google --name Sam', randomUUID());
  assert.equal(status, exit.refusedInput);
  assert.match(said, /run setup first/);
});

test('a code lasts as long as the operator set', async () => {
  const started = Date.now();
  const { user } = await added(mine, { ACCOUNTING_LINK_CODE_MINUTES: '5' });
  const [{ expires_at }] = await inTenant('SELECT expires_at FROM link_codes WHERE tenant_id = $1 AND user_id = $2', [
    mine,
    user,
  ]);
  assert.ok(expires_at.getTime() >= started + 5 * 60_000 && expires_at.getTime() <= Date.now() + 5 * 60_000);
});

test('an account at a provider is linked to one user of one tenant until unlinked', async () => {
  const [first, second] = [await added(), await added(theirs)];
  const link = (tenant: typeof mine, user: string) =>
    inTenant(
      "INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject) VALUES ($1, $2, $3, 'google', 'https://issuer.test', 'one')",
      [tenant, randomUUID(), user],
      tenant,
    );
  await link(mine, first.user);
  await assert.rejects(link(theirs, second.user), /identities_one_tenant/);
  assert.equal((await command(`users unlink --user ${first.user}`))[0], exit.done);
  await link(theirs, second.user);
  assert.deepEqual(await lookedUp('https://issuer.test one', 'identities'), [{ tenant_id: theirs }]);
});

test('events are only added', async () => {
  for (const change of ["UPDATE events SET operator = 'x'", 'DELETE FROM events', 'TRUNCATE events']) {
    await assert.rejects(inTenant(change), /permission denied/, change);
    await assert.rejects(
      connected('accounting_migrator', async (client) => {
        await client.query('SELECT set_config($1, $2, false)', ['app.tenant_id', mine]);
        await client.query(change);
      }),
      /not allowed/,
      change,
    );
  }
});

test('a second user counts once linked, not disabled, and of the same tenant', async () => {
  const [tenant, first, second] = [randomUUID(), randomUUID(), randomUUID()];
  await inTenant("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant], tenant);
  const asked = () => hasOtherLinkedUser(server, { tenant, user: first });
  const link = (user: string) =>
    inTenant(
      "INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject) VALUES ($1, $2, $3, 'google', 'https://issuer.test', $4)",
      [tenant, randomUUID(), user, user],
      tenant,
    );
  for (const user of [first, second]) {
    await inTenant("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Sam')", [tenant, user], tenant);
  }
  await link(first);
  const { user: elsewhere } = await added(theirs);
  await inTenant(
    "INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject) VALUES ($1, $2, $3, 'google', 'https://issuer.test', $4)",
    [theirs, randomUUID(), elsewhere, elsewhere],
    theirs,
  );
  assert.equal(await asked(), false);
  await link(second);
  assert.equal(await asked(), true);
  await inTenant('UPDATE users SET disabled_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, second], tenant);
  assert.equal(await asked(), false);
  await inTenant('UPDATE users SET disabled_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, second], tenant);
  await inTenant('UPDATE identities SET unlinked_at = now() WHERE tenant_id = $1 AND user_id = $2', [tenant, second], tenant);
  assert.equal(await asked(), false);
});
