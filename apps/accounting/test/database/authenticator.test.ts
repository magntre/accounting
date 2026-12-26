import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import {
  allowEnrolment,
  authenticatorState,
  checkCode,
  finishEnrolment,
  lock,
  refusedCodes,
  resealAuthenticators,
  seeRefusedCodes,
  startEnrolment,
  unlock,
} from '../../../../libs/signin/src/authenticator.ts';
import { readKeys } from '../../../../libs/signin/src/seal.ts';
import { linkAndSignIn } from '../../../../libs/signin/src/arrive.ts';
import { hashCode } from '../../../../libs/signin/src/code.ts';
import { record } from '../../../../libs/signin/src/events.ts';
import { findSession, startSession, type Session } from '../../../../libs/signin/src/sessions.ts';
import { stepAt, totpCode } from '../../../../libs/signin/src/totp.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addUser, disableUser, issueEnrolmentCode, unlinkUser, type Issued, type Operator } from '../../src/users/users.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const keys = readKeys(`one ${Buffer.alloc(32, 7).toString('base64')}`);
const limits = { idleMinutes: 600, hours: 24 };
const clock = { now: Date.parse('2030-01-01T00:00:00Z') };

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

const now = () => new Date(clock.now);
const minutes = (count: number) => void (clock.now += count * 60_000);
const operator = (): Operator => ({ database: server, tenant, by: 'operator', now: now() });
const rows = (text: string) => server.withTenant(tenant, async (client) => (await client.query(text, [tenant])).rows);

async function linkedUser(): Promise<string> {
  const { user } = (await addUser(operator(), { name: 'Sam', provider: 'test', minutes: 30 })) as Issued;
  await server.withTenant(tenant, (client) =>
    client.query(
      `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
       VALUES ($1, $2, $3, 'test', 'https://issuer.test', $4)`,
      [tenant, randomUUID(), user, user],
    ),
  );
  return user;
}

async function signedIn(user: string): Promise<Session> {
  const token = await server.withTenant(tenant, (client) => startSession(client, tenant, user, now(), limits));
  return (await findSession(server, token, now(), limits))!;
}

const sessions = async (user: string) =>
  (await rows('SELECT user_id FROM sessions WHERE tenant_id = $1')).filter((row) => row.user_id === user).length;

async function enrolled(session: Session): Promise<(ahead?: number) => string> {
  const issued = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  const started = await startEnrolment(server, keys, session, issued.code, now());
  assert.ok('secret' in started);
  const code = (ahead = 0) => totpCode(started.secret, stepAt(now()) + ahead);
  assert.ok(['enrolled', 'replaced'].includes((await finishEnrolment(server, keys, session, code(), now())) as string));
  return code;
}

const check = (session: Session, code: string) => checkCode(server, keys, session, { code, act: 'unlock' }, now());

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool({ ...at('accounting_server'), max: 4 }));
  await server.withTenant(tenant, (client) =>
    client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]),
  );
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a secret counts only after the operator code and one correct code from it', async () => {
  const session = await signedIn(await linkedUser());
  assert.deepEqual(await check(session, '000000'), { refused: 'not_enrolled' });
  const issued = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  assert.deepEqual(await startEnrolment(server, keys, session, 'wrong', now()), { refused: 'code_refused' });
  const started = await startEnrolment(server, keys, session, issued.code, now());
  assert.ok('secret' in started);
  assert.deepEqual(await startEnrolment(server, keys, session, issued.code, now()), { refused: 'code_refused' });
  assert.deepEqual(await check(session, totpCode(started.secret, stepAt(now()))), { refused: 'not_enrolled' });
  assert.deepEqual(await finishEnrolment(server, keys, session, 'no', now()), { refused: 'wrong' });
  minutes(10);
  const late = totpCode(started.secret, stepAt(now()));
  assert.deepEqual(await finishEnrolment(server, keys, session, late, now()), { refused: 'not_started' });
});

test('a code is accepted once, also when two requests bring it together', async () => {
  const session = await signedIn(await linkedUser());
  const code = await enrolled(session);
  assert.deepEqual(await check(session, code()), { refused: 'wrong' });
  minutes(1);
  const both = await Promise.all([check(session, code()), check(session, code())]);
  assert.deepEqual(both.map((each) => JSON.stringify(each)).sort(), ['"accepted"', '{"refused":"wrong"}']);
});

test('five wrong codes end the session and the wait follows the user into the next one', async () => {
  const user = await linkedUser();
  const first = await signedIn(user);
  const code = await enrolled(first);
  minutes(1);
  for (let tried = 1; tried < 5; tried += 1) assert.deepEqual(await check(first, 'no'), { refused: 'wrong' });
  assert.deepEqual(await check(first, 'no'), { refused: 'session_ended' });
  assert.equal(await sessions(user), 0);
  const second = await signedIn(user);
  const until = new Date(clock.now + 60_000);
  assert.deepEqual(await check(second, code()), { refused: 'wait', until });
  assert.deepEqual(await check(second, 'no'), { refused: 'wait', until });
  minutes(1);
  assert.equal(await check(second, code()), 'accepted');
  const counted = await rows('SELECT user_id, wrong, wait_until FROM authenticators WHERE tenant_id = $1');
  assert.deepEqual(counted.find((row) => row.user_id === user), { user_id: user, wrong: 0, wait_until: null });
});

test('an operator code is good for 10 minutes and five tries', async () => {
  const session = await signedIn(await linkedUser());
  const stale = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  minutes(10);
  assert.deepEqual(await startEnrolment(server, keys, session, stale.code, now()), { refused: 'code_refused' });
  const tried = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  for (let at = 0; at < 4; at += 1) await startEnrolment(server, keys, session, 'no', now());
  const started = await startEnrolment(server, keys, session, tried.code, now());
  assert.ok('secret' in started);
  for (let at = 0; at < 5; at += 1) {
    assert.deepEqual(await finishEnrolment(server, keys, session, 'no', now()), { refused: 'wrong' });
  }
  const right = totpCode(started.secret, stepAt(now()));
  assert.deepEqual(await finishEnrolment(server, keys, session, right, now()), { refused: 'not_started' });
  const spent = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  for (let at = 0; at < 5; at += 1) await startEnrolment(server, keys, session, 'no', now());
  const refusals = () => rows("SELECT id FROM events WHERE tenant_id = $1 AND action = 'refused'");
  const recorded = (await refusals()).length;
  assert.deepEqual(await startEnrolment(server, keys, session, spent.code, now()), { refused: 'code_refused' });
  assert.equal((await refusals()).length, recorded);
});

test('a replaced secret ends every session and a disabled user keeps none', async () => {
  const user = await linkedUser();
  const [one, two] = [await signedIn(user), await signedIn(user)];
  const old = await enrolled(one);
  assert.equal(await sessions(user), 2);
  minutes(1);
  await enrolled(two);
  assert.equal(await sessions(user), 0);
  assert.deepEqual(await check(await signedIn(user), old(1)), { refused: 'wrong' });
  await signedIn(user);
  await disableUser(operator(), user);
  assert.equal(await sessions(user), 0);
  assert.equal((await rows('SELECT user_id FROM authenticators WHERE tenant_id = $1')).filter((row) => row.user_id === user).length, 0);
  const events = await rows("SELECT action, user_id, subject FROM events WHERE tenant_id = $1 AND action LIKE 'authenticator%' ORDER BY seq");
  assert.deepEqual(
    events.slice(-3).map((event) => [event.action, event.user_id ?? event.subject]),
    [['authenticator_code_issued', user], ['authenticator_replaced', user], ['authenticator_removed', user]],
  );
});

test('the session made by the link code may enrol for 15 minutes, until there is a secret', async () => {
  const { user, code: linkCode } = (await addUser(operator(), { name: 'Sam', provider: 'test', minutes: 30 })) as Issued;
  const identity = { issuer: 'https://issuer.test', subject: user, email: null, authenticatedAt: undefined };
  const visit = { identity, provider: 'test', now: now(), limits };
  const allow = (client: pg.PoolClient, of: string, token: Buffer, when: Date) => allowEnrolment(client, of, token, when);
  const arrived = await linkAndSignIn(server, hashCode(linkCode), visit, allow);
  assert.ok('token' in arrived);
  const session = (await findSession(server, arrived.token, now(), limits))!;
  const other = await signedIn(user);
  assert.deepEqual(await startEnrolment(server, keys, other, undefined, now()), { refused: 'code_refused' });
  minutes(15);
  assert.equal((await authenticatorState(server, session, now())).enrolWithoutCode, false);
  assert.deepEqual(await startEnrolment(server, keys, session, undefined, now()), { refused: 'code_refused' });
  minutes(-15);
  assert.equal((await authenticatorState(server, session, now())).enrolWithoutCode, true);
  const started = await startEnrolment(server, keys, session, undefined, now());
  assert.ok('secret' in started);
  assert.equal(await finishEnrolment(server, keys, session, totpCode(started.secret, stepAt(now())), now()), 'enrolled');
  assert.equal((await authenticatorState(server, session, now())).enrolWithoutCode, false);
  assert.deepEqual(await startEnrolment(server, keys, session, undefined, now()), { refused: 'code_refused' });
});

test('a code unlocks one session for 15 minutes, until it locks', async () => {
  const user = await linkedUser();
  const [session, other] = [await signedIn(user), await signedIn(user)];
  const code = await enrolled(session);
  const unlockedUntil = async (of: Session) => (await authenticatorState(server, of, now())).unlockedUntil;
  minutes(1);
  assert.deepEqual(await unlock(server, keys, session, 'no', now()), { refused: 'wrong' });
  assert.equal(await unlockedUntil(session), null);
  const until = new Date(clock.now + 15 * 60_000);
  assert.deepEqual(await unlock(server, keys, session, code(), now()), { until });
  assert.deepEqual([await unlockedUntil(session), await unlockedUntil(other)], [until, null]);
  minutes(15);
  assert.equal(await unlockedUntil(session), null);
  assert.deepEqual(await unlock(server, keys, session, code(), now()), { until: new Date(clock.now + 15 * 60_000) });
  await lock(server, session);
  assert.equal(await unlockedUntil(session), null);
});

test('refused codes are counted for their user until seen', async () => {
  const session = await signedIn(await linkedUser());
  await enrolled(session);
  const other = await signedIn(await linkedUser());
  assert.equal(await refusedCodes(server, session), null);
  for (const wait of [1, 1]) {
    minutes(wait);
    await check(session, 'no');
  }
  const last = now();
  assert.deepEqual(await refusedCodes(server, session), { count: 2, last });
  assert.equal(await refusedCodes(server, other), null);
  minutes(1);
  await seeRefusedCodes(server, session, new Date(last.getTime() - 1), now());
  assert.deepEqual(await refusedCodes(server, session), { count: 1, last });
  await seeRefusedCodes(server, session, last, now());
  await seeRefusedCodes(server, session, new Date(last.getTime() - 1), now());
  await server.withTenant(tenant, (client) =>
    record(client, { tenant, at: now(), by: { user: session.user }, action: 'refused', reason: 'own_change' }),
  );
  assert.equal(await refusedCodes(server, session), null);
  await seeRefusedCodes(server, session, new Date(clock.now + 3_600_000), now());
  minutes(1);
  await check(session, 'no');
  assert.deepEqual(await refusedCodes(server, session), { count: 1, last: now() });
});

test('unlinking a user removes the secret', async () => {
  const session = await signedIn(await linkedUser());
  await enrolled(session);
  await unlinkUser(operator(), session.user);
  const left = await rows('SELECT user_id FROM authenticators WHERE tenant_id = $1');
  assert.equal(left.filter((row) => row.user_id === session.user).length, 0);
});

test('a code checked or issued while the user is disabled neither deadlocks nor leaves a secret', async () => {
  for (let round = 0; round < 5; round += 1) {
    const session = await signedIn(await linkedUser());
    const code = await enrolled(session);
    minutes(1);
    await Promise.all([
      check(session, code()),
      disableUser(operator(), session.user),
      issueEnrolmentCode(operator(), session.user),
    ]);
    const left = await rows('SELECT user_id FROM authenticators WHERE tenant_id = $1');
    assert.equal(left.filter((row) => row.user_id === session.user).length, 0);
  }
});

test('resealing moves kept and pending secrets to the first key of the file', async () => {
  const added = `two ${Buffer.alloc(32, 8).toString('base64')}`;
  const both = readKeys(`${added}\none ${Buffer.alloc(32, 7).toString('base64')}`);
  const newOnly = readKeys(added);
  const session = await signedIn(await linkedUser());
  const code = await enrolled(session);
  const issued = (await issueEnrolmentCode(operator(), session.user)) as Issued;
  const pending = await startEnrolment(server, keys, session, issued.code, now());
  assert.ok('secret' in pending);

  await assert.rejects(resealAuthenticators(newOnly, operator()), /no key named one/);
  const count = await resealAuthenticators(both, operator());
  assert.equal(await resealAuthenticators(both, operator()), 0);
  const events = await rows("SELECT operator, subject FROM events WHERE tenant_id = $1 AND action = 'authenticator_resealed'");
  assert.equal(events.length, count);
  assert.ok(events.some((event) => event.subject === session.user && event.operator === 'operator'));

  minutes(1);
  assert.equal(await checkCode(server, newOnly, session, { code: code(), act: 'unlock' }, now()), 'accepted');
  assert.equal(await finishEnrolment(server, newOnly, session, totpCode(pending.secret, stepAt(now())), now()), 'replaced');
});
