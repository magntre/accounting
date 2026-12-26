import type { PoolClient } from 'pg';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { heldDays } from './duplicates.ts';
import { fileOnly } from './feed-import.ts';
import { mayBeSame, type Kept } from './feed.ts';
import { lockBankAccount } from './lines.ts';

type Waiting = { account: string; feed: string; date: string; amount: string; currency: string; description: string; gone: boolean };

const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });
const notHeld = refused({ code: 'not_held', message: 'the line is not held' });

async function waitingLine(client: PoolClient, tenant: string, line: string, lock: boolean): Promise<Waiting | Refused> {
  const found = await client.query<{ account: string }>(
    'SELECT bank_account_id AS account FROM bank_lines WHERE tenant_id = $1 AND id = $2',
    [tenant, line],
  );
  if (!found.rows.length) return unknown;
  if (lock) await lockBankAccount(client, tenant, found.rows[0].account);
  const joined = await client.query('SELECT FROM bank_lines WHERE tenant_id = $1 AND id = $2 AND same_as IS NOT NULL', [tenant, line]);
  if (joined.rows.length) return notHeld;
  const { rows } = await client.query<Waiting & { held: boolean }>(
    `SELECT l.bank_account_id AS account, l.held, l.gone_at IS NOT NULL AS gone, v.line_date::text AS date,
       v.amount::text AS amount, v.currency, v.description,
       (SELECT i.feed FROM bank_line_ids i
         WHERE i.tenant_id = l.tenant_id AND i.bank_account_id = l.bank_account_id AND i.line_id = l.id LIMIT 1) AS feed
     FROM bank_lines l JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id
     WHERE l.tenant_id = $1 AND l.id = $2 AND l.removed_at IS NULL ORDER BY v.number DESC LIMIT 1`,
    [tenant, line],
  );
  const [waiting] = rows;
  if (!waiting) return unknown;
  if (!waiting.held) return notHeld;
  if (waiting.gone) return refused({ code: 'gone', message: 'the line is gone at the bank' });
  return waiting;
}

async function keptLines(client: PoolClient, tenant: string, { account, feed, date, amount }: Waiting, line?: string): Promise<Kept[]> {
  const { rows } = await client.query<Omit<Kept, 'amount'> & { amount: string }>(
    `SELECT l.id AS line, v.number AS version, v.line_date::text AS date, v.amount::text AS amount, v.description,
       l.held, l.gone_at IS NOT NULL AS gone,
       EXISTS (SELECT FROM bank_line_ids i
         WHERE i.tenant_id = $1 AND i.bank_account_id = $2 AND i.line_id = l.id AND i.feed = $3) AS own,
       EXISTS (SELECT FROM bank_matches m
         WHERE m.tenant_id = $1 AND m.line_id = l.id AND m.released_at IS NULL) AS matched,
       ${fileOnly}
     FROM bank_lines l JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id
     WHERE l.tenant_id = $1 AND l.bank_account_id = $2 AND ($4::uuid IS NULL OR l.id = $4) AND l.removed_at IS NULL
       AND v.amount = $5 AND v.line_date BETWEEN $6::date - $7::int AND $6::date + $7::int AND NOT EXISTS (SELECT FROM bank_line_versions n
         WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id AND n.number > v.number)
     ORDER BY abs(v.line_date - $6::date), v.line_date, l.created_at, l.id`,
    [tenant, account, feed, line ?? null, amount, date, heldDays],
  );
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
}

async function join(client: PoolClient, tenant: string, line: string, waiting: Waiting, kept: Kept) {
  await client.query('UPDATE bank_line_ids SET line_id = $4 WHERE tenant_id = $1 AND bank_account_id = $2 AND line_id = $3', [
    tenant,
    waiting.account,
    line,
    kept.line,
  ]);
  const { date, amount, currency, description, account } = waiting;
  if (kept.date !== date || kept.amount !== BigInt(amount) || kept.description !== description) {
    await client.query(
      `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, kept.line, account, kept.version + 1, date, amount, currency, description],
    );
  }
  if (kept.gone) {
    await client.query('UPDATE bank_lines SET gone_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, kept.line]);
  }
  await client.query('UPDATE bank_lines SET removed_at = now(), same_as = $3 WHERE tenant_id = $1 AND id = $2', [
    tenant,
    line,
    kept.line,
  ]);
}

const fits = ({ date, amount }: Waiting) => (kept: Kept) => mayBeSame({ date, amount: BigInt(amount) }, kept);

export async function heldCandidates(database: Database, tenant: string, line: string): Promise<string[] | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, async (client) => {
    const waiting = await waitingLine(client, tenant, line, false);
    if ('refused' in waiting) return waiting;
    return (await keptLines(client, tenant, waiting)).filter(fits(waiting)).map((kept) => kept.line);
  });
}

export async function decideHeld(
  database: Database,
  tenant: string,
  line: string,
  same: string | null,
  by: Actor,
): Promise<Refused | undefined> {
  if (!isUuid(line) || (same !== null && !isUuid(same))) return unknown;
  return database.withTenant(tenant, async (client) => {
    const waiting = await waitingLine(client, tenant, line, true);
    if ('refused' in waiting) return waiting;
    if (same === null) {
      await client.query('UPDATE bank_lines SET held = false WHERE tenant_id = $1 AND id = $2', [tenant, line]);
    } else {
      const [kept] = await keptLines(client, tenant, waiting, same);
      if (!kept || !fits(waiting)(kept)) {
        return refused({
          code: 'not_the_same',
          message: 'the held line can be a filed line of its amount: from a file or coded and gone at the bank at most 3 days apart, or from an earlier feed on its date',
        });
      }
      await join(client, tenant, line, waiting, kept);
    }
    const action = same === null ? 'line_different' : 'line_same';
    await record(client, { tenant, at: new Date(), by, action, subject: line });
    return undefined;
  });
}
