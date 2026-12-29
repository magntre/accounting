import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { TaxAmendmentAsked, TaxReturnDecision, TaxReturnUntaken } from '../../../../libs/api/src/routes.ts';
import type { Late } from '../books/first-open-day.ts';
import type { Send } from '../books/submit-opening.ts';
import type { Day, ReturnFigures } from '../countries/tax.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { unsettledTo } from '../reports/reports.ts';
import { record } from '../users/events.ts';
import { latestBoxes } from './filed.ts';
import { judgeRounding, saveRounding, takeDues, whole, type Recorder } from './filing.ts';
import { standing } from './return-preview.ts';
import { duesOf, duesWithin, returnItem, type StoredDue } from './returns.ts';
import { registration, settingsOn, type Registration } from './settings.ts';

export type Version = {
  registrationId: string;
  start: Day;
  end: Day;
  version: number;
  state: string;
  requestedOn: Day | null;
  outcome: string | null;
  withdrawn?: boolean;
};

type Asking = { end: Day; today: Day; requestedOn: Day; open: boolean; waiting: number };

export function judgeRequest({ end, today, requestedOn, open, waiting }: Asking): Refused | undefined {
  if (open) return refused({ code: 'requested', message: 'a request for this period still waits for its outcome' });
  if (requestedOn <= end || requestedOn > today) {
    return refused({ code: 'requested_on', message: 'the date sent is after the period and not in the future' });
  }
  if (waiting) return refused({ code: 'unsettled', message: 'a posting of this period is not booked in the ledger' });
}

function judgeWaiting({ state, outcome }: Version): Refused | undefined {
  if (state !== 'requested') return refused({ code: 'not_requested', message: 'that return is not a request' });
  if (outcome) return refused({ code: 'decided', message: 'the outcome of that request is already recorded' });
}

export function judgeDecision(version: Version, decidedOn: Day, today: Day): Refused | undefined {
  const settled = judgeWaiting(version);
  if (settled) return settled;
  if (decidedOn < version.requestedOn! || decidedOn > today) {
    return refused({ code: 'decided_on', message: 'the date of the outcome is not before the request or in the future' });
  }
}

export function claimable<T extends StoredDue>(found: Registration, end: Day, dues: readonly T[]): T[] | Refused {
  const dated = settingsOn(found, end);
  if ('refused' in dated) return dated;
  const bought = new Set(
    found.country.tax.codes(dated.settings).flatMap(({ code, direction }) => (direction === 'purchase' ? [code] : [])),
  );
  return standing(dues).filter(({ code, tax, supplyInfo }) => !bought.has(code) || tax === 0n || supplyInfo === 'held');
}

async function versionOf(client: PoolClient, tenant: string, id: string): Promise<Version | undefined> {
  const { rows } = await client.query<Version>(
    `SELECT r.registration_id AS "registrationId", r.period_start::text AS start, r.period_end::text AS "end",
       r.version, r.state, r.requested_on::text AS "requestedOn", x.outcome, return_void(r.*) AS withdrawn
     FROM tax_returns r LEFT JOIN return_decisions x ON x.tenant_id = r.tenant_id AND x.return_id = r.id
     WHERE r.tenant_id = $1 AND r.id = $2`,
    [tenant, id],
  );
  return rows[0];
}

async function known(client: PoolClient, tenant: string, id: string) {
  if (!isUuid(id)) return undefined;
  const version = await versionOf(client, tenant, id);
  if (!version) return undefined;
  if (version.withdrawn) return refused({ code: 'withdrawn', message: 'this return is withdrawn' });
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  return { version, found };
}

async function untaken(client: PoolClient, tenant: string, found: Registration, end: Day) {
  return claimable(found, end, await duesWithin(client, tenant, '0001-01-01', end));
}

async function figuresOn(
  client: PoolClient,
  tenant: string,
  found: Registration,
  version: Pick<Version, 'end' | 'version'>,
  dues: readonly StoredDue[],
): Promise<ReturnFigures | Refused> {
  const { rows } = await client.query<{ end: Day; boxes: Record<string, string> | null }>(
    `SELECT "end", boxes FROM (${latestBoxes('AND r.version < $3 AND r.period_end = $4')}) latest`,
    [tenant, found.id, version.version, version.end],
  );
  const boxes = rows[0]?.boxes;
  if (!boxes) return found.country.tax.returnFigures(dues);
  const amounts = Object.fromEntries(Object.entries(boxes).map(([box, amount]) => [box, BigInt(amount)]));
  const before = { currency: 'NZD', boxes: amounts, toPay: amounts['15'], rounding: 0n, warnings: [] };
  return found.country.tax.returnFigures(dues, before);
}

export async function untakenDues(database: Database, tenant: string, id: string): Promise<TaxReturnUntaken | Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    const read = await known(client, tenant, id);
    if (!read || 'refused' in read) return read;
    const dues = await untaken(client, tenant, read.found, read.version.end);
    if ('refused' in dues) return dues;
    return { items: dues.map((due) => returnItem(due)) };
  });
}

export async function requestAmendment(
  database: Database,
  tenant: string,
  id: string,
  { dueIds, requestedOn, reference, note }: TaxAmendmentAsked,
  { by, now }: Recorder,
): Promise<{ id: string } | Refused | undefined> {
  return whole(database, tenant, async (client) => {
    const read = await known(client, tenant, id);
    if (!read || 'refused' in read) return read;
    const { version: { start, end, registrationId }, found } = read;
    const { rows } = await client.query<{ zone: string; version: number; open: boolean; waiting: number }>(
      `SELECT b.time_zone AS zone,
         (SELECT max(version) FROM tax_returns r
           WHERE r.tenant_id = $1 AND r.registration_id = $3 AND r.period_end = $2) AS version,
         EXISTS (SELECT FROM tax_returns r WHERE r.tenant_id = $1 AND r.registration_id = $3 AND r.period_end = $2
           AND r.state = 'requested' AND NOT EXISTS (SELECT FROM return_decisions x
             WHERE x.tenant_id = r.tenant_id AND x.return_id = r.id)) AS open,
         (SELECT count(*)::int ${unsettledTo} ) AS waiting
       FROM books b WHERE b.tenant_id = $1`,
      [tenant, end, registrationId],
    );
    const { zone, version: latest, open, waiting } = rows[0];
    const unfit = judgeRequest({ end, today: today(zone, now), requestedOn, open, waiting });
    if (unfit) return unfit;
    const candidates = await untaken(client, tenant, found, end);
    if ('refused' in candidates) return candidates;
    const picked = candidates.filter((due) => dueIds.includes(due.id));
    if (picked.length !== dueIds.length) {
      return refused({ code: 'not_untaken', message: 'what was picked has changed: read what is untaken again' });
    }
    const figures = await figuresOn(client, tenant, found, { end, version: latest + 1 }, picked);
    if ('refused' in figures) return figures;
    const wide = judgeRounding(figures, picked, note);
    if (wide) return wide;
    const boxes = Object.fromEntries(Object.entries(figures.boxes).map(([box, amount]) => [box, String(amount)]));
    const request = randomUUID();
    await client.query(
      `INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, version, state, boxes,
         requested_on, reference, note) VALUES ($1, $2, $3, $4, $5, $6, 'requested', $7, $8, $9, $10)`,
      [tenant, request, registrationId, start, end, latest + 1, boxes, requestedOn, reference ?? null, note ?? null],
    );
    await takeDues(client, tenant, request, dueIds, {});
    await record(client, { tenant, at: now, by, action: 'tax_amendment_requested', subject: request });
    return { id: request };
  });
}

export async function acceptedRounding(
  database: Database,
  tenant: string,
  id: string,
): Promise<{ end: Day; rounding: bigint } | Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    const read = await known(client, tenant, id);
    if (!read || 'refused' in read) return read;
    const { version, found } = read;
    const settled = judgeWaiting(version);
    if (settled) return settled;
    const figures = await figuresOn(client, tenant, found, version, await duesOf(client, tenant, id));
    return 'refused' in figures ? figures : { end: version.end, rounding: figures.rounding };
  });
}

export async function decideAmendment(
  database: Database,
  send: Send | null,
  tenant: string,
  id: string,
  { outcome, decidedOn }: TaxReturnDecision,
  { by, now }: Recorder,
  late: Late,
): Promise<{ id: string } | Refused | undefined> {
  const done = await whole(database, tenant, async (client) => {
    const read = await known(client, tenant, id);
    if (!read || 'refused' in read) return read;
    const { version, found } = read;
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const unfit = judgeDecision(version, decidedOn, today(rows[0].zone, now));
    if (unfit) return unfit;
    await client.query(
      'INSERT INTO return_decisions (tenant_id, return_id, outcome, decided_on) VALUES ($1, $2, $3, $4)',
      [tenant, id, outcome, decidedOn],
    );
    if (outcome === 'declined') {
      await client.query('UPDATE return_items SET released_at = $3 WHERE tenant_id = $1 AND return_id = $2', [tenant, id, now]);
    } else {
      const figures = await figuresOn(client, tenant, found, version, await duesOf(client, tenant, id));
      if ('refused' in figures) return figures;
      const unposted = await saveRounding(client, tenant, id, { end: version.end, rounding: figures.rounding }, late);
      if (unposted) return unposted;
    }
    await record(client, { tenant, at: now, by, action: `tax_amendment_${outcome}`, subject: id });
    return { id };
  });
  if (done && !('refused' in done)) await send?.(tenant);
  return done;
}
