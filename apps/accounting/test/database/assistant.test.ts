import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { grantSeconds, pendingSeconds } from '../../../../libs/assistant-access/src/access.ts';
import { digestOf } from '../../../../libs/assistant-access/src/store.ts';
import { gate } from '../../../../libs/signin/src/web/limits.ts';
import { readKeys, seal } from '../../../../libs/signin/src/seal.ts';
import { findSession, startSession } from '../../../../libs/signin/src/sessions.ts';
import { stepAt, totpCode } from '../../../../libs/signin/src/totp.ts';
import { held, withdraw } from '../../src/assistants/connections.ts';
import { assistantCommands } from '../../src/assistant-commands.ts';
import { allowAssistant, allowMore, cancelAssistant, refuseMore, type Consent } from '../../src/assistants/consent.ts';
import { assistantStore, levelsOf, mayAssist } from '../../src/assistants/store.ts';
import { exit } from '../../src/command.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addUser, disableUser, unlinkUser, type Issued } from '../../src/users/users.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const clock = { now: Date.parse('2030-01-01T00:00:00Z') };
const now = () => new Date(clock.now);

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
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a token is found by its digest, used once, and ends with its connection', async () => {
  await server.withTenant(tenant, (client) =>
    client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]),
  );
  const operator = { database: server, tenant, by: 'operator', now: now() };
  const { user } = (await addUser(operator, { name: 'Sam', provider: 'test', minutes: 30 })) as Issued;
  const store = assistantStore(server, now, gate(4, 0, 1));
  const [grant, access, refresh] = ['grant', 'access', 'refresh'].map(digestOf) as [Buffer, Buffer, Buffer];
  const kept = { account: `${tenant}.${user}`, grant, data: { grantId: 'grant' }, expiresIn: 60 };
  await store.keep('Grant', grant, { ...kept, expiresIn: 3600 });
  await store.keep('AccessToken', access, kept);
  await store.keep('RefreshToken', refresh, { ...kept, expiresIn: 3600 });

  assert.deepEqual(await store.find('AccessToken', access), { tenant, data: kept.data, used: false });
  assert.equal(await store.find('RefreshToken', access), undefined);
  const twice = await Promise.all([store.use('RefreshToken', refresh), store.use('RefreshToken', refresh)]);
  assert.deepEqual(twice.sort(), [false, true]);
  assert.equal((await store.find('RefreshToken', refresh))!.used, true);

  clock.now += 61_000;
  assert.equal(await store.find('AccessToken', access), undefined);
  assert.equal(await store.use('AccessToken', access), false);
  await store.keep('Grant', grant, { ...kept, data: { grantId: 'grant', saved: 'again' }, expiresIn: 3600 });
  assert.equal((await store.find('Grant', grant))!.data['saved'], 'again');
  await store.keep('AccessToken', digestOf('second'), kept);
  const rows = () =>
    server.withTenant(tenant, async (client) => (await client.query('SELECT kind FROM assistant_tokens')).rowCount);
  assert.equal(await rows(), 3);
  const others = await server.withTenant(randomUUID(), (client) => client.query('SELECT 1 FROM assistant_tokens'));
  assert.equal(others.rowCount, 0);
  await assert.rejects(store.keep('AccessToken', access, { ...kept, account: user }), /not an account/);
  await assert.rejects(store.keep('AccessToken', access, { ...kept, account: `${randomUUID()}.${user}` }), /foreign key/);

  await store.remove('AccessToken', digestOf('second'));
  assert.equal(await rows(), 2);
  await store.end(grant);
  assert.equal(await rows(), 0);

  await store.keep('Grant', grant, kept);
  await assert.rejects(assistantStore(server, now, gate(0, 0, 1)).find('Grant', grant), /too many lookups/);
  clock.now += 61_000;
  assert.equal(await store.find('Grant', grant), undefined);

  assert.equal(await mayAssist(server, kept.account), true);
  for (const other of [user, `${randomUUID()}.${user}`, `${tenant}.${randomUUID()}`]) {
    assert.equal(await mayAssist(server, other), false, other);
  }
  await server.withTenant(tenant, (client) =>
    client.query('UPDATE users SET disabled_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, user]),
  );
  assert.equal(await mayAssist(server, kept.account), false);
});

test('allowing takes a code, is refused at five connections, and is recorded', async () => {
  const operator = { database: server, tenant, by: 'operator', now: now() };
  const { user } = (await addUser(operator, { name: 'Kim', provider: 'test', minutes: 30 })) as Issued;
  await server.withTenant(tenant, (client) =>
    client.query(
      `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
       VALUES ($1, $2, $3, 'test', 'https://issuer.test', $4)`,
      [tenant, randomUUID(), user, user],
    ),
  );
  const limits = { idleMinutes: 600, hours: 24 };
  const token = await server.withTenant(tenant, (client) => startSession(client, tenant, user, now(), limits));
  const session = (await findSession(server, token, now(), limits))!;
  const keys = readKeys(`one ${Buffer.alloc(32, 7).toString('base64')}`);
  const secret = Buffer.alloc(20, 3);
  const { keyId, sealed } = seal(keys, session, secret);
  await server.withTenant(tenant, (client) =>
    client.query('INSERT INTO authenticators (tenant_id, user_id, sealed, key_id, enrolled_at) VALUES ($1, $2, $3, $4, $5)', [
      tenant,
      user,
      sealed,
      keyId,
      now(),
    ]),
  );
  const other = (await addUser(operator, { name: 'Lee', provider: 'test', minutes: 30 })) as Issued;
  const store = assistantStore(server, now, gate(4, 0, 1));
  const connect = async (at: number, kind: 'Grant' | 'AccessToken' | 'RefreshToken', expiresIn = 60, of = user) => {
    const grant = digestOf(`connection ${of} ${at}`);
    const digest = kind === 'Grant' ? grant : digestOf(`${kind} ${of} ${at}`);
    const kept = { account: `${tenant}.${of}`, grant, data: { clientId: 'c', resources: { r: 'books.reports' }, iat: at } };
    if (kind !== 'Grant') await store.keep('Grant', grant, { ...kept, expiresIn: grantSeconds - pendingSeconds - 1 });
    await store.keep(kind, digest, { ...kept, expiresIn });
  };
  const given: string[][] = [];
  let asked = 0;
  let admittedAs = '';
  let meanwhile = 0;
  let requested = ['books.reports'];
  let overlapping: ((admit: (connection: string) => Promise<boolean>) => Promise<boolean>) | undefined;
  const access: Consent['access'] = {
    asked: async () => ({ client: 'c', name: null, redirectHost: 'a.example', local: false, scopes: requested }),
    allow: async (_request, _response, _id, _account, ticked, admit) => {
      if (overlapping) {
        return (await overlapping(admit!)) ? 'admitted' : false;
      }
      for (let extra = 0; extra <= meanwhile; extra++) await connect(8 + asked++, 'Grant', grantSeconds);
      admittedAs = digestOf(`connection ${user} ${8 + asked - 1}`).toString('hex');
      if (!(await admit!(admittedAs))) return false;
      given.push(ticked);
      return 'https://books.example/oauth/authorize/r';
    },
    cancel: async () => 'https://books.example/oauth/authorize/r',
  };
  const consent = () => ({ database: server, access, session, id: 'r', now: now() }) as Consent;
  const allow = (code: string, ticked = ['books.reports' as const]) => allowAssistant(consent(), keys, { code, ticked });
  const code = () => totpCode(secret, stepAt(now()));

  for (const at of [1, 2, 3, 4]) await connect(at, 'RefreshToken', 3600);
  await connect(4, 'AccessToken');
  await connect(5, 'Grant', grantSeconds - pendingSeconds - 1);
  await connect(6, 'RefreshToken', -1);
  await connect(7, 'RefreshToken', 3600, other.user);

  assert.deepEqual(await allow(code(), ['books.bank' as never]), { refused: 'bad_request' });
  assert.deepEqual(await allow(code() === '000000' ? '111111' : '000000'), { refused: { refused: 'wrong' } });
  assert.deepEqual(given, []);
  const during = (change: string) => async (admit: (connection: string) => Promise<boolean>) => {
    let admitted: Promise<boolean> | undefined;
    await server.withTenant(tenant, async (client) => {
      await client.query('SELECT 1 FROM users WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, user]);
      await client.query(change, [tenant, user, now()]);
      admitted = admit('00'.repeat(32));
      assert.equal(await Promise.race([admitted, setTimeout(200, 'waiting')]), 'waiting');
    });
    return admitted!;
  };
  const restore = (change: string) => server.withTenant(tenant, (client) => client.query(change, [tenant, user]));
  overlapping = during('UPDATE identities SET unlinked_at = $3 WHERE tenant_id = $1 AND user_id = $2');
  assert.deepEqual(await allow(code()), { refused: 'not_found' });
  await restore('UPDATE identities SET unlinked_at = NULL WHERE tenant_id = $1 AND user_id = $2');
  clock.now += 61_000;
  overlapping = during('UPDATE users SET disabled_at = $3 WHERE tenant_id = $1 AND id = $2');
  assert.deepEqual(await allow(code()), { refused: 'not_found' });
  await restore('UPDATE users SET disabled_at = NULL WHERE tenant_id = $1 AND id = $2');
  overlapping = undefined;
  clock.now += 61_000;
  assert.deepEqual(await allow(code()), { redirect: 'https://books.example/oauth/authorize/r' });
  assert.deepEqual(await levelsOf(server, tenant, admittedAs), { 'books.reports': 1 });
  clock.now += 61_000;
  assert.deepEqual(await allow(code()), { refused: 'too_many_connections' });
  assert.deepEqual(given, [['books.reports']]);
  await cancelAssistant(consent());
  clock.now += (pendingSeconds + 1) * 1000;
  meanwhile = 1;
  assert.deepEqual(await allow(code()), { refused: 'too_many_connections' });
  assert.deepEqual([given.length, asked], [1, 3]);
  requested = [];
  await cancelAssistant(consent());

  const events = await server.withTenant(tenant, (client) =>
    client.query(
      `SELECT action, user_id, client, reason FROM events
       JOIN assistant_clients ON assistant_clients.tenant_id = events.tenant_id AND assistant_clients.id = events.subject
       WHERE events.tenant_id = $1 ORDER BY action, reason`,
      [tenant],
    ),
  );
  assert.deepEqual(events.rows, [
    { action: 'assistant_allowed', user_id: user, client: 'c', reason: 'reports' },
    { action: 'assistant_cancelled', user_id: user, client: 'c', reason: 'reports' },
    { action: 'assistant_cancelled', user_id: user, client: 'c', reason: null },
  ]);

  const listed = (of?: string) => server.withTenant(tenant, (client) => held(client, tenant, now(), { user: of }));
  const [first, ...rest] = await listed(user);
  assert.deepEqual([first!.client, first!.user, first!.scopes, rest.length > 0], ['c', 'Kim', ['books.reports'], true]);
  const list = [{ tick: 'books.reports' as const, words: 'more' }];
  const more = () => ({ database: server, session, id: first!.id, now: now(), list });
  assert.deepEqual(first!.levels, {});
  const others = { ...more(), session: { ...session, user: other.user } };
  assert.deepEqual(await allowMore(others, keys, { code: code() }), { refused: 'not_found' });
  assert.equal(await refuseMore(others), false);
  clock.now += 61_000;
  assert.deepEqual(await allowMore(more(), keys, { code: code() }), { refused: 'bad_request' });
  const wrong = code() === '000000' ? '111111' : '000000';
  assert.deepEqual(await allowMore(more(), keys, { code: wrong, levels: { 'books.reports': 2 } }), { refused: { refused: 'wrong' } });
  assert.deepEqual((await listed(user))[0]!.levels, {});
  assert.equal(await refuseMore(more()), true);
  assert.deepEqual(await allowMore(more(), keys, { code: code(), levels: { 'books.reports': 9, 'books.bank': 2 } }), {});
  const [raised] = await listed(user);
  assert.deepEqual([raised!.levels, raised!.ends], [{ 'books.reports': 2 }, first!.ends]);
  await connect(1, 'RefreshToken', 3600);
  assert.deepEqual((await listed(user))[0]!.levels, { 'books.reports': 2 });
  assert.deepEqual(await levelsOf(server, tenant, first!.id), { 'books.reports': 2 });
  assert.deepEqual(await levelsOf(server, randomUUID(), first!.id), {});
  assert.deepEqual(await allowMore(more(), keys, { code: code() }), { refused: 'not_found' });
  assert.equal(await refuseMore(more()), false);
  const end = (from = tenant) =>
    server.withTenant(from, (client) => withdraw(client, { tenant: from, by: { user }, now: now(), why: 'by_user' }, { id: first!.id }));
  assert.deepEqual([await end(randomUUID()), await end(), await end()], [0, 1, 0]);
  assert.equal((await listed(user)).length, rest.length);

  const said: string[] = [];
  const run = (command: string, values: Record<string, string> = {}) =>
    assistantCommands[command]!.act({ database: server }, { tenant, ...values }, { say: (line) => said.push(line), warn: (line) => said.push(line) }, {} as never, {});
  await connect(9, 'RefreshToken', 3600, other.user);
  const theirs = (await listed(other.user))[1]!;
  assert.equal(await run('assistants list'), exit.done);
  assert.ok(said.includes(`${theirs.id} ${theirs.ends.toISOString()} books.reports c Lee`));
  const withdrawals = [await run('assistants withdraw', { connection: theirs.id }), await run('assistants withdraw', { connection: 'no-id' })];
  assert.deepEqual(withdrawals, [exit.done, exit.refusedInput]);

  assert.equal(await disableUser({ ...operator, now: now() }, user), undefined);
  assert.deepEqual(await listed(user), []);
  assert.equal((await listed(other.user)).length, 1);
  const left = await server.withTenant(tenant, (client) =>
    client.query('SELECT 1 FROM assistant_tokens WHERE tenant_id = $1 AND user_id = $2', [tenant, user]),
  );
  assert.equal(left.rowCount, 0);
  await server.withTenant(tenant, (client) =>
    client.query(
      `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
       VALUES ($1, $2, $3, 'test', 'https://issuer.test', $4)`,
      [tenant, randomUUID(), other.user, other.user],
    ),
  );
  assert.equal(await unlinkUser({ ...operator, now: now() }, other.user), undefined);
  assert.deepEqual(await listed(), []);
  const withdrawn = await server.withTenant(tenant, (client) =>
    client.query(
      `SELECT reason, user_id, operator, of_user, client, count(*)::integer AS times FROM events
       JOIN assistant_clients ON assistant_clients.tenant_id = events.tenant_id AND assistant_clients.id = events.subject
       WHERE action = 'assistant_withdrawn' GROUP BY reason, user_id, operator, of_user, client ORDER BY reason`,
    ),
  );
  assert.deepEqual(withdrawn.rows, [
    { reason: 'by_operator', user_id: null, operator: 'operator', of_user: other.user, client: 'c', times: 1 },
    { reason: 'by_user', user_id: user, operator: null, of_user: user, client: 'c', times: 1 },
    { reason: 'user_disabled', user_id: null, operator: 'operator', of_user: user, client: 'c', times: rest.length },
    { reason: 'user_unlinked', user_id: null, operator: 'operator', of_user: other.user, client: 'c', times: 1 },
  ]);
});

test('a connection ended by reuse or by its assistant is recorded, one dropped by the sign-in is not', async (t) => {
  const at = randomUUID();
  await server.withTenant(at, (client) => client.query("INSERT INTO books VALUES ($1, 'other', 'NZ', 'NZD', 'UTC')", [at]));
  const { user } = (await addUser({ database: server, tenant: at, by: 'operator', now: now() }, { name: 'Ari', provider: 'test', minutes: 30 })) as Issued;
  const store = assistantStore(server, now, gate(4, 0, 1));
  const end = async (id: string, why?: 'reused' | 'revoked') => {
    const grant = digestOf(id);
    const kept = { account: `${at}.${user}`, grant, data: { clientId: id }, expiresIn: 60 };
    await store.keep('Grant', grant, kept);
    await store.keep('RefreshToken', digestOf(`${id} token`), kept);
    await store.end(grant, why);
    await store.end(grant, why);
    assert.equal(await store.find('RefreshToken', digestOf(`${id} token`)), undefined);
  };
  await end('copied', 'reused');
  await end('leaving', 'revoked');
  await end('dropped');
  const { rows } = await server.withTenant(at, (client) =>
    client.query(
      `SELECT action, reason, operator, of_user, client FROM events
       JOIN assistant_clients ON assistant_clients.tenant_id = events.tenant_id AND assistant_clients.id = events.subject
       WHERE events.tenant_id = $1 ORDER BY action`,
      [at],
    ),
  );
  assert.deepEqual(rows, [
    { action: 'assistant_reuse_seen', reason: null, operator: 'assistant', of_user: user, client: 'copied' },
    { action: 'assistant_withdrawn', reason: 'by_assistant', operator: 'assistant', of_user: user, client: 'leaving' },
  ]);
  await connected('accounting_migrator', (client) => client.query('REVOKE INSERT ON events FROM accounting_server'));
  t.after(() => connected('accounting_migrator', (client) => client.query('GRANT INSERT ON events TO accounting_server')));
  await assert.rejects(end('unrecorded', 'reused'), /permission denied/);
  assert.equal(await store.find('RefreshToken', digestOf('unrecorded token')), undefined);
});
