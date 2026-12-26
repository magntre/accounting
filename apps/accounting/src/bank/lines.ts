import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import type { BankAccount } from './accounts.ts';
import { classify, heldDays, type Stored, type Verdict } from './duplicates.ts';
import { positionIn, type Line } from './statement.ts';
import { markLate } from './views.ts';

export type Sorted = Line & { verdict: Verdict; chosen: boolean };
export type Imported = { lines: Sorted[]; upload?: string };
export type Upload = { file: Uint8Array; lines: Line[]; add: number[]; save: boolean; by: Actor };
export type StoredLine = {
  id: string;
  upload: string;
  date: string;
  amount: bigint;
  description: string;
  excluded: string | null;
  held: boolean;
  gone: boolean;
  changed: boolean;
  coded: string | null;
  late: boolean;
};

const current = `bank_lines l
  JOIN LATERAL (SELECT * FROM bank_line_versions v WHERE v.tenant_id = l.tenant_id AND v.line_id = l.id
    ORDER BY v.number DESC LIMIT 1) v ON true`;

export async function lockBankAccount(client: PoolClient, tenant: string, id: string): Promise<void> {
  await client.query('SELECT FROM bank_accounts WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, id]);
}

async function candidates(client: PoolClient, tenant: string, account: string, lines: Line[], sha256: Buffer): Promise<Stored[]> {
  const dates = lines.map((line) => line.date).sort();
  const { rows } = await client.query<Omit<Stored, 'amount'> & { amount: string }>(
    `SELECT l.id AS line, v.line_date::text AS date, v.amount::text AS amount, v.description,
       CASE WHEN v.number > 1 THEN 'feed' ELSE u.source END AS source,
       CASE WHEN l.file_sha256 = $5 AND v.number = 1 THEN l.file_row END AS "fileRow",
       (u.source = 'feed' OR v.number > 1) AND (l.gone_at IS NULL OR EXISTS (SELECT FROM bank_matches m
         WHERE m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL)) AS twin
     FROM bank_lines l JOIN bank_uploads u ON u.tenant_id = l.tenant_id AND u.id = l.upload_id
     JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id AND (
       u.source = 'file' AND v.number = 1
       OR v.number = (SELECT max(n.number) FROM bank_line_versions n WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id)
         AND (u.source = 'feed' OR EXISTS (SELECT FROM bank_line_versions f
           WHERE f.tenant_id = v.tenant_id AND f.line_id = v.line_id AND f.number = 1
             AND (f.line_date, f.amount) IS DISTINCT FROM (v.line_date, v.amount))))
     WHERE l.tenant_id = $1 AND l.removed_at IS NULL
       AND (v.line_date BETWEEN $3::date - $6::int AND $4::date + $6::int OR l.file_sha256 = $5)
       AND l.id IN (
         SELECT line_id FROM bank_line_versions
           WHERE tenant_id = $1 AND bank_account_id = $2 AND line_date BETWEEN $3::date - $6::int AND $4::date + $6::int
         UNION ALL
         SELECT id FROM bank_lines
           WHERE tenant_id = $1 AND bank_account_id = $2 AND file_sha256 = $5 AND removed_at IS NULL)`,
    [tenant, account, dates[0], dates.at(-1), sha256, heldDays],
  );
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
}

export async function importStatement(
  database: Database,
  tenant: string,
  account: BankAccount,
  { file, lines, add, save, by }: Upload,
): Promise<Imported | Refused> {
  const hash = createHash('sha256').update(file).digest();
  return database.withTenant(tenant, async (client) => {
    if (save) await lockBankAccount(client, tenant, account.id);
    const verdicts = classify(lines, await candidates(client, tenant, account.id, lines, hash), 'file');
    const sorted = lines.map((line, index) => {
      const verdict = verdicts[index];
      return { ...line, verdict, chosen: verdict === 'new' || (verdict !== 'stored' && add.includes(line.row)) };
    });
    const addable = new Set(sorted.filter(({ verdict }) => verdict !== 'new').map(({ row }) => row));
    const wrong = add.filter((row) => !addable.has(row));
    if (wrong.length) {
      const message = 'only a row shown as known, possible or stored can be named to be added';
      return refused(...wrong.map((row) => ({ code: 'bad_add', row, message })));
    }
    const chosen = sorted.filter((line) => line.chosen);
    if (!save || !chosen.length) return { lines: sorted };
    const upload = randomUUID();
    await client.query(
      `INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256) VALUES ($1, $2, $3, 'file', $4)`,
      [tenant, upload, account.id, hash],
    );
    await client.query(
      `WITH given AS (
         SELECT gen_random_uuid() AS id, g.* FROM unnest($5::int[], $6::date[], $7::bigint[], $8::text[], $10::int[])
           AS g (file_row, line_date, amount, description, position)
       ), added AS (
         INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, file_row, file_sha256, position)
         SELECT $1, id, $2, $3, file_row, $4, position FROM given
       )
       INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
       SELECT $1, id, $2, 1, line_date, amount, $9, description FROM given`,
      [
        tenant,
        account.id,
        upload,
        hash,
        chosen.map((line) => line.row),
        chosen.map((line) => line.date),
        chosen.map((line) => String(line.amount)),
        chosen.map((line) => line.description),
        account.currency,
        chosen.map(positionIn(lines)),
      ],
    );
    await record(client, { tenant, at: new Date(), by, action: 'file_imported', subject: upload });
    return { lines: sorted, upload };
  });
}

export async function storedLines(database: Database, tenant: string, account: string): Promise<StoredLine[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Omit<StoredLine, 'amount' | 'late'> & { amount: string }>(
      `SELECT l.id, l.upload_id AS upload, v.line_date::text AS date, v.amount::text AS amount, v.description,
         l.excluded_reason AS excluded, l.held, l.gone_at IS NOT NULL AS gone,
         EXISTS (SELECT FROM bank_matches m JOIN bank_line_versions c
             ON c.tenant_id = m.tenant_id AND c.line_id = m.line_id AND c.number = m.line_version
           WHERE m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL
             AND (c.line_date, c.amount) IS DISTINCT FROM (v.line_date, v.amount)) AS changed,
         (SELECT p.external_id || ' ' || p.state FROM bank_matches m
            JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
            WHERE m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL) AS coded
       FROM ${current} WHERE l.tenant_id = $1 AND l.bank_account_id = $2 AND l.removed_at IS NULL
       ORDER BY v.line_date, l.created_at, coalesce(l.position, l.file_row, 0), l.id`,
      [tenant, account],
    );
    return markLate(client, tenant, rows.map((row) => ({ ...row, amount: BigInt(row.amount) })));
  });
}

export async function removeUpload(database: Database, tenant: string, upload: string, by: Actor): Promise<number | Refused> {
  const unknown = refused({ code: 'no_upload', message: 'there is no such upload of a file, or it is removed already' });
  if (!isUuid(upload)) return unknown;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query<{ account: string }>(
      "SELECT bank_account_id AS account FROM bank_uploads WHERE tenant_id = $1 AND id = $2 AND source = 'file'",
      [tenant, upload],
    );
    if (!found.rows.length) return unknown;
    await lockBankAccount(client, tenant, found.rows[0].account);
    const coded = await client.query(
      `SELECT FROM bank_lines l JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.line_id = l.id
       WHERE l.tenant_id = $1 AND l.upload_id = $2 AND m.released_at IS NULL LIMIT 1`,
      [tenant, upload],
    );
    if (coded.rows.length) return refused({ code: 'coded', message: 'the upload has coded lines: undo them first' });
    const fed = await client.query(
      `SELECT FROM bank_lines l JOIN bank_line_ids i
         ON i.tenant_id = l.tenant_id AND i.bank_account_id = l.bank_account_id AND i.line_id = l.id
       WHERE l.tenant_id = $1 AND l.upload_id = $2 LIMIT 1`,
      [tenant, upload],
    );
    if (fed.rows.length) {
      return refused({ code: 'feed_line', message: 'the upload has lines a feed sends too: exclude the lines instead' });
    }
    const marked = await client.query(
      'UPDATE bank_uploads SET removed_at = now() WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL',
      [tenant, upload],
    );
    if (!marked.rowCount) return unknown;
    const lines = await client.query(
      'UPDATE bank_lines SET removed_at = now() WHERE tenant_id = $1 AND upload_id = $2 AND removed_at IS NULL',
      [tenant, upload],
    );
    await record(client, { tenant, at: new Date(), by, action: 'upload_removed', subject: upload });
    return lines.rowCount ?? 0;
  });
}

export async function markLine(
  database: Database,
  tenant: string,
  line: string,
  reason: string | null,
  by: Actor,
): Promise<Refused | undefined> {
  const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });
  if (reason !== null && !/^\P{Cc}{1,200}$/u.test(reason)) {
    return refused({ code: 'reason', message: 'a reason is 1 to 200 characters' });
  }
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query<{ account: string }>(
      'SELECT bank_account_id AS account FROM bank_lines WHERE tenant_id = $1 AND id = $2',
      [tenant, line],
    );
    if (!found.rows.length) return unknown;
    await lockBankAccount(client, tenant, found.rows[0].account);
    if (reason !== null) {
      const coded = await client.query(
        'SELECT FROM bank_matches WHERE tenant_id = $1 AND line_id = $2 AND released_at IS NULL',
        [tenant, line],
      );
      if (coded.rows.length) return refused({ code: 'coded', message: 'the line is coded: undo it first' });
    }
    const marked = await client.query(
      'UPDATE bank_lines SET excluded_reason = $3 WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL',
      [tenant, line, reason],
    );
    if (!marked.rowCount) return unknown;
    const action = reason === null ? 'line_included' : 'line_excluded';
    await record(client, { tenant, at: new Date(), by, action, subject: line });
    return undefined;
  });
}
