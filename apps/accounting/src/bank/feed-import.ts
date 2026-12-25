import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Stored } from './duplicates.ts';
import { refusedFeed, refusedLine, sortPull, type Counts, type FeedRefusal, type Pull, type Sorting } from './feed.ts';
import { lockBankAccount } from './lines.ts';

type Account = { currency: string; firstDate: string; subject: string | null; pulledAt: Date | null };
type Caller = { tenant: string; sub: string };

const noAccount = () => refusedFeed('NOT_FOUND', 'UNKNOWN_ACCOUNT', 'there is no such bank account');
const precondition = (reason: string, message: string) => refusedFeed('FAILED_PRECONDITION', reason, message);

async function lockedAccount(client: PoolClient, tenant: string, id: string): Promise<Account | undefined> {
  await lockBankAccount(client, tenant, id);
  const { rows } = await client.query<Account>(
    `SELECT x.currency, x.first_date::text AS "firstDate", f.subject, f.pulled_at AS "pulledAt"
     FROM bank_accounts x LEFT JOIN bank_feeds f ON f.tenant_id = x.tenant_id AND f.bank_account_id = x.id
     WHERE x.tenant_id = $1 AND x.id = $2`,
    [tenant, id],
  );
  return rows[0];
}

export function refusedByAccount(pull: Pull, account: Account | undefined, caller: string): FeedRefusal | undefined {
  if (!account) return noAccount();
  if (account.subject !== caller) return precondition('NOT_BOUND', 'this feed is not bound to the bank account');
  const foreign = pull.lines.find((line) => line.currency !== account.currency);
  if (foreign) {
    return refusedLine('FAILED_PRECONDITION', 'CURRENCY_MISMATCH', foreign.row, 'currency');
  }
  if (account.pulledAt && pull.pulledAt < account.pulledAt) {
    return precondition('STALE_PULL', 'a later pull has been applied');
  }
  return undefined;
}

async function knownIds(client: PoolClient, { tenant, sub }: Caller, { account, lines }: Pull): Promise<Map<string, string>> {
  const { rows } = await client.query<{ id: string; line: string }>(
    `SELECT external_id AS id, line_id AS line FROM bank_line_ids
     WHERE tenant_id = $1 AND bank_account_id = $2 AND feed = $3 AND external_id = ANY($4)`,
    [tenant, account, sub, lines.flatMap((line) => [line.id, ...(line.previous === undefined ? [] : [line.previous])])],
  );
  return new Map(rows.map(({ id, line }) => [id, line]));
}

async function candidates(client: PoolClient, { tenant, sub }: Caller, { account, lines }: Pull): Promise<Stored[]> {
  const { rows } = await client.query<{ date: string; amount: string; description: string }>(
    `WITH lines AS (
       SELECT l.id, l.held, v.line_date, v.amount, v.description, EXISTS (SELECT FROM bank_line_ids i
         WHERE i.tenant_id = $1 AND i.bank_account_id = $2 AND i.line_id = l.id AND i.feed = $4) AS own
       FROM bank_line_versions v
       JOIN bank_lines l ON l.tenant_id = v.tenant_id AND l.id = v.line_id AND l.removed_at IS NULL
       WHERE v.tenant_id = $1 AND v.bank_account_id = $2 AND v.line_date = ANY($3::date[])
         AND v.number = (SELECT max(n.number) FROM bank_line_versions n
           WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id)
     ), taken AS (
       SELECT line_date, amount, count(*) AS held FROM lines WHERE held AND own GROUP BY line_date, amount
     ), free AS (
       SELECT line_date, amount, description, row_number() OVER (PARTITION BY line_date, amount ORDER BY id) AS place
       FROM lines WHERE NOT held AND NOT own
     )
     SELECT f.line_date::text AS date, f.amount::text AS amount, f.description
     FROM free f LEFT JOIN taken t USING (line_date, amount) WHERE f.place > coalesce(t.held, 0)`,
    [tenant, account, lines.map((line) => line.date), sub],
  );
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount), source: 'file', fileRow: null }));
}

async function write(client: PoolClient, { tenant, sub }: Caller, { account }: Pull, currency: string, { add, aliases }: Sorting) {
  const added = add.map((line) => ({ ...line, key: randomUUID() }));
  if (added.length) {
    const upload = randomUUID();
    await client.query(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source) VALUES ($1, $2, $3, 'feed')`, [
      tenant,
      upload,
      account,
    ]);
    await client.query(
      `WITH given AS (
         SELECT * FROM unnest($4::uuid[], $5::date[], $6::bigint[], $7::text[], $8::boolean[])
           AS g (id, line_date, amount, description, held)
       ), added AS (
         INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, held)
         SELECT $1, id, $2, $3, held FROM given
       )
       INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
       SELECT $1, id, $2, 1, line_date, amount, $9, description FROM given`,
      [
        tenant,
        account,
        upload,
        added.map((line) => line.key),
        added.map((line) => line.date),
        added.map((line) => String(line.amount)),
        added.map((line) => line.description),
        added.map((line) => line.held),
        currency,
      ],
    );
  }
  const ids = [...aliases, ...added.map(({ id, key }) => ({ id, line: key }))];
  if (!ids.length) return;
  await client.query(
    `INSERT INTO bank_line_ids (tenant_id, bank_account_id, feed, external_id, line_id)
     SELECT $1, $2, $3, * FROM unnest($4::text[], $5::uuid[])`,
    [tenant, account, sub, ids.map(({ id }) => id), ids.map(({ line }) => line)],
  );
}

export async function importPull(database: Database, caller: Caller, pull: Pull): Promise<Counts | FeedRefusal> {
  const { tenant, sub } = caller;
  if (!isUuid(tenant) || !isUuid(pull.account)) return noAccount();
  return database.withTenant(tenant, async (client) => {
    const account = await lockedAccount(client, tenant, pull.account);
    const refusal = refusedByAccount(pull, account, sub);
    if (refusal) return refusal;
    const stored = {
      ids: await knownIds(client, caller, pull),
      candidates: await candidates(client, caller, pull),
    };
    const sorting = sortPull(pull.lines, stored, account!.firstDate);
    await write(client, caller, pull, account!.currency, sorting);
    await client.query(
      'UPDATE bank_feeds SET pulled_at = $3 WHERE tenant_id = $1 AND bank_account_id = $2 AND pulled_at IS DISTINCT FROM $3',
      [tenant, pull.account, pull.pulledAt],
    );
    return sorting.counts;
  });
}

export async function bindFeed(
  database: Database,
  tenant: string,
  account: string,
  sub: string | null,
  by: string,
): Promise<Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    const found = await lockedAccount(client, tenant, account);
    if (sub !== null && found?.subject && found.subject !== sub) {
      return refused({ code: 'feed_bound', message: 'another feed is bound to the account: unbind it first' });
    }
    await client.query(
      `INSERT INTO bank_feeds (tenant_id, bank_account_id, subject) VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, bank_account_id) DO UPDATE SET subject = excluded.subject,
         pulled_at = CASE WHEN excluded.subject IS NULL THEN NULL ELSE bank_feeds.pulled_at END`,
      [tenant, account, sub],
    );
    await record(client, {
      tenant,
      at: new Date(),
      by: { operator: by },
      action: sub === null ? 'feed_unbound' : 'feed_bound',
      subject: account,
    });
    return undefined;
  });
}
