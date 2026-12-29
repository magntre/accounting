import type { PoolClient } from 'pg';
import type { BankLine } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { pageOf, pageSize, type Place } from './pages.ts';

export type ListedLine = Place & {
  amount: string;
  currency: string;
  description: string;
  excluded: string | null;
  held: boolean;
  coding: 'pending' | 'booked' | 'conflicted' | null;
  gone: boolean;
  changed: boolean;
  late: boolean;
  files: number;
};

export function wireLine({ id, date, amount, currency, description, excluded, held, gone, changed, coding, late, files }: ListedLine): BankLine {
  return { id, date, amount: { amount, currency }, description, excluded, held, ...(gone && { gone }), ...(changed && { changed }), coding: coding && { state: coding, ...(late && { late }) }, files };
}

export const current = `NOT EXISTS (SELECT FROM bank_line_versions n
  WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id AND n.number > v.number)`;

export const listed = `bank_line_versions v JOIN bank_lines l ON l.tenant_id = v.tenant_id AND l.id = v.line_id
  JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
  LEFT JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL`;

const datedBeforeTaken = `WITH mine AS (
    SELECT m.line_id AS line, v.account_id AS account, v.currency, v.moved_on AS day, p.created_at AS at
    FROM bank_matches m
    JOIN money_movements v ON v.tenant_id = m.tenant_id AND v.posting_id = m.posting_id
    JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
    WHERE m.tenant_id = $1 AND m.line_id = ANY($2::uuid[]) AND m.released_at IS NULL),
  oldest AS (SELECT account, currency, min(day) AS day FROM mine GROUP BY account, currency),
  moves AS (
    SELECT account, currency, day, false AS taken, line, at FROM mine
    UNION ALL
    SELECT v.account_id, v.currency, v.moved_on, true, NULL, p.created_at
    FROM oldest o
    JOIN money_movements v ON v.tenant_id = $1 AND v.account_id = o.account AND v.currency = o.currency AND v.moved_on > o.day
    JOIN postings p ON p.tenant_id = v.tenant_id AND p.id = v.posting_id
    WHERE v.foreign_amount < 0
      AND p.kind <> 'reversal' AND p.state NOT IN ('refused', 'conflicted')
      AND NOT EXISTS (SELECT FROM postings undone WHERE undone.tenant_id = p.tenant_id
        AND undone.reverses_posting_id = p.id AND undone.state NOT IN ('refused', 'conflicted')))
  SELECT DISTINCT line AS id FROM (
    SELECT line, taken, at,
      min(at) FILTER (WHERE taken) OVER (PARTITION BY account, currency ORDER BY day DESC, taken) AS first_taken
    FROM moves) ordered
  WHERE NOT taken AND first_taken < at`;

export async function markLate<Row extends { id: string }>(client: PoolClient, tenant: string, lines: Row[]) {
  const { rows } = await client.query<{ id: string }>(datedBeforeTaken, [tenant, lines.map(({ id }) => id)]);
  const late = new Set(rows.map(({ id }) => id));
  return lines.map((line) => ({ ...line, late: late.has(line.id) }));
}

const newestFirst = 'v.line_date DESC, l.created_at DESC, coalesce(l.position, l.file_row, 0) DESC, l.id DESC';

export const uncoded = 'm.id IS NULL AND l.excluded_reason IS NULL AND NOT l.held AND l.gone_at IS NULL AND v.line_date >= b.first_date';

export const waiting = 'l.held AND l.gone_at IS NULL AND l.excluded_reason IS NULL AND v.line_date >= b.first_date';

const newest = `JOIN LATERAL (SELECT n.line_date FROM bank_line_versions n WHERE n.tenant_id = l.tenant_id AND n.line_id = l.id
  ORDER BY n.number DESC LIMIT 1) v ON true`;

export async function lineCounts(client: PoolClient, tenant: string, account?: string) {
  const { rows } = await client.query<{ account: string; open: number; held: number; heldLine: string | null }>(
    `SELECT l.bank_account_id AS account,
       count(*) FILTER (WHERE NOT l.held)::int AS open, count(*) FILTER (WHERE l.held)::int AS held,
       (array_agg(l.id ORDER BY ${newestFirst}) FILTER (WHERE l.held))[1] AS "heldLine"
     FROM bank_lines l ${newest}
     JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
     LEFT JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL
     WHERE l.tenant_id = $1 AND ($2::uuid IS NULL OR l.bank_account_id = $2) AND l.removed_at IS NULL
       AND ((${uncoded}) OR (${waiting}))
     GROUP BY l.bank_account_id`,
    [tenant, account ?? null],
  );
  return rows;
}

const columns = `l.id, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description,
  l.excluded_reason AS excluded, l.held, p.state AS coding, l.gone_at IS NOT NULL AS gone,
  EXISTS (SELECT FROM bank_line_versions c WHERE c.tenant_id = m.tenant_id AND c.line_id = m.line_id AND c.number = m.line_version
    AND (c.line_date, c.amount) IS DISTINCT FROM (v.line_date, v.amount)) AS changed,
  (SELECT count(*)::int FROM file_links f WHERE f.tenant_id = l.tenant_id AND f.bank_line_id = l.id AND f.removed_at IS NULL) AS files`;

const posted = 'LEFT JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id';

export async function linesById(database: Database, tenant: string, ids: string[]): Promise<ListedLine[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Omit<ListedLine, 'late'>>(
      `SELECT ${columns} FROM ${listed} ${posted}
       WHERE v.tenant_id = $1 AND l.id = ANY($2::uuid[]) AND ${current} ORDER BY v.line_date, l.created_at, l.id`,
      [tenant, ids],
    );
    return markLate(client, tenant, rows);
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
    const { rows } = await client.query<Omit<ListedLine, 'late'>>(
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
    return { ...pageOf(await markLate(client, tenant, rows)), open: counted?.open ?? null, held: counted?.held ?? null, newer: skipped > 0 };
  });
}
