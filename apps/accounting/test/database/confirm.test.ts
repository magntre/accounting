import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { confirmByCode, confirmBySecondUser, issueChangeCode, type Apply } from '../../../../libs/signin/src/confirm.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { testProvider } from '../../../../libs/signin/test/provider.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const origin = new URL('https://books.example');
const provider = testProvider();
const clock = { now: Date.now() };
const table = new URL('../../../../libs/signin/sql/confirmation_codes.sql', import.meta.url);

let server: Database;
let signIn: SignIn;
const applied: string[] = [];
const record: Apply = async (_client, { change, how }) => Boolean(applied.push(`${how} ${change}`));
let next = record;
const apply: Apply = (client, confirmation) => next(client, confirmation);

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

async function tenantWith(...users: string[]) {
  const tenant = randomUUID();
  const inTenant = (text: string, values: unknown[]) => server.withTenant(tenant, (client) => client.query(text, values));
  await inTenant("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
  for (const user of users) await inTenant("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Sam')", [tenant, user]);
  const link = (user: string) =>
    inTenant(
      "INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject) VALUES ($1, $2, $3, 'test', 'https://provider.test', $4)",
      [tenant, randomUUID(), user, user],
    );
  await link(users[0]);
  const operator = { database: server, tenant, by: 'operator', now: new Date(clock.now) };
  return { tenant, inTenant, link, operator };
}

const session = (tenant: string, user: string) => ({ tenant, user, name: 'Sam', role: 'owner', token: Buffer.alloc(32) });
const unconfirmed = async (outcome: Promise<object>) => (await outcome as { unconfirmed?: string }).unconfirmed;

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', async (client) => {
    await migrate(client, loadMigrations());
    await client.query(readFileSync(table, 'utf8'));
    await client.query('GRANT SELECT, INSERT, UPDATE ON confirmation_codes TO accounting_server');
    await client.query('ALTER TABLE events DROP CONSTRAINT events_action_check');
  });
  server = new Database(new pg.Pool({ ...at('accounting_server'), max: 2 }));
  const settings = { origin, providers: [provider.settings], sessions: { idleMinutes: 30, hours: 12 } };
  const cookies = { signIn: '__Host-signin', session: '__Host-session' };
  signIn = new SignIn(server, { ...settings, cookies, pages: ['/people/:ref'], confirmed: apply }, () => clock.now, provider.fetch);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a second user confirms, never the one who asked, and leaves no other way', async () => {
  const [asker, other, change] = [randomUUID(), randomUUID(), randomUUID()];
  const { tenant, link, operator } = await tenantWith(asker, other);
  await link(other);
  const by = (user: string) =>
    confirmBySecondUser(server, session(tenant, user), { change, requester: asker }, new Date(clock.now), apply);
  assert.equal(await unconfirmed(by(asker)), 'own_change');
  assert.equal(await unconfirmed(by(other)), undefined);
  assert.equal(applied.at(-1), `second_user ${change}`);
  const issued = await issueChangeCode(operator, { user: asker, change });
  assert.equal('refused' in issued && issued.refused[0].code, 'second_user_first');
  const typed = confirmByCode(server, session(tenant, asker), { change, code: 'x' }, new Date(clock.now), apply);
  assert.equal(await unconfirmed(typed), 'second_user_first');
});

test('a change that is no longer pending is not confirmed, and nothing apply wrote stays', async () => {
  const [asker, other] = [randomUUID(), randomUUID()];
  const { tenant, inTenant } = await tenantWith(asker, other);
  const gone: Apply = async (client) => {
    await client.query("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Changed')", [tenant, randomUUID()]);
    return false;
  };
  const change = { change: randomUUID(), requester: asker };
  assert.equal(await unconfirmed(confirmBySecondUser(server, session(tenant, other), change, new Date(), gone)), 'not_pending');
  assert.equal((await inTenant("SELECT 1 FROM users WHERE tenant_id = $1 AND name = 'Changed'", [tenant])).rows.length, 0);
  const { rows } = await inTenant('SELECT action, reason FROM events WHERE tenant_id = $1', [tenant]);
  assert.deepEqual(rows, [{ action: 'refused', reason: 'not_pending' }]);
});

test('a code confirms its own change once, within its time and tries', async () => {
  const [user, change, next] = [randomUUID(), randomUUID(), randomUUID()];
  const { tenant, operator, inTenant } = await tenantWith(user);
  const issue = async (id: string) => ((await issueChangeCode(operator, { user, change: id })) as { code: string }).code;
  const typed = (id: string, code: string, later = 0) =>
    unconfirmed(confirmByCode(server, session(tenant, user), { change: id, code }, new Date(clock.now + later), apply));
  const code = await issue(change);
  const nobody = await issueChangeCode(operator, { user: randomUUID(), change });
  assert.equal('refused' in nobody && nobody.refused[0].code, 'user_not_found');
  const stranger = randomUUID();
  const elsewhere = session((await tenantWith(stranger)).tenant, stranger);
  assert.equal(await unconfirmed(confirmByCode(server, elsewhere, { change, code }, new Date(clock.now), apply)), 'code_refused');
  assert.equal(await typed(next, code), 'code_refused');
  assert.equal(await typed(change, code, 11 * 60_000), 'code_refused');
  assert.equal(await typed(change, code.toLowerCase()), undefined);
  assert.equal(await typed(change, code), 'code_refused');
  const guessed = await issue(next);
  for (let tries = 0; tries < 5; tries += 1) assert.equal(await typed(next, 'wrong'), 'code_refused');
  assert.equal(await typed(next, guessed), 'code_refused');
  const { rows } = await inTenant("SELECT reason FROM events WHERE tenant_id = $1 AND action = 'change_confirmed'", [tenant]);
  assert.deepEqual(rows, [{ reason: 'operator_code' }]);
});

test('a fresh sign-in confirms only with a recent time of signing in, for the account of the session', async () => {
  const user = randomUUID();
  const { tenant, inTenant, link } = await tenantWith(user);
  const token = Buffer.alloc(32, 9);
  await inTenant("INSERT INTO sessions VALUES ($1, $2, $3, now(), now(), now() + interval '1 hour')", [tenant, token, user]);
  async function again(sub: string, claims: Record<string, unknown>) {
    const change = randomUUID();
    const body = { provider: 'test', change, page: '/people/a1' };
    const { redirect, cookie } = await signIn.confirmAtProvider({ ...session(tenant, user), token }, body);
    assert.equal(new URL(redirect).searchParams.get('prompt'), 'login');
    provider.faults.claims = claims;
    const callback = provider.authorize(redirect, { sub }).slice(origin.origin.length);
    return { change, ...(await signIn.finish(callback, cookie.split(';')[0])) };
  }
  const now = Math.floor(clock.now / 1000);
  for (const [sub, claims, why] of [
    [user, {}, 'not_fresh'],
    [user, { auth_time: now - 120 }, 'not_fresh'],
    [randomUUID(), { auth_time: now }, 'other_account'],
  ] as const) {
    const { location, confirmed } = await again(sub, claims);
    assert.deepEqual([location, confirmed], [`/people/a1?error=${why}`, undefined]);
  }
  const { change, location, confirmed, cookies } = await again(user, { auth_time: now - 30 });
  assert.deepEqual([location, confirmed?.how, confirmed?.by, cookies.length], ['/people/a1', 'provider', user, 1]);
  assert.equal(applied.at(-1), `provider ${change}`);
  next = async () => {
    throw new Error('down');
  };
  const failed = await again(user, { auth_time: now });
  assert.deepEqual([failed.location, failed.confirmed], ['/people/a1?error=unavailable', undefined]);
  next = record;
  for (const body of [{ provider: 'other', change }, { provider: 'test', change: 'a1' }, { provider: 'test' }]) {
    await assert.rejects(signIn.confirmAtProvider({ ...session(tenant, user), token }, body), { code: 'bad_request' });
  }
  const other = randomUUID();
  await inTenant("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Alex')", [tenant, other]);
  await link(other);
  assert.equal((await again(user, { auth_time: now })).location, '/people/a1?error=second_user_first');
  await inTenant('DELETE FROM sessions WHERE tenant_id = $1', [tenant]);
  assert.equal((await again(user, { auth_time: now })).location, '/people/a1?error=other_account');
});
