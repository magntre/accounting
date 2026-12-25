import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { heldDays } from './duplicates.ts';
import {
  refusedBalance,
  refusedFeed,
  refusedLine,
  sortPull,
  type Counts,
  type FeedRefusal,
  type Kept,
  type Pull,
  type Sorting,
} from './feed.ts';
import { lockBankAccount } from './lines.ts';
import { positionIn } from './statement.ts';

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
  const foreign = [...pull.lines, ...(pull.pending ?? [])].find((line) => line.currency !== account.currency);
  if (foreign) return refusedLine('FAILED_PRECONDITION', 'CURRENCY_MISMATCH', foreign.row, 'currency');
  if (pull.balance && pull.balance.currency !== account.currency) {
    return refusedBalance('FAILED_PRECONDITION', 'CURRENCY_MISMATCH', 'currency');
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

export const fileOnly = `l.file_row IS NOT NULL AND NOT EXISTS (SELECT FROM bank_line_ids i
         WHERE i.tenant_id = $1 AND i.bank_account_id = $2 AND i.line_id = l.id) AS "fileOnly"`;

async function keptLines(client: PoolClient, { tenant, sub }: Caller, pull: Pull, ids: string[]): Promise<Kept[]> {
  const { rows } = await client.query<Omit<Kept, 'amount'> & { amount: string }>(
    `SELECT l.id AS line, v.number AS version, v.line_date::text AS date, v.amount::text AS amount, v.description,
       l.held, l.gone_at IS NOT NULL AS gone,
       EXISTS (SELECT FROM bank_line_ids i
         WHERE i.tenant_id = $1 AND i.bank_account_id = $2 AND i.line_id = l.id AND i.feed = $3) AS own,
       EXISTS (SELECT FROM bank_matches m
         WHERE m.tenant_id = $1 AND m.line_id = l.id AND m.released_at IS NULL) AS matched,
       ${fileOnly}
     FROM bank_lines l
     JOIN LATERAL (SELECT * FROM bank_line_versions v WHERE v.tenant_id = l.tenant_id AND v.line_id = l.id
       ORDER BY v.number DESC LIMIT 1) v ON true
     WHERE l.tenant_id = $1 AND l.bank_account_id = $2 AND l.removed_at IS NULL
       AND l.id IN (
         SELECT line_id FROM bank_line_versions
           WHERE tenant_id = $1 AND bank_account_id = $2 AND line_date BETWEEN $5::date - $7::int AND $6::date + $7::int
         UNION ALL SELECT unnest($4::uuid[])
         UNION ALL SELECT g.id FROM bank_lines g
           JOIN bank_matches c ON c.tenant_id = g.tenant_id AND c.line_id = g.id AND c.released_at IS NULL
           WHERE g.tenant_id = $1 AND g.bank_account_id = $2 AND g.gone_at IS NOT NULL
         UNION ALL SELECT s.line_id FROM bank_lines h
           JOIN bank_line_versions w ON w.tenant_id = h.tenant_id AND w.line_id = h.id
           JOIN bank_line_versions s ON s.tenant_id = w.tenant_id AND s.bank_account_id = w.bank_account_id
             AND s.amount = w.amount AND s.line_date BETWEEN w.line_date - $7::int AND w.line_date + $7::int
           WHERE h.tenant_id = $1 AND h.bank_account_id = $2 AND h.held AND h.removed_at IS NULL)
     ORDER BY v.line_date, l.id`,
    [tenant, pull.account, sub, ids, pull.from, pull.to, heldDays],
  );
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
}

async function mark(client: PoolClient, { tenant }: Caller, { account }: Pull, currency: string, sorting: Sorting) {
  const { versions, gone, back } = sorting;
  if (versions.length) {
    await client.query(
      `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
       SELECT $1, line, $2, number, line_date, amount, $3, description
       FROM unnest($4::uuid[], $5::int[], $6::date[], $7::bigint[], $8::text[])
         AS g (line, number, line_date, amount, description)`,
      [
        tenant,
        account,
        currency,
        versions.map((one) => one.line),
        versions.map((one) => one.number),
        versions.map((one) => one.date),
        versions.map((one) => String(one.amount)),
        versions.map((one) => one.description),
      ],
    );
  }
  if (!gone.length && !back.length) return;
  await client.query(
    `UPDATE bank_lines SET gone_at = CASE WHEN id = ANY($3) THEN now() END
     WHERE tenant_id = $1 AND id = ANY($2)`,
    [tenant, [...gone, ...back], gone],
  );
}

async function write(client: PoolClient, { tenant, sub }: Caller, { account, lines }: Pull, currency: string, { add, aliases }: Sorting) {
  const position = positionIn(lines);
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
         SELECT * FROM unnest($4::uuid[], $5::date[], $6::bigint[], $7::text[], $8::boolean[], $10::int[])
           AS g (id, line_date, amount, description, held, position)
       ), added AS (
         INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, held, position)
         SELECT $1, id, $2, $3, held, position FROM given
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
        added.map(position),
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

async function show(client: PoolClient, { tenant }: Caller, { account, pending, balance }: Pull) {
  if (pending) {
    await client.query('DELETE FROM bank_pending WHERE tenant_id = $1 AND bank_account_id = $2', [tenant, account]);
    await client.query(
      `INSERT INTO bank_pending (tenant_id, bank_account_id, number, line_date, amount, description)
       SELECT $1, $2, * FROM unnest($3::int[], $4::date[], $5::bigint[], $6::text[])`,
      [
        tenant,
        account,
        pending.map((line) => line.row),
        pending.map((line) => line.date),
        pending.map((line) => String(line.amount)),
        pending.map((line) => line.description),
      ],
    );
  }
  if (!balance) return;
  await client.query(
    `UPDATE bank_feeds SET balance = $3, balance_at = $4
     WHERE tenant_id = $1 AND bank_account_id = $2 AND (balance_at IS NULL OR balance_at <= $4)`,
    [tenant, account, String(balance.amount), balance.at],
  );
}

export async function importPull(database: Database, caller: Caller, pull: Pull): Promise<Counts | FeedRefusal> {
  const { tenant, sub } = caller;
  if (!isUuid(tenant) || !isUuid(pull.account)) return noAccount();
  return database.withTenant(tenant, async (client) => {
    const account = await lockedAccount(client, tenant, pull.account);
    const refusal = refusedByAccount(pull, account, sub);
    if (refusal) return refusal;
    const ids = await knownIds(client, caller, pull);
    const stored = { ids, lines: await keptLines(client, caller, pull, [...ids.values()]) };
    const sorting = sortPull(pull, stored, account!.firstDate);
    await write(client, caller, pull, account!.currency, sorting);
    await mark(client, caller, pull, account!.currency, sorting);
    await show(client, caller, pull);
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
         pulled_at = CASE WHEN excluded.subject IS NULL THEN NULL ELSE bank_feeds.pulled_at END,
         balance = CASE WHEN excluded.subject IS NULL THEN NULL ELSE bank_feeds.balance END,
         balance_at = CASE WHEN excluded.subject IS NULL THEN NULL ELSE bank_feeds.balance_at END`,
      [tenant, account, sub],
    );
    if (sub === null) {
      await client.query('DELETE FROM bank_pending WHERE tenant_id = $1 AND bank_account_id = $2', [tenant, account]);
    }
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
