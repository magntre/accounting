import type { PoolClient } from 'pg';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { pageOf, pageSize, type Place } from './pages.ts';

export type ListedLine = Place & {
  amount: string;
  currency: string;
  description: string;
  excluded: string | null;
  held: boolean;
  coding: 'pending' | 'booked' | 'conflicted' | null;
  files: number;
};

export const current = `NOT EXISTS (SELECT FROM bank_line_versions n
  WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id AND n.number > v.number)`;

export const listed = `bank_line_versions v JOIN bank_lines l ON l.tenant_id = v.tenant_id AND l.id = v.line_id
  JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
  LEFT JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL`;

const newestFirst = 'v.line_date DESC, l.created_at DESC, coalesce(l.position, l.file_row, 0) DESC, l.id DESC';

export const uncoded = 'm.id IS NULL AND l.excluded_reason IS NULL AND NOT l.held AND l.gone_at IS NULL AND v.line_date >= b.first_date';

const waiting = 'l.held AND l.gone_at IS NULL AND l.excluded_reason IS NULL AND v.line_date >= b.first_date';

export async function lineCounts(client: PoolClient, tenant: string, account?: string) {
  const counted = (condition: string, open: number) => `SELECT v.bank_account_id AS account, ${open} AS open FROM ${listed}
    WHERE v.tenant_id = $1 AND ($2::uuid IS NULL OR v.bank_account_id = $2) AND l.removed_at IS NULL AND ${current}
      AND ${condition}`;
  const { rows } = await client.query<{ account: string; open: number; held: number }>(
    `SELECT account, sum(open)::int AS open, sum(1 - open)::int AS held
     FROM (${counted(uncoded, 1)} UNION ALL ${counted(waiting, 0)}) counted GROUP BY account`,
    [tenant, account ?? null],
  );
  return rows;
}

const columns = `l.id, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description,
  l.excluded_reason AS excluded, l.held, p.state AS coding,
  (SELECT count(*)::int FROM file_links f WHERE f.tenant_id = l.tenant_id AND f.bank_line_id = l.id AND f.removed_at IS NULL) AS files`;

const posted = 'LEFT JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id';

export async function linesById(database: Database, tenant: string, ids: string[]): Promise<ListedLine[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<ListedLine>(
      `SELECT ${columns} FROM ${listed} ${posted}
       WHERE v.tenant_id = $1 AND l.id = ANY($2::uuid[]) AND ${current} ORDER BY v.line_date, l.created_at, l.id`,
      [tenant, ids],
    );
    return rows;
  });
}

export async function linePage(
  database: Database,
  tenant: string,
  account: string,
  before: Place | undefined,
  openOnly = false,
  holding?: string,
): Promise<{ lines: ListedLine[]; next: string | null; open: number | null; held: number | null; newer: boolean } | undefined> {
  if (!isUuid(account) || (holding !== undefined && !isUuid(holding))) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT FROM bank_accounts WHERE tenant_id = $1 AND id = $2', [tenant, account]);
    if (!found.rows.length) return undefined;
    const inList = `v.tenant_id = $1 AND v.bank_account_id = $2 AND l.removed_at IS NULL
         AND ${current}`;
    let skipped = 0;
    if (holding !== undefined) {
      const placed = await client.query<{ above: number }>(
        `SELECT above FROM (
           SELECT l.id, (row_number() OVER (ORDER BY ${newestFirst}) - 1)::int AS above
           FROM ${listed} WHERE ${inList} AND (NOT $4 OR (${uncoded}) OR (${waiting}))
         ) placed WHERE id = $3`,
        [tenant, account, holding, openOnly],
      );
      if (!placed.rows.length) return undefined;
      skipped = placed.rows[0].above - (placed.rows[0].above % pageSize);
    }
    const { rows } = await client.query<ListedLine>(
      `SELECT ${columns}
       FROM ${listed} ${posted}
       WHERE ${inList}
         AND (NOT $6 OR (${uncoded}) OR (${waiting}))
         AND v.line_date <= coalesce($3::date, 'infinity')
         AND ($3::date IS NULL OR (v.line_date, l.created_at, coalesce(l.position, l.file_row, 0), l.id) <
           (SELECT $3::date, c.created_at, coalesce(c.position, c.file_row, 0), c.id
            FROM bank_lines c WHERE c.tenant_id = $1 AND c.id = $4::uuid))
       ORDER BY ${newestFirst} LIMIT $5 OFFSET $7`,
      [tenant, account, before?.date ?? null, before?.id ?? null, pageSize + 1, openOnly, skipped],
    );
    const counted = !openOnly || before ? undefined : (await lineCounts(client, tenant, account))[0] ?? { open: 0, held: 0 };
    return { ...pageOf(rows), open: counted?.open ?? null, held: counted?.held ?? null, newer: skipped > 0 };
  });
}
