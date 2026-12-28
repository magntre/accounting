import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { cookies } from '../../src/signin/cookies.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { addUser, disableUser, issueCode, issueEnrolmentCode, listUsers, unlinkUser, type Issued, type Operator } from '../../src/users/users.ts';
import { exit } from '../../src/command.ts';
import { userCommands } from '../../src/user-commands.ts';
import { testProvider } from '../../../../libs/signin/test/provider.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const origin = new URL('https://books.example');
const provider = testProvider();
const clock = { now: Date.now() };

let server: Database;
let signIn: SignIn;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const operator = (tenant = mine): Operator => ({ database: server, tenant, by: 'operator', now: new Date(clock.now) });

async function added(tenant = mine): Promise<Issued> {
  return (await addUser(operator(tenant), { name: 'Sam', provider: 'test', minutes: 30 })) as Issued;
}

async function arrive(sub: string, code?: string) {
  const { redirect, cookie } = await signIn.begin({ provider: 'test', code });
  const callback = provider.authorize(redirect, { sub, email: `${sub}@provider.test` });
  const { location, cookies } = await signIn.finish(callback.slice(origin.origin.length), cookie.split(';')[0]);
  return { location, session: cookies[1]?.split(';')[0], attributes: cookies[1] };
}

const refusedAs = (code: string) => `/signin?error=${code}`;
const rows = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text, [tenant])).rows);
const actions = async () => (await rows('SELECT action FROM events WHERE tenant_id = $1 ORDER BY seq')).map((row) => row.action);
const minutes = (count: number) => void (clock.now += count * 60_000);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool({ ...at('accounting_server'), max: 2 }));
  for (const tenant of [mine, theirs]) {
    await server.withTenant(tenant, (client) =>
      client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]),
    );
  }
  const settings = { origin, cookies, sessions: { idleMinutes: 30, hours: 1 }, providers: [provider.settings] };
  signIn = new SignIn(server, settings, () => clock.now, provider.fetch);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a code links once, in time, and a refused link leaves it unused', async () => {
  const first = await added();
  assert.equal((await arrive('one', first.code)).location, '/');
  assert.equal((await arrive('two', first.code)).location, refusedAs('link_refused'));

  const second = await added();
  assert.equal((await arrive('one', second.code)).location, refusedAs('link_refused'));
  const taken = await rows('SELECT used_at FROM link_codes WHERE tenant_id = $1 AND used_at IS NULL');
  assert.equal(taken.length, 1);

  minutes(30);
  assert.equal((await arrive('two', second.code)).location, refusedAs('link_refused'));
  const renewed = (await issueCode(operator(), second.user, 30)) as Issued;
  const both = await Promise.all([arrive('two', renewed.code), arrive('three', renewed.code)]);
  assert.deepEqual(both.map(({ location }) => location).sort(), ['/', refusedAs('link_refused')]);
});

test('sign-in finds the linked account and refuses an unlinked or disabled user', async () => {
  const [sam, alex] = [await added(), await added(theirs)];
  const elsewhere = (await addUser(operator(), { name: 'Sam', provider: 'other', minutes: 30 })) as Issued;
  assert.equal((await arrive('pat', elsewhere.code)).location, refusedAs('link_refused'));
  const linked = await arrive('sam', sam.code);
  assert.match(linked.attributes, /^__Host-session=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  assert.equal((await arrive('sam', alex.code)).location, refusedAs('link_refused'));
  assert.equal((await arrive('alex', alex.code)).location, '/');
  assert.equal((await arrive('alex')).location, '/');
  const sessions = (tenant: typeof mine) => rows('SELECT user_id FROM sessions WHERE tenant_id = $1', tenant);
  assert.deepEqual((await sessions(theirs)).map((row) => row.user_id), [alex.user, alex.user]);
  const token = linked.session.slice('__Host-session='.length);
  const stored = await rows('SELECT token_sha256 FROM sessions WHERE tenant_id = $1');
  const digest = createHash('sha256').update(token).digest();
  assert.equal(stored.filter((row) => digest.equals(row.token_sha256)).length, 1);

  minutes(61);
  await arrive('alex');
  assert.equal((await sessions(theirs)).length, 1);

  await unlinkUser(operator(), sam.user);
  assert.equal((await arrive('sam')).location, refusedAs('not_linked'));
  const again = (await issueCode(operator(), sam.user, 30)) as Issued;
  await arrive('sam', again.code);
  await disableUser(operator(), sam.user);
  assert.equal((await arrive('sam')).location, refusedAs('user_disabled'));
  assert.equal((await actions()).at(-1), 'refused');
});

test('a session ends when idle, old, signed out, unlinked or disabled, and stays in its tenant', async () => {
  const [lee, max] = [await added(), await added(theirs)];
  await arrive('lee', lee.code);
  assert.equal((await signIn.session((await arrive('max', max.code)).session))?.tenant, theirs);

  const idle = (await arrive('lee')).session;
  minutes(29);
  assert.equal((await signIn.session(idle))?.user, lee.user);
  minutes(30);
  assert.equal(await signIn.session(idle), undefined);

  const old = (await arrive('lee')).session;
  minutes(29);
  assert.ok(await signIn.session(old));
  minutes(29);
  assert.ok(await signIn.session(old), 'a request keeps the session from going idle');
  minutes(2);
  assert.equal(await signIn.session(old), undefined);

  const left = (await arrive('lee')).session;
  await signIn.signOut((await signIn.session(left))!);
  assert.equal(await signIn.session(left), undefined);
  assert.equal((await actions()).at(-1), 'signed_out');

  const unlinked = (await arrive('lee')).session;
  await unlinkUser(operator(), lee.user);
  assert.equal(await signIn.session(unlinked), undefined);

  const again = (await issueCode(operator(), lee.user, 30)) as Issued;
  const disabled = (await arrive('lee', again.code)).session;
  await disableUser(operator(), lee.user);
  assert.equal(await signIn.session(disabled), undefined);
});

test('a user is added for a configured provider', async () => {
  const output = { say: () => {}, warn: () => {} };
  const values = { tenant: mine, provider: 'test', name: 'Kim' };
  const env = { ACCOUNTING_SIGNIN_PROVIDERS: 'other,test' };
  const status = await userCommands['users add'].act({ database: server }, values, output, {} as never, env);
  assert.equal(status, exit.done);
});

test('restored books, without codes, sessions or authenticators, let in only who could get in before', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, (client) =>
    client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]),
  );
  const [linked, removed, unlinked, invited] = [await added(tenant), await added(tenant), await added(tenant), await added(tenant)];
  for (const [sub, user] of [['kept', linked], ['gone', removed], ['freed', unlinked]] as const) {
    assert.equal((await arrive(sub, user.code)).location, '/');
  }
  await disableUser(operator(tenant), removed.user);
  await unlinkUser(operator(tenant), unlinked.user);
  await connected('postgres', async (client) => {
    for (const table of ['assistant_tokens', 'authenticators', 'link_codes', 'sessions']) await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenant]);
  });

  const listed = await listUsers(server, tenant);
  assert.deepEqual(
    new Map(listed.map(({ id, state, provider }) => [id, `${state} ${provider}`])),
    new Map([
      [linked.user, 'linked test'],
      [removed.user, 'disabled test'],
      [unlinked.user, 'unlinked test'],
      [invited.user, 'unlinked -'],
    ]),
  );
  assert.equal((await arrive('new', invited.code)).location, refusedAs('link_refused'));
  assert.equal((await arrive('kept')).location, '/');
  assert.equal((await arrive('gone')).location, refusedAs('user_disabled'));
  assert.equal((await arrive('freed')).location, refusedAs('not_linked'));

  const code = async (user: string) => {
    const issued = await issueCode(operator(tenant), user, 30);
    return 'refused' in issued ? issued.refused[0]!.code : issued.code;
  };
  assert.equal(await code(linked.user), 'already_linked');
  assert.equal(await code(removed.user), 'user_disabled');
  assert.equal(await code(invited.user), 'provider_unknown');
  assert.equal((await arrive('freed', await code(unlinked.user))).location, '/');
  await disableUser(operator(tenant), invited.user);
  assert.equal((await arrive('new', (await added(tenant)).code)).location, '/');

  assert.ok('code' in (await issueEnrolmentCode(operator(tenant), linked.user)));
  assert.equal(await unlinkUser(operator(tenant), linked.user), undefined);
  assert.equal((await arrive('kept')).location, refusedAs('not_linked'));
});
