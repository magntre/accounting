import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { TaxElsewhere, TaxElsewherePeriod, TaxPeriod, TaxReturnRecord, TaxReturns } from '../../../../libs/api/src/routes.ts';
import { bookingDay, type Booking, type Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import type { Day, Period, ReturnFigures } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { dayAfter, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { unsettledTo } from '../reports/reports.ts';
import { missingRoles, noRole } from './missing-role.ts';
import { record, type Actor } from '../users/events.ts';
import { countsOn, filedReturns, nextToFile, supplyJoins, type Filed } from './filed.ts';
import { stands } from './stands.ts';
import { asRecord, recordColumns, recordedReturns, type RecordRow } from './record.ts';
import { defaultTake, periodHolding, takenThrough } from './return-preview.ts';
import { booked, duesWithin, stored, type Row, type StoredDue } from './returns.ts';
import { registration, type Registration } from './settings.ts';
import { takenBackFrom } from './take-back.ts';
import { postingsByKey } from '../outbox/by-key.ts';

export type Filing = { previewId: string; filedOn: Day; reference?: string; note?: string };
export type Recorder = { by: Actor; now: Date };

export const returnKey = (id: string) => `acc:ret/${id}`;

type Facts = { period: Period; next: Period; today: Day; opening: Day | null; waiting: number };

export function judgePeriod({ period, next, today, opening, waiting }: Facts): Refused | undefined {
  if (period.end >= today) return refused({ code: 'period_open', message: 'the period has not ended' });
  if (period.end < next.end) return refused({ code: 'filed', message: 'a return for this period is already recorded' });
  if (period.end > next.end) {
    return refused({ code: 'earlier_period', message: `the return for the period ending ${next.end} is recorded first` });
  }
  if (opening && period.start <= opening) {
    return refused({ code: 'incomplete', message: 'the period starts before the books: mark it as filed elsewhere' });
  }
  if (waiting) return refused({ code: 'unsettled', message: 'a posting of this period is not booked in the ledger' });
}

export function judgeRounding(
  { rounding }: ReturnFigures,
  dues: readonly { tax: bigint }[],
  note: string | undefined,
): Refused | undefined {
  const allowed = BigInt(dues.filter(({ tax }) => tax !== 0n).length);
  if ((rounding > allowed || -rounding > allowed) && !note) {
    return refused({ code: 'rounding', message: 'the rounding is more than a cent a line: give a note to accept it' });
  }
}

export function roundingSides(rounding: bigint, tax: string, difference: string): [string, string, bigint] {
  return rounding > 0n ? [difference, tax, rounding] : [tax, difference, -rounding];
}

export function judgeFiledOn(filedOn: Day, end: Day, today: Day): Refused | undefined {
  if (filedOn <= end || filedOn > today) {
    return refused({ code: 'filed_on', message: 'the date received is after the period and not in the future' });
  }
}

async function facts(client: PoolClient, tenant: string, found: Registration, period: Period, now: Date): Promise<Facts | Refused> {
  const next = nextToFile(found, await filedReturns(client, tenant, found));
  if ('refused' in next) return next;
  return { period, next, ...(await booksDays(client, tenant, now)), waiting: await waitingTo(client, tenant, period.end) };
}

async function waitingTo(client: PoolClient, tenant: string, end: Day) {
  const { rows } = await client.query<{ waiting: number }>(`SELECT count(*)::int AS waiting ${unsettledTo}`, [tenant, end]);
  return rows[0].waiting;
}

async function booksDays(client: PoolClient, tenant: string, now: Date): Promise<{ today: Day; opening: Day | null }> {
  const { rows } = await client.query<{ zone: string; opening: Day | null }>(
    `SELECT b.time_zone AS zone,
       (SELECT max(posting_date)::text FROM postings o
         WHERE o.tenant_id = $1 AND o.kind = 'opening' AND o.state = 'booked') AS opening
     FROM books b WHERE b.tenant_id = $1`,
    [tenant],
  );
  const { zone, opening } = rows[0];
  return { today: today(zone, now), opening };
}

async function insertReturn(
  client: PoolClient,
  tenant: string,
  registrationId: string,
  period: Period,
  filed: { boxes: Record<string, string>; filedOn: Day; reference?: string; note?: string } | null,
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state, boxes, filed_on,
       reference, note, version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       (SELECT coalesce(max(version), 0) + 1 FROM tax_returns WHERE tenant_id = $1 AND registration_id = $3 AND period_end = $5))`,
    [tenant, id, registrationId, period.start, period.end, filed ? 'filed' : 'external', filed?.boxes ?? null,
      filed?.filedOn ?? null, filed?.reference ?? null, filed?.note ?? null],
  );
  return id;
}

export async function takeDues(client: PoolClient, tenant: string, id: string, dues: string[], reasons: Record<string, string>) {
  await client.query(
    `INSERT INTO return_items (tenant_id, return_id, due_id, late_reason, counted_on, claimed_for)
     SELECT $1, $2, d.id, $4::jsonb ->> d.id::text, ${countsOn},
       CASE WHEN $4::jsonb ->> d.id::text IS NOT NULL THEN least(d.due_date, paid_early.day) END FROM tax_dues d
     JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
     ${supplyJoins}
     WHERE d.tenant_id = $1 AND d.id = ANY($3::uuid[])`,
    [tenant, id, dues, reasons],
  );
}

async function insertPosting(client: PoolClient, tenant: string, key: string, { date, trueDate }: Booking): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'return', $3, $4, $5)`,
    [tenant, id, key, date, trueDate],
  );
  return id;
}

export async function saveRounding(
  client: PoolClient,
  tenant: string,
  id: string,
  { end, rounding }: { end: Day; rounding: bigint },
  late: Late,
): Promise<Refused | undefined> {
  if (!rounding) return undefined;
  const booking = bookingDay(end, late);
  if ('refused' in booking) return booking;
  const { rows } = await client.query<{ id: string; role: string }>(
    `SELECT id, role FROM accounts WHERE tenant_id = $1 AND role IN ('tax', 'tax_rounding')`,
    [tenant],
  );
  const account = (role: string) => rows.find((row) => row.role === role)?.id;
  const [tax, difference] = [account('tax'), account('tax_rounding')];
  if (!tax || !difference) {
    return refused(noRole(...missingRoles(account, 'tax', 'tax_rounding')));
  }
  const posting = await insertPosting(client, tenant, returnKey(id), booking);
  const [debit, credit, amount] = roundingSides(rounding, tax, difference);
  await client.query(
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     VALUES ($1, $2, 1, $3, 'debit', $5, 'NZD'), ($1, $2, 2, $4, 'credit', $5, 'NZD')`,
    [tenant, posting, debit, credit, String(amount)],
  );
}

async function listedDues(client: PoolClient, tenant: string, ids: string[]): Promise<StoredDue[]> {
  return (await client.query<Row>(`${booked} AND d.id = ANY($2::uuid[])`, [tenant, ids])).rows.map(stored);
}

async function takenByDefault(client: PoolClient, tenant: string, found: Registration, period: Period) {
  const filed = await filedReturns(client, tenant, found);
  const dues = await duesWithin(client, tenant, filed.at(0)?.start ?? period.start, period.end);
  const taken = defaultTake(found, period, dues, filed);
  return 'refused' in taken ? taken : taken.map(({ id }) => id);
}

async function dueThrough(client: PoolClient, tenant: string, found: Registration, periods: readonly Period[], filed: readonly Filed[]) {
  const dues = await duesWithin(client, tenant, filed.at(0)?.start ?? periods[0].start, periods.at(-1)!.end);
  return takenThrough(found, periods, dues, filed);
}

async function covered(client: PoolClient, tenant: string, found: Registration, periods: TaxPeriod[], filed: readonly Filed[]) {
  if (!periods.length) return [];
  const taken = await dueThrough(client, tenant, found, periods, filed);
  if ('refused' in taken) return taken;
  const through: TaxElsewherePeriod[] = [];
  const dues: (typeof taken)[number] = [];
  for (const [at, period] of periods.entries()) {
    dues.push(...taken[at]);
    const figures = found.country.tax.returnFigures(dues);
    if ('refused' in figures) return figures;
    const entries = new Set(dues.map(({ posting }) => posting)).size;
    const gst = { amount: String(figures.toPay - figures.rounding), currency: figures.currency };
    through.push({ ...period, entries, gst });
  }
  return through;
}

class Rollback extends Error {
  readonly why: Refused;

  constructor(why: Refused) {
    super();
    this.why = why;
  }
}

export async function whole<T>(database: Database, tenant: string, work: (client: PoolClient) => Promise<T | Refused>): Promise<T | Refused> {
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

export async function fileReturn(
  database: Database,
  send: Send | null,
  tenant: string,
  { previewId, filedOn, reference, note }: Filing,
  { by, now }: Recorder,
  late: Late,
): Promise<{ id: string } | Refused> {
  const done = await whole(database, tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const { rows } = await client.query<{ start: Day | null; end: Day; ids: string[]; reasons: Record<string, string> }>(
      `SELECT period_start::text AS "start", period_end::text AS "end", due_ids AS ids, late_reasons AS reasons FROM return_previews
       WHERE tenant_id = $1 AND id = $2 AND registration_id = $3`,
      [tenant, previewId, found.id],
    );
    const preview = rows.at(0);
    if (!preview) return refused({ code: 'no_preview', message: 'preview the return again' });
    const period = periodHolding(found, preview.end);
    if ('refused' in period) return period;
    if (preview.start !== period.start || preview.end !== period.end) {
      return refused({ code: 'no_preview', message: 'the filing periods have changed: preview the return again' });
    }
    const known = await facts(client, tenant, found, period, now);
    if ('refused' in known) return known;
    const unfit = judgePeriod(known) ?? judgeFiledOn(filedOn, period.end, known.today);
    if (unfit) return unfit;
    const dues = await listedDues(client, tenant, preview.ids);
    if (dues.length !== preview.ids.length) {
      return refused({ code: 'no_preview', message: 'what the preview listed has changed: preview the return again' });
    }
    const figures = found.country.tax.returnFigures(dues);
    if ('refused' in figures) return figures;
    const wide = judgeRounding(figures, dues, note);
    if (wide) return wide;
    const boxes = Object.fromEntries(Object.entries(figures.boxes).map(([box, amount]) => [box, String(amount)]));
    const id = await insertReturn(client, tenant, found.id!, period, { boxes, filedOn, reference, note });
    await takeDues(client, tenant, id, preview.ids, preview.reasons);
    const unposted = await saveRounding(client, tenant, id, { end: period.end, rounding: figures.rounding }, late);
    if (unposted) return unposted;
    await record(client, { tenant, at: now, by, action: 'tax_filed', subject: id });
    return { id };
  });
  if (!('refused' in done)) await send?.(tenant);
  return done;
}

export async function postRoundingAgain(database: Database, tenant: string, end: Day, { by, now }: Recorder, late: Late) {
  return whole(database, tenant, async (client) => {
    const { rows } = await client.query<{ filed: string; old: string; key: string; state: string }>(
      `SELECT * FROM (SELECT DISTINCT ON (p.external_id) r.version, r.id AS filed, p.id AS old, p.external_id AS key, p.state
         FROM tax_returns r
         CROSS JOIN LATERAL ${postingsByKey('p', 'r.tenant_id', `'acc:ret/' || r.id::text`)}
         WHERE r.tenant_id = $1 AND r.period_end = $2 AND ${stands('r')} ORDER BY p.external_id, p.created_at DESC) latest
       WHERE state = 'refused' ORDER BY version LIMIT 1`,
      [tenant, end],
    );
    const last = rows.at(0);
    if (!last) {
      return refused({ code: 'no_posting', message: 'that return has no refused rounding posting' });
    }
    const booking = bookingDay(end, late);
    if ('refused' in booking) return booking;
    const id = await insertPosting(client, tenant, last.key, booking);
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       SELECT tenant_id, $3, position, account_id, side, amount, currency FROM posting_lines
       WHERE tenant_id = $1 AND posting_id = $2`,
      [tenant, last.old, id],
    );
    await record(client, { tenant, at: now, by, action: 'tax_filed', subject: last.filed, reason: 'rounding_again' });
    return { id, booking };
  });
}

async function saveExternal(client: PoolClient, tenant: string, found: Registration, period: Period, dues: string[], { by, now }: Recorder) {
  const id = await insertReturn(client, tenant, found.id!, period, null);
  await takeDues(client, tenant, id, dues, {});
  await record(client, { tenant, at: now, by, action: 'tax_filed', subject: id, reason: 'external' });
  return id;
}

async function recordExternal(client: PoolClient, tenant: string, found: Registration, period: Period, recorder: Recorder) {
  const known = await facts(client, tenant, found, period, recorder.now);
  if ('refused' in known) return known;
  const unfit = judgePeriod({ ...known, opening: null });
  if (unfit) return unfit;
  const taken = await takenByDefault(client, tenant, found, period);
  if ('refused' in taken) return taken;
  const id = await saveExternal(client, tenant, found, period, taken, recorder);
  return { id, taken: taken.length };
}

async function endingPeriod(client: PoolClient, tenant: string, end: Day) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const period = periodHolding(found, end);
  if ('refused' in period) return period;
  if (period.end !== end) return refused({ code: 'period', message: `no taxable period ends on ${end}` });
  return { found, period };
}

export async function markExternal(database: Database, tenant: string, end: Day, recorder: Recorder) {
  return whole(database, tenant, async (client) => {
    const asked = await endingPeriod(client, tenant, end);
    if ('refused' in asked) return asked;
    return recordExternal(client, tenant, asked.found, asked.period, recorder);
  });
}

export async function markExternalThrough(database: Database, tenant: string, through: Day, recorder: Recorder) {
  return whole(database, tenant, async (client) => {
    const asked = await endingPeriod(client, tenant, through);
    if ('refused' in asked) return asked;
    const { found, period } = asked;
    const { today: day, opening } = await booksDays(client, tenant, recorder.now);
    if (!opening || period.start > opening) return refused({ code: 'after_opening', message: 'only periods that began by the day of the opening balances' });
    const filed = await filedReturns(client, tenant, found);
    let next = nextToFile(found, filed);
    if ('refused' in next) return next;
    if (next.end > through) return refused({ code: 'filed', message: 'a return for this period is already recorded' });
    const periods: Period[] = [next];
    while (next.end < through) {
      next = periodHolding(found, dayAfter(next.end));
      if ('refused' in next) return next;
      periods.push(next);
    }
    const waiting = await waitingTo(client, tenant, period.end);
    const unfit = judgePeriod({ period, next: period, today: day, opening: null, waiting });
    if (unfit) return unfit;
    const taken = await dueThrough(client, tenant, found, periods, filed);
    if ('refused' in taken) return taken;
    for (const [at, each] of periods.entries()) {
      await saveExternal(client, tenant, found, each, taken[at].map(({ id }) => id), recorder);
    }
    return { returns: periods.length };
  });
}

export async function externalChoices(database: Database, tenant: string, now: Date): Promise<TaxElsewhere | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (!found.history.length) return { periods: [], next: null, recorded: [] };
    const recorded = found.id ? await takenBackFrom(client, tenant, found.id) : [];
    const filed = await filedReturns(client, tenant, found);
    let next = nextToFile(found, filed);
    if ('refused' in next) return { periods: [], next: null, recorded };
    const { today: day, opening } = await booksDays(client, tenant, now);
    const periods: TaxPeriod[] = [];
    while (opening && next.start <= opening && next.end < day) {
      periods.push(next);
      const after = periodHolding(found, dayAfter(next.end));
      if ('refused' in after) break;
      next = after;
    }
    const held = await covered(client, tenant, found, periods, filed);
    if ('refused' in held) return held;
    return { periods: held, next: periods.at(-1)?.end === next.end ? null : next, recorded };
  });
}

export async function nextReturn(client: PoolClient, tenant: string): Promise<TaxPeriod | null | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  if (!found.history.length) return refused({ code: 'not-registered', message: 'not registered for tax' });
  const next = nextToFile(found, await filedReturns(client, tenant, found));
  return 'refused' in next ? null : next;
}

export async function taxReturns(database: Database, tenant: string): Promise<TaxReturns | Refused> {
  return database.withTenant(tenant, async (client) => {
    const next = await nextReturn(client, tenant);
    if (next && 'refused' in next) return next;
    const { rows } = await client.query<RecordRow>(
      `SELECT ${recordColumns} FROM ${recordedReturns} WHERE r.tenant_id = $1 ORDER BY r.period_end DESC, r.version DESC`,
      [tenant],
    );
    return { returns: rows.map(asRecord), next };
  });
}
