import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { TaxReturnRecord, TaxReturns } from '../../../../libs/api/src/routes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Day, Period } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { unsettledTo } from '../reports/reports.ts';
import { record, type Actor } from '../users/events.ts';
import { filedReturns, nextToFile } from './filed.ts';
import { periodHolding, previewReturn } from './return-preview.ts';
import { duesWithin } from './returns.ts';
import { registration, type Registration } from './settings.ts';

export type Recorder = { by: Actor; now: Date };

type Facts = { period: Period; next: Period; today: Day; waiting: number };

export function judgePeriod({ period, next, today, waiting }: Facts): Refused | undefined {
  if (period.end >= today) return refused({ code: 'period_open', message: 'the period has not ended' });
  if (period.end < next.end) return refused({ code: 'filed', message: 'a return for this period is already recorded' });
  if (period.end > next.end) {
    return refused({ code: 'earlier_period', message: `the return for the period ending ${next.end} is recorded first` });
  }
  if (waiting) return refused({ code: 'unsettled', message: 'a posting of this period is not booked in the ledger' });
}

async function facts(client: PoolClient, tenant: string, found: Registration, period: Period, now: Date): Promise<Facts | Refused> {
  const next = nextToFile(found, await filedReturns(client, tenant, found));
  if ('refused' in next) return next;
  const { rows } = await client.query<{ zone: string; waiting: number }>(
    `SELECT b.time_zone AS zone,
       (SELECT count(*)::int ${unsettledTo} ) AS waiting
     FROM books b WHERE b.tenant_id = $1`,
    [tenant, period.end],
  );
  const { zone, waiting } = rows[0];
  return { period, next, today: today(zone, now), waiting };
}

async function insertReturn(client: PoolClient, tenant: string, registrationId: string, period: Period): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state)
     VALUES ($1, $2, $3, $4, $5, 'external')`,
    [tenant, id, registrationId, period.start, period.end],
  );
  return id;
}

async function takeDues(client: PoolClient, tenant: string, id: string, dues: string[]) {
  await client.query(
    'INSERT INTO return_items (tenant_id, return_id, due_id) SELECT $1, $2, unnest($3::uuid[])',
    [tenant, id, dues],
  );
}

async function takenByDefault(client: PoolClient, tenant: string, found: Registration, period: Period) {
  const filed = await filedReturns(client, tenant, found);
  const dues = await duesWithin(client, tenant, filed.at(0)?.start ?? period.start, period.end);
  const preview = previewReturn(found, period, dues, filed);
  if ('refused' in preview) return preview;
  const late = preview.late.flatMap(({ items }) => items.filter(({ included }) => !included).map(({ due }) => due));
  const left = new Set([...late, ...preview.unclaimed].map(({ id }) => id));
  return dues.flatMap(({ id }) => (left.has(id) ? [] : [id]));
}

class Rollback extends Error {
  readonly why: Refused;

  constructor(why: Refused) {
    super();
    this.why = why;
  }
}

async function whole<T>(database: Database, tenant: string, work: (client: PoolClient) => Promise<T | Refused>): Promise<T | Refused> {
  try {
    return await database.withTenant(tenant, async (client) => {
      await lockPostings(client, tenant);
      const done = await work(client);
      if (done && typeof done === 'object' && 'refused' in done) throw new Rollback(done);
      return done;
    });
  } catch (error) {
    if (error instanceof Rollback) return error.why;
    throw error;
  }
}

export async function markExternal(database: Database, tenant: string, end: Day, { by, now }: Recorder) {
  return whole(database, tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const period = periodHolding(found, end);
    if ('refused' in period) return period;
    if (period.end !== end) return refused({ code: 'period', message: `no taxable period ends on ${end}` });
    const known = await facts(client, tenant, found, period, now);
    if ('refused' in known) return known;
    const unfit = judgePeriod(known);
    if (unfit) return unfit;
    const taken = await takenByDefault(client, tenant, found, period);
    if ('refused' in taken) return taken;
    const id = await insertReturn(client, tenant, found.id!, period);
    await takeDues(client, tenant, id, taken);
    await record(client, { tenant, at: now, by, action: 'tax_filed', subject: id });
    return { id, taken: taken.length };
  });
}

export async function taxReturns(database: Database, tenant: string): Promise<TaxReturns | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (!found.history.length) return refused({ code: 'not-registered', message: 'not registered for tax' });
    const next = nextToFile(found, await filedReturns(client, tenant, found));
    const { rows } = await client.query<Pick<TaxReturnRecord, 'id' | 'state'> & { start: Day; end: Day }>(
      `SELECT id, period_start::text AS start, period_end::text AS "end", state FROM tax_returns
       WHERE tenant_id = $1 ORDER BY period_end DESC`,
      [tenant],
    );
    return {
      returns: rows.map(({ start, end, ...row }) => ({ ...row, period: { start, end } })),
      next: 'refused' in next ? null : next,
    };
  });
}
