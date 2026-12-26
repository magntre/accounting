import type { PoolClient } from 'pg';
import type { BooksCloses, BooksClosePlan, BooksCloseRefusal } from '../../../../libs/api/src/routes.ts';
import { listed, current } from '../bank/views.ts';
import type { Database } from '../database/database.ts';
import { dayAfter, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { counts } from '../tax/filed.ts';
import { periodHolding } from '../tax/return-preview.ts';
import { registration } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { closedThrough } from './closes.ts';
import { lockPostings } from './opening-balances.ts';

export type Change = { through: string; user: string; now: Date };

type Done = { closedThrough: string } | Refused<BooksCloseRefusal>;

const most = 100;

async function booksToday(client: PoolClient, tenant: string, now: Date): Promise<string> {
  const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  return today(rows[0]!.zone, now);
}

async function pendingThrough(client: PoolClient, tenant: string, through: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM postings WHERE tenant_id = $1 AND state = 'pending' AND posting_date <= $2`,
    [tenant, through],
  );
  return rows[0]!.count;
}

async function filedEnds(client: PoolClient, tenant: string) {
  const found = await registration(client, tenant);
  if ('refused' in found || found.id === undefined) return undefined;
  const { rows } = await client.query<{ end: string }>(
    `SELECT DISTINCT r.period_end::text AS "end" FROM tax_returns r
     WHERE r.tenant_id = $1 AND r.registration_id = $2 AND ${counts('r')}`,
    [tenant, found.id],
  );
  return { found, ends: new Set(rows.map(({ end }) => end)) };
}

async function unfiledThrough(client: PoolClient, tenant: string, through: string) {
  const filed = await filedEnds(client, tenant);
  const periods: { start: string; end: string }[] = [];
  if (!filed) return periods;
  let period = periodHolding(filed.found, filed.found.history[0]!.startsOn);
  while (!('refused' in period) && period.end <= through) {
    if (!filed.ends.has(period.end)) periods.push({ start: period.start, end: period.end });
    period = periodHolding(filed.found, dayAfter(period.end));
  }
  return periods;
}

async function uncodedThrough(client: PoolClient, tenant: string, through: string) {
  const { rows } = await client.query<BooksClosePlan['lines'][number] & { total: number }>(
    `SELECT l.id, b.id AS "bankAccount", v.line_date::text AS date, v.amount::text AS amount, v.currency,
       v.description, count(*) OVER ()::int AS total
     FROM ${listed}
     WHERE v.tenant_id = $1 AND ${current} AND m.id IS NULL AND l.excluded_reason IS NULL AND l.removed_at IS NULL
       AND l.gone_at IS NULL AND v.line_date >= b.first_date AND v.line_date <= $2
     ORDER BY v.line_date, l.id LIMIT $3`,
    [tenant, through, most],
  );
  return { total: rows[0]?.total ?? 0, lines: rows.map(({ total, ...line }) => line) };
}

async function draftsThrough(client: PoolClient, tenant: string, through: string) {
  const { rows } = await client.query<BooksClosePlan['drafts'][number] & { total: number }>(
    `SELECT id, supplier, number, bill_date::text AS date, count(*) OVER ()::int AS total FROM bill_drafts
     WHERE tenant_id = $1 AND discarded_at IS NULL AND approved_at IS NULL AND bill_date <= $2
     ORDER BY bill_date, id LIMIT $3`,
    [tenant, through, most],
  );
  return { total: rows[0]?.total ?? 0, drafts: rows.map(({ total, ...draft }) => draft) };
}

const notPast = () => refused({ code: 'close_not_past', message: 'only a day that is over can be closed' });

export function closePlan(
  database: Database,
  tenant: string,
  through: string,
  now: Date,
): Promise<BooksClosePlan | Refused<BooksCloseRefusal>> {
  return database.withTenant(tenant, async (client) => {
    if (through >= (await booksToday(client, tenant, now))) return notPast();
    const uncoded = await uncodedThrough(client, tenant, through);
    const drafted = await draftsThrough(client, tenant, through);
    return {
      pending: await pendingThrough(client, tenant, through),
      lines: uncoded.lines,
      lineCount: uncoded.total,
      drafts: drafted.drafts,
      draftCount: drafted.total,
      unfiled: await unfiledThrough(client, tenant, through),
    };
  });
}

export function booksCloses(database: Database, tenant: string, now: Date): Promise<BooksCloses> {
  return database.withTenant(tenant, async (client) => {
    const through = await closedThrough(client, tenant);
    const day = await booksToday(client, tenant, now);
    const filed = await filedEnds(client, tenant);
    const offered = [...(filed?.ends ?? [])].filter((end) => end > through && end < day).sort().at(-1);
    const { rows } = await client.query<{ from: string | null; to: string | null; by: string; at: Date }>(
      `SELECT c.from_date::text AS "from", c.to_date::text AS "to", u.name AS "by", c.created_at AS at
       FROM book_closes c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
       WHERE c.tenant_id = $1 ORDER BY c.seq DESC LIMIT $2`,
      [tenant, most],
    );
    return {
      closedThrough: through || null,
      offer: offered ?? null,
      history: rows.map(({ at, ...change }) => ({ ...change, at: at.toISOString() })),
    };
  });
}

async function write(client: PoolClient, tenant: string, from: string, change: Change, action: 'books_closed' | 'books_reopened') {
  await client.query(
    `INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id)
     SELECT $1, coalesce(max(seq), 0) + 1, $2, $3, $4 FROM book_closes WHERE tenant_id = $1`,
    [tenant, from || null, change.through || null, change.user],
  );
  await record(client, { tenant, at: change.now, by: { user: change.user }, action });
}

export function closeBooks(database: Database, tenant: string, change: Change): Promise<Done> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const from = await closedThrough(client, tenant);
    const done = { closedThrough: change.through };
    if (change.through === from) return done;
    if (change.through < from) {
      return refused({ code: 'close_not_later', message: 'the books are already closed past this date: reopen them instead', value: from });
    }
    if (change.through >= (await booksToday(client, tenant, change.now))) {
      return notPast();
    }
    const pending = await pendingThrough(client, tenant, change.through);
    if (pending) {
      return refused({ code: 'close_pending', message: 'bookings dated on or before this date still wait for the ledger', value: String(pending) });
    }
    await write(client, tenant, from, change, 'books_closed');
    return done;
  });
}

export function reopenBooks(database: Database, tenant: string, change: Change): Promise<Done> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const from = await closedThrough(client, tenant);
    const done = { closedThrough: change.through };
    if (change.through === from) return done;
    if (change.through > from) {
      return refused({ code: 'close_not_earlier', message: 'the books are not closed this far', value: from || undefined });
    }
    await write(client, tenant, from, change, 'books_reopened');
    return done;
  });
}
