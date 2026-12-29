import type { PoolClient } from 'pg';
import type { NewYearEndVersion, YearEnd, YearEndBox, YearEndChange, YearEndKept, YearEndVersion } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { holdingUpTo } from '../menu/refused.ts';
import { today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { held } from './profit-and-loss.ts';
import { books } from './reports.ts';
import { lineOf } from './year-end.ts';
import type { Chart } from './year-end-moved.ts';

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const mostVersions = 100;

type Row = { id: string; at: Date; by: string; note: string | null; takenAt: Date | null; takenBy: string | null };

const versionColumns = `v.id, v.kept_at AS at, u.name AS by, v.note, t.at AS "takenAt", w.name AS "takenBy"`;

const versionRows = `FROM year_end_versions v
  JOIN users u ON u.tenant_id = v.tenant_id AND u.id = v.user_id
  LEFT JOIN year_end_take_backs t ON t.tenant_id = v.tenant_id AND t.version_id = v.id
  LEFT JOIN users w ON w.tenant_id = t.tenant_id AND w.id = t.user_id`;

function versionOf({ id, at, by, note, takenAt, takenBy }: Row): YearEndVersion {
  return { id, at: at.toISOString(), by, note, takenBack: takenAt ? { at: takenAt.toISOString(), by: takenBy! } : null };
}

type Held = { code: string; name: string; amount: bigint };

function byAccount(box: YearEndBox | undefined) {
  const sums = new Map<string, Held>();
  for (const { code, name, amount } of box?.accounts ?? []) {
    const key = code || name;
    sums.set(key, { code, name: sums.get(key)?.name ?? name, amount: (sums.get(key)?.amount ?? 0n) + BigInt(amount.amount) });
  }
  return sums;
}

export function changesSince(then: Pick<YearEnd, 'boxes' | 'currency'>, now: Pick<YearEnd, 'boxes' | 'currency'>): Pick<YearEndKept, 'changed' | 'moved'> {
  const numbers = [...new Set([...then.boxes, ...now.boxes].map(({ box }) => box))].sort((a, b) => Number(a) - Number(b));
  const differing = numbers.flatMap((number) => {
    const before = then.boxes.find(({ box }) => box === number);
    const after = now.boxes.find(({ box }) => box === number);
    const same = then.currency === now.currency && before?.amount?.amount === after?.amount?.amount;
    const [were, are] = [byAccount(before), byAccount(after)];
    const accounts = [...new Set([...were.keys(), ...are.keys()])].flatMap((key) => {
      const [was, is] = [were.get(key), are.get(key)];
      if ((was?.amount ?? 0n) === (is?.amount ?? 0n)) return [];
      const { code, name } = (is ?? was)!;
      return [{
        code,
        name,
        then: was ? { amount: String(was.amount), currency: then.currency } : null,
        now: is ? { amount: String(is.amount), currency: now.currency } : null,
      }];
    });
    if (same && !accounts.length) return [];
    return [{ same, change: { box: number, name: (after ?? before)!.name, then: before?.amount ?? null, now: after?.amount ?? null, accounts } }];
  });
  const of = (wanted: boolean): YearEndChange[] => differing.filter(({ same }) => same === wanted).map(({ change }) => change);
  return { changed: of(false), moved: of(true) };
}

export async function finalThrough(client: PoolClient, tenant: string): Promise<string | null> {
  const { rows } = await client.query<{ day: string | null }>(
    `SELECT max(v.year_to)::text AS day FROM year_end_versions v
     WHERE v.tenant_id = $1 AND NOT EXISTS (SELECT 1 FROM year_end_take_backs t WHERE t.tenant_id = v.tenant_id AND t.version_id = v.id)`,
    [tenant],
  );
  return rows[0]!.day;
}

export async function keptYearEnd(database: Database, tenant: string, pack: YearEnd): Promise<YearEndKept> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Row>(`SELECT ${versionColumns} ${versionRows} WHERE v.tenant_id = $1 AND v.year_to = $2 ORDER BY v.kept_at DESC, v.id`, [tenant, pack.to]);
    const versions = rows.map(versionOf);
    const final = versions.find(({ takenBack }) => !takenBack)?.id ?? null;
    const kept = final ? await figuresOf(client, tenant, final) : undefined;
    return { versions, final, ...(kept ? changesSince(kept, pack) : { changed: [], moved: [] }), holding: await holdingUpTo(client, tenant, pack.to) };
  });
}

async function figuresOf(client: PoolClient, tenant: string, id: string): Promise<YearEnd | undefined> {
  const { rows } = await client.query<{ figures: YearEnd }>('SELECT figures FROM year_end_versions WHERE tenant_id = $1 AND id = $2', [tenant, id]);
  return rows[0]?.figures;
}

const missing = () => refused({ code: 'no_version', message: 'there is no such kept version' });

export type Marked = { day: string; by: string; takenBack: boolean };

export async function keptFigures(database: Database, tenant: string, id: string): Promise<{ figures: YearEnd; marked: Marked } | Refused> {
  if (!uuid.test(id)) return missing();
  const { rows } = await database.withTenant(tenant, (client) => client.query<Row & { figures: YearEnd; zone: string }>(
    `SELECT v.figures, k.time_zone AS zone, ${versionColumns} ${versionRows}
     JOIN books k ON k.tenant_id = v.tenant_id
     WHERE v.tenant_id = $1 AND v.id = $2`,
    [tenant, id],
  ));
  const found = rows.at(0);
  if (!found) return missing();
  return { figures: found.figures, marked: { day: today(found.zone, found.at), by: found.by, takenBack: found.takenAt !== null } };
}

async function sentBefore(client: PoolClient, tenant: string, { id, to }: NewYearEndVersion, note: string | null) {
  const { rows } = await client.query<Row & { same: boolean }>(
    `SELECT v.year_to = $3::date AND v.note IS NOT DISTINCT FROM $4 AND t.version_id IS NULL AS same, ${versionColumns} ${versionRows}
     WHERE v.tenant_id = $1 AND v.id = $2`,
    [tenant, id, to, note],
  );
  if (!rows.length) return undefined;
  return rows[0]!.same ? versionOf(rows[0]!) : refused({ code: 'id_used', message: 'this id belongs to another version or to one taken back' });
}

export function unfit(pack: YearEnd, day: string) {
  if (pack.to >= day) return { code: 'year_not_ended', message: `the year ends on ${pack.to} and can be marked final after that`, value: pack.to };
  const unplaced = pack.look.filter(({ key }) => key === 'no_report_line');
  if (unplaced.length) {
    const codes = unplaced.map(({ account }) => account!.code).join(', ');
    return { code: 'no_report_line', message: `give every account a report line first: ${codes}`, value: codes };
  }
  if (pack.changedWhileReading) return { code: 'changed_while_reading', message: 'the books changed while they were read: try again' };
  return undefined;
}

export async function markFinal(
  database: Database,
  tenant: string,
  asked: NewYearEndVersion,
  { by, now, clock = () => new Date(), pack }: { by: Actor & { user: string }; now: Date; clock?: () => Date; pack: (to: string) => Promise<YearEnd | Refused> },
): Promise<YearEndVersion | Refused> {
  if (!uuid.test(asked.id)) return refused({ code: 'id', message: 'the id of a new version is a UUID' });
  const note = asked.note?.trim() || null;
  if (note && ([...note].length > 200 || /\p{Cc}/u.test(note))) return refused({ code: 'note', message: 'the note is one line of at most 200 characters' });
  const before = await database.withTenant(tenant, (client) => sentBefore(client, tenant, asked, note));
  if (before) return before;
  const unbooked = async (client: PoolClient) => (await holdingUpTo(client, tenant, asked.to)).length
    ? refused({ code: 'unbooked', message: 'a booking up to the end of the year is not in the ledger yet' })
    : undefined;
  const waiting = await database.withTenant(tenant, unbooked);
  if (waiting) return waiting;
  const figures = await pack(asked.to);
  if ('refused' in figures) return figures;
  const zone = await database.withTenant(tenant, (client) => client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]));
  const problem = unfit(figures, today(zone.rows[0]!.zone, now));
  if (problem) return refused(problem);
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const found = await books<Chart[number] & { ledgerAccount: string | null }>(database, tenant, figures.to);
  if ('refused' in found) return found;
  const accounts = found.chart.map((account) => ({ code: account.code, name: account.name, reportLine: lineOf(base.reportLines, account) }));
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`year_end_versions ${tenant}`]);
    const meanwhile = await sentBefore(client, tenant, asked, note);
    if (meanwhile) return meanwhile;
    const since = await unbooked(client);
    if (since) return since;
    const count = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM year_end_versions WHERE tenant_id = $1 AND year_to = $2', [tenant, figures.to]);
    if (count.rows[0]!.count >= mostVersions) return refused({ code: 'too_many_versions', message: `a year keeps at most ${mostVersions} versions` });
    const kept = clock();
    await client.query(
      'INSERT INTO year_end_versions (tenant_id, id, year_to, kept_at, user_id, note, figures, accounts) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [tenant, asked.id, figures.to, kept, by.user, note, JSON.stringify(figures), JSON.stringify(accounts)],
    );
    await record(client, { tenant, at: kept, by, action: 'year_end_marked_final', subject: asked.id });
    return (await sentBefore(client, tenant, asked, note))!;
  });
}

export async function takeBackFinal(
  database: Database,
  tenant: string,
  id: string,
  { by, now }: { by: Actor & { user: string }; now: Date },
): Promise<{ changed: boolean } | Refused> {
  if (!uuid.test(id)) return missing();
  return database.withTenant(tenant, async (client) => {
    if (!(await figuresOf(client, tenant, id))) return missing();
    const taken = await client.query(
      'INSERT INTO year_end_take_backs (tenant_id, version_id, user_id, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant, id, by.user, now],
    );
    if (!taken.rowCount) return { changed: false };
    await record(client, { tenant, at: now, by, action: 'year_end_final_taken_back', subject: id });
    return { changed: true };
  });
}
