import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { grantSeconds, pendingSeconds } from '../../../../libs/assistant-access/src/access.ts';
import { digestOf } from '../../../../libs/assistant-access/src/store.ts';
import { gate } from '../../../../libs/signin/src/web/limits.ts';
import { readKeys, seal } from '../../../../libs/signin/src/seal.ts';
import { findSession, startSession } from '../../../../libs/signin/src/sessions.ts';
import { stepAt, totpCode } from '../../../../libs/signin/src/totp.ts';
import { allowAssistant, cancelAssistant, type Consent } from '../../src/assistants/consent.ts';
import { assistantStore, mayAssist } from '../../src/assistants/store.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addUser, type Issued } from '../../src/users/users.ts';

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
    await store.keep(kind, digest, { account: `${tenant}.${of}`, grant, data: {}, expiresIn });
  };
  const given: string[][] = [];
  let asked = 0;
  let meanwhile = 0;
  let requested = ['books.reports'];
  const access: Consent['access'] = {
    asked: async () => ({ client: 'c', name: null, redirectHost: 'a.example', local: false, scopes: requested }),
    allow: async (_request, _response, _id, _account, ticked, admit) => {
      for (let extra = 0; extra <= meanwhile; extra++) await connect(8 + asked++, 'Grant', grantSeconds);
      if (!(await admit!())) return false;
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
  await connect(7, 'RefreshToken', 60, other.user);

  assert.deepEqual(await allow(code(), ['books.bank' as never]), { refused: 'bad_request' });
  assert.deepEqual(await allow(code() === '000000' ? '111111' : '000000'), { refused: { refused: 'wrong' } });
  assert.deepEqual(given, []);
  assert.deepEqual(await allow(code()), { redirect: 'https://books.example/oauth/authorize/r' });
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
});
