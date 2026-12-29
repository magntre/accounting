import { timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../database/src/database.ts';
import { hashCode, newCode } from './code.ts';
import { record as write, type Event } from './events.ts';
import { refused, type Refused } from './refused.ts';
import { open, seal, type Keys, type Sealed } from './seal.ts';
import type { Session } from './sessions.ts';
import { matchingStep, newSecret } from './totp.ts';
import type { Issued, Operator } from './users.ts';
import { triesPerSession, waitMinutes } from './waits.ts';

export type AuthenticatorAction =
  | 'authenticator_code_issued'
  | 'authenticator_enrolled'
  | 'authenticator_replaced'
  | 'authenticator_removed'
  | 'authenticator_resealed';
export type Act = 'unlock' | 'bank_change' | 'assistant' | 'close' | 'opening' | 'withdraw';
export type Refusal = { refused: 'not_enrolled' | 'wrong' | 'session_ended' } | { refused: 'wait'; until: Date };
export type Checked = 'accepted' | Refusal;
export type Started = { secret: Buffer } | { refused: 'code_refused' };
export type Unlocked = { until: Date } | Refusal;
export type State = { enrolled: boolean; enrolWithoutCode: boolean; unlockedUntil: Date | null; waitUntil: Date | null };
export type Finished = 'enrolled' | 'replaced' | { refused: 'not_started' | 'wrong' };

const codeMinutes = 10;
const codeTries = 5;
const pendingMinutes = 10;
const unlockMinutes = 15;
const linkedMinutes = 15;

const record = (client: PoolClient, event: Event<AuthenticatorAction | 'refused'>) =>
  write<AuthenticatorAction | 'refused'>(client, event);

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000);

type Held = {
  sealed: Buffer | null;
  key_id: string | null;
  last_step: string | null;
  wrong: number;
  wait_until: Date | null;
  pending_sealed: Buffer | null;
  pending_key_id: string | null;
  pending_until: Date | null;
  code_tries: number;
};

async function holdUser(client: PoolClient, tenant: string, user: string): Promise<void> {
  await client.query('SELECT 1 FROM users WHERE tenant_id = $1 AND id::text = $2 FOR SHARE', [tenant, user]);
}

async function held(client: PoolClient, { tenant, user }: Session): Promise<Held | undefined> {
  await holdUser(client, tenant, user);
  const { rows } = await client.query<Held>(
    `SELECT sealed, key_id, last_step, wrong, wait_until, pending_sealed, pending_key_id, pending_until, code_tries
     FROM authenticators WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
    [tenant, user],
  );
  return rows[0];
}

async function countWrong(client: PoolClient, { tenant, user, token }: Session, before: number, now: Date): Promise<Refusal> {
  const wrong = before + 1;
  const minutes = waitMinutes(wrong);
  await client.query('UPDATE authenticators SET wrong = $3, wait_until = $4 WHERE tenant_id = $1 AND user_id = $2', [
    tenant,
    user,
    wrong,
    minutes ? later(now, minutes) : null,
  ]);
  const { rows } = await client.query<{ wrong_codes: number }>(
    'UPDATE sessions SET wrong_codes = wrong_codes + 1 WHERE tenant_id = $1 AND token_sha256 = $2 RETURNING wrong_codes',
    [tenant, token],
  );
  if (rows.length && rows[0]!.wrong_codes < triesPerSession) return { refused: 'wrong' };
  await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND token_sha256 = $2', [tenant, token]);
  return { refused: 'session_ended' };
}

async function check(
  client: PoolClient,
  keys: Keys,
  session: Session,
  { code, act }: { code: string; act: Act },
  now: Date,
): Promise<Checked> {
  const { tenant, user } = session;
  const row = await held(client, session);
  if (!row?.sealed) return { refused: 'not_enrolled' };
  if (row.wait_until && row.wait_until > now) return { refused: 'wait', until: row.wait_until };
  const secret = open(keys, session, { keyId: row.key_id!, sealed: row.sealed });
  const step = matchingStep(secret, code, now, row.last_step === null ? undefined : Number(row.last_step));
  if (step === undefined) {
    await record(client, { tenant, at: now, by: { user }, action: 'refused', reason: `${act}_code` });
    return countWrong(client, session, row.wrong, now);
  }
  await client.query(
    'UPDATE authenticators SET last_step = $3, wrong = 0, wait_until = NULL WHERE tenant_id = $1 AND user_id = $2',
    [tenant, user, step],
  );
  return 'accepted';
}

export function checkCode(
  database: Database,
  keys: Keys,
  session: Session,
  asked: { code: string; act: Act },
  now: Date,
): Promise<Checked> {
  return database.withTenant(session.tenant, (client) => check(client, keys, session, asked, now));
}

export function unlock(database: Database, keys: Keys, session: Session, code: string, now: Date): Promise<Unlocked> {
  return database.withTenant(session.tenant, async (client) => {
    const checked = await check(client, keys, session, { code, act: 'unlock' }, now);
    if (checked !== 'accepted') return checked;
    const until = later(now, unlockMinutes);
    await client.query('UPDATE sessions SET unlocked_until = $3 WHERE tenant_id = $1 AND token_sha256 = $2', [
      session.tenant,
      session.token,
      until,
    ]);
    return { until };
  });
}

export function lock(database: Database, { tenant, token }: Session): Promise<void> {
  return database.withTenant(tenant, async (client) => {
    await client.query('UPDATE sessions SET unlocked_until = NULL WHERE tenant_id = $1 AND token_sha256 = $2', [tenant, token]);
  });
}

export function authenticatorState(database: Database, { tenant, user, token }: Session, now: Date): Promise<State> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ enrolled: boolean; linked: boolean; unlocked: Date | null; wait: Date | null }>(
      `SELECT a.sealed IS NOT NULL AS enrolled, s.enrol_until > $4 AS linked,
         CASE WHEN s.unlocked_until > $4 THEN s.unlocked_until END AS unlocked,
         CASE WHEN a.wait_until > $4 THEN a.wait_until END AS wait
       FROM sessions s LEFT JOIN authenticators a ON a.tenant_id = s.tenant_id AND a.user_id = s.user_id
       WHERE s.tenant_id = $1 AND s.user_id = $2 AND s.token_sha256 = $3`,
      [tenant, user, token, now],
    );
    const enrolled = rows[0]?.enrolled ?? false;
    return {
      enrolled,
      enrolWithoutCode: !enrolled && Boolean(rows[0]?.linked),
      unlockedUntil: rows[0]?.unlocked ?? null,
      waitUntil: rows[0]?.wait ?? null,
    };
  });
}

const codeReasons: Record<`${Act | 'enrolment'}_code`, true> = {
  unlock_code: true,
  bank_change_code: true,
  assistant_code: true,
  close_code: true,
  opening_code: true,
  withdraw_code: true,
  enrolment_code: true,
};

export function refusedCodes(database: Database, { tenant, user }: Session): Promise<{ count: number; last: Date } | null> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ count: number; last: Date | null }>(
      `SELECT count(*)::integer AS count, max(e.at) AS last FROM events e
       JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id
       WHERE e.tenant_id = $1 AND e.user_id = $2 AND e.action = 'refused' AND e.reason = ANY($3)
         AND e.at > coalesce(u.codes_seen_at, '-infinity')`,
      [tenant, user, Object.keys(codeReasons)],
    );
    const { count, last } = rows[0]!;
    return last ? { count, last } : null;
  });
}

export function seeRefusedCodes(database: Database, { tenant, user }: Session, through: Date, now: Date): Promise<void> {
  return database.withTenant(tenant, async (client) => {
    await client.query('UPDATE users SET codes_seen_at = greatest(codes_seen_at, $3) WHERE tenant_id = $1 AND id = $2', [
      tenant,
      user,
      through < now ? through : now,
    ]);
  });
}

export async function allowEnrolment(client: PoolClient, tenant: string, token: Buffer, now: Date): Promise<void> {
  await client.query('UPDATE sessions SET enrol_until = $3 WHERE tenant_id = $1 AND token_sha256 = $2', [
    tenant,
    token,
    later(now, linkedMinutes),
  ]);
}

export function issueEnrolmentCode({ database, tenant, by, now }: Operator, user: string): Promise<Issued | Refused> {
  return database.withTenant(tenant, async (client) => {
    await holdUser(client, tenant, user);
    const linked = await client.query(
      `SELECT 1 FROM users u JOIN identities i ON i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL
       WHERE u.tenant_id = $1 AND u.id::text = $2 AND u.disabled_at IS NULL`,
      [tenant, user],
    );
    if (!linked.rows.length) return refused('user_not_found', 'there is no such linked and active user');
    const code = newCode();
    const expires = later(now, codeMinutes);
    await client.query(
      `INSERT INTO authenticators (tenant_id, user_id, code_sha256, code_until) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, user_id) DO UPDATE
       SET code_sha256 = excluded.code_sha256, code_until = excluded.code_until, code_tries = 0`,
      [tenant, user, hashCode(code), expires],
    );
    await record(client, { tenant, at: now, by: { operator: by }, action: 'authenticator_code_issued', subject: user });
    return { user, code, expires };
  });
}

async function codeAccepted(client: PoolClient, { tenant, user }: Session, code: string, now: Date): Promise<boolean> {
  const { rows } = await client.query<{ code_sha256: Buffer }>(
    `UPDATE authenticators SET code_tries = code_tries + 1
     WHERE tenant_id = $1 AND user_id = $2 AND code_until > $3 AND code_tries < $4
     RETURNING code_sha256`,
    [tenant, user, now, codeTries],
  );
  if (!rows.length) return false;
  if (timingSafeEqual(rows[0]!.code_sha256, hashCode(code))) return true;
  await record(client, { tenant, at: now, by: { user }, action: 'refused', reason: 'enrolment_code' });
  return false;
}

export function startEnrolment(
  database: Database,
  keys: Keys,
  session: Session,
  code: string | undefined,
  now: Date,
): Promise<Started> {
  const { tenant, user, token } = session;
  return database.withTenant(tenant, async (client) => {
    await holdUser(client, tenant, user);
    if (code !== undefined && !(await codeAccepted(client, session, code, now))) return { refused: 'code_refused' };
    const secret = newSecret();
    const { keyId, sealed } = seal(keys, session, secret);
    const until = later(now, pendingMinutes);
    if (code === undefined) {
      const { rowCount } = await client.query(
        `INSERT INTO authenticators (tenant_id, user_id, pending_sealed, pending_key_id, pending_until)
         SELECT tenant_id, user_id, $4::bytea, $5::text, $6::timestamptz FROM sessions
         WHERE tenant_id = $1 AND user_id = $2 AND token_sha256 = $3 AND enrol_until > $7
         ON CONFLICT (tenant_id, user_id) DO UPDATE
         SET pending_sealed = excluded.pending_sealed, pending_key_id = excluded.pending_key_id,
           pending_until = excluded.pending_until, code_sha256 = NULL, code_until = NULL, code_tries = 0
         WHERE authenticators.sealed IS NULL`,
        [tenant, user, token, sealed, keyId, until, now],
      );
      return rowCount ? { secret } : { refused: 'code_refused' };
    }
    await client.query(
      `UPDATE authenticators SET code_sha256 = NULL, code_until = NULL, code_tries = 0,
         pending_sealed = $3, pending_key_id = $4, pending_until = $5
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenant, user, sealed, keyId, until],
    );
    return { secret };
  });
}

export function finishEnrolment(
  database: Database,
  keys: Keys,
  session: Session,
  code: string,
  now: Date,
): Promise<Finished> {
  const { tenant, user } = session;
  return database.withTenant(tenant, async (client) => {
    const row = await held(client, session);
    if (!row?.pending_sealed || row.pending_until! <= now || row.code_tries >= codeTries) return { refused: 'not_started' };
    const secret = open(keys, session, { keyId: row.pending_key_id!, sealed: row.pending_sealed });
    const step = matchingStep(secret, code, now);
    if (step === undefined) {
      await client.query('UPDATE authenticators SET code_tries = code_tries + 1 WHERE tenant_id = $1 AND user_id = $2', [
        tenant,
        user,
      ]);
      await record(client, { tenant, at: now, by: { user }, action: 'refused', reason: 'enrolment_code' });
      return { refused: 'wrong' };
    }
    await client.query(
      `UPDATE authenticators SET sealed = pending_sealed, key_id = pending_key_id, enrolled_at = $3, last_step = $4,
         wrong = 0, wait_until = NULL, pending_sealed = NULL, pending_key_id = NULL, pending_until = NULL
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenant, user, now, step],
    );
    const replaced = row.sealed !== null;
    await record(client, { tenant, at: now, by: { user }, action: replaced ? 'authenticator_replaced' : 'authenticator_enrolled' });
    if (replaced) await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND user_id = $2', [tenant, user]);
    return replaced ? 'replaced' : 'enrolled';
  });
}

type Kept = Pick<Held, 'sealed' | 'key_id' | 'pending_sealed' | 'pending_key_id'> & { tenant_id: string; user_id: string };

export function resealAuthenticators(keys: Keys, { database, tenant, by, now }: Operator): Promise<number> {
  const [first] = keys;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Kept>(
      `SELECT tenant_id, user_id, sealed, key_id, pending_sealed, pending_key_id FROM authenticators
       WHERE tenant_id = $1 AND (key_id <> $2 OR pending_key_id <> $2) ORDER BY user_id FOR UPDATE`,
      [tenant, first.id],
    );
    for (const row of rows) {
      const owner = { tenant: row.tenant_id, user: row.user_id };
      const again = (keyId: string | null, sealed: Buffer | null) =>
        sealed ? seal(keys, owner, open(keys, owner, { keyId: keyId!, sealed })) : { keyId: null, sealed: null };
      const kept = again(row.key_id, row.sealed);
      const pending = again(row.pending_key_id, row.pending_sealed);
      await client.query(
        `UPDATE authenticators SET sealed = $3, key_id = $4, pending_sealed = $5, pending_key_id = $6
         WHERE tenant_id = $1 AND user_id = $2`,
        [owner.tenant, owner.user, kept.sealed, kept.keyId, pending.sealed, pending.keyId],
      );
      await record(client, { tenant, at: now, by: { operator: by }, action: 'authenticator_resealed', subject: owner.user });
    }
    return rows.length;
  });
}

export async function forgetAuthenticator(client: PoolClient, { tenant, by, now }: Operator, user: string): Promise<void> {
  const { rows } = await client.query<{ enrolled: boolean }>(
    'DELETE FROM authenticators WHERE tenant_id = $1 AND user_id = $2 RETURNING sealed IS NOT NULL AS enrolled',
    [tenant, user],
  );
  if (rows[0]?.enrolled) {
    await record(client, { tenant, at: now, by: { operator: by }, action: 'authenticator_removed', subject: user });
  }
}
