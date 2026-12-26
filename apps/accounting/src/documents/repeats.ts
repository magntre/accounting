import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { BillDraftLine } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { addDays, isDate, today } from '../dates.ts';
import { record, type Action } from '../users/events.ts';
import { insertDraft, readFields, type Context } from './drafts.ts';
import { monthOf, occurrences, type Schedule } from './repeat-dates.ts';

export type RepeatFields = Schedule & {
  supplier: string;
  currency: string;
  reference: string | null;
  note: string | null;
  lines: BillDraftLine[];
  dueDays: number | null;
};

export type Repeat = RepeatFields & { id: string; revision: number; stopped: boolean };

const mostPast = 60;

export type Outcome =
  | { repeat: Repeat }
  | { refused: 'changed' | 'stopped' | 'no_books' }
  | { refused: 'past'; drafts: number }
  | { refused: 'too_far'; drafts: number };

const whole = (value: unknown, least: number, most: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;

export function readRepeat(given: unknown): RepeatFields | undefined {
  if (typeof given !== 'object' || given === null) return undefined;
  const { supplier, currency, reference, note, lines, day, everyMonths, first, last = null, dueDays = null } = given as Record<string, unknown>;
  const template = readFields({ supplier, currency, reference, note, lines });
  if (!template?.supplier || !template.currency || !template.lines.length) return undefined;
  if (!whole(day, 1, 31) || !whole(everyMonths, 1, 120) || (dueDays !== null && !whole(dueDays, 0, 365))) return undefined;
  if (typeof first !== 'string' || !isDate(first)) return undefined;
  if (last !== null && (typeof last !== 'string' || !isDate(last) || last < first)) return undefined;
  return {
    supplier: template.supplier,
    currency: template.currency,
    reference: template.reference,
    note: template.note,
    lines: template.lines,
    day,
    everyMonths,
    first,
    last,
    dueDays,
  };
}

const columns = `id, revision, supplier, currency, reference, note, lines, day, every_months AS "everyMonths",
  first_date::text AS first, last_date::text AS last, due_days AS "dueDays", next_from::text AS "nextFrom",
  stopped_at IS NOT NULL AS stopped`;

type Stored = Repeat & { nextFrom: string };

const shown = ({ nextFrom, lines, ...repeat }: Stored): Repeat => ({ ...repeat, lines: readFields({ lines })!.lines });

export const fieldsOf = ({ id, revision, stopped, ...fields }: Repeat): RepeatFields => fields;

const values = ({ supplier, currency, reference, note, lines, day, everyMonths, first, last, dueDays }: RepeatFields) => [
  supplier,
  currency,
  reference,
  note,
  JSON.stringify(lines),
  day,
  everyMonths,
  first,
  last,
  dueDays,
];

const noted = (client: PoolClient, tenant: string, action: Action, subject: string, { by, now }: Context) =>
  record(client, { tenant, at: now, by, action, subject });

async function dayThere(client: PoolClient, tenant: string, now: Date): Promise<string | undefined> {
  const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  return rows[0] && today(rows[0].zone, now);
}

async function draftDue(client: PoolClient, tenant: string, repeat: Stored, through: string, context: Context): Promise<number> {
  const { supplier, currency, reference, note, lines, dueDays } = repeat;
  const made = await client.query<{ month: string }>(
    'SELECT repeat_month::text AS month FROM bill_drafts WHERE tenant_id = $1 AND repeat_id = $2',
    [tenant, repeat.id],
  );
  const months = new Set(made.rows.map(({ month }) => month));
  const due = occurrences(repeat, repeat.nextFrom, through).filter((date) => !months.has(monthOf(date)));
  for (const date of due) {
    const dueDate = dueDays === null ? null : addDays(date, dueDays);
    const fields = { supplier, number: null, date, dueDate, currency, reference, note, lines };
    await insertDraft(client, tenant, randomUUID(), fields, context, { id: repeat.id, month: monthOf(date) });
  }
  return due.length;
}

export async function setRepeat(
  database: Database,
  tenant: string,
  asked: { id: string; revision?: number; past?: boolean },
  fields: RepeatFields,
  context: Context,
): Promise<Outcome> {
  const { id, revision, past } = asked;
  const outcome = await database.withTenant(tenant, async (client): Promise<Outcome | 'raced'> => {
    const day = await dayThere(client, tenant, context.now);
    if (!day) return { refused: 'no_books' };
    const found = await client.query<Stored>(`SELECT ${columns} FROM bill_repeats WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenant, id]);
    const stored = found.rows[0];
    if (stored) {
      if (stored.stopped) return { refused: 'stopped' };
      if (isDeepStrictEqual(fieldsOf(shown(stored)), fields)) return { repeat: shown(stored) };
      if (stored.revision !== revision) return { refused: 'changed' };
      await draftDue(client, tenant, stored, day, context);
      await client.query(
        `UPDATE bill_repeats SET revision = revision + 1, supplier = $3, currency = $4, reference = $5, note = $6, lines = $7,
           day = $8, every_months = $9, first_date = $10, last_date = $11, due_days = $12, next_from = $13
         WHERE tenant_id = $1 AND id = $2`,
        [tenant, id, ...values(fields), monthOf(day)],
      );
    } else {
      if (revision !== undefined) return { refused: 'changed' };
      const drafts = occurrences(fields, fields.first, day).length;
      if (drafts > mostPast) return { refused: 'too_far', drafts };
      if (drafts && fields.first < day && !past) return { refused: 'past', drafts };
      const { rowCount } = await client.query(
        `INSERT INTO bill_repeats (tenant_id, id, supplier, currency, reference, note, lines, day, every_months, first_date, last_date,
           due_days, next_from, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $10, $13) ON CONFLICT DO NOTHING`,
        [tenant, id, ...values(fields), context.now],
      );
      if (!rowCount) return 'raced';
    }
    await noted(client, tenant, 'bill_repeat_set', id, context);
    return { repeat: { id, revision: stored ? stored.revision + 1 : 1, stopped: false, ...fields } };
  });
  return outcome === 'raced' ? setRepeat(database, tenant, asked, fields, context) : outcome;
}

export async function draftRepeats(database: Database, tenant: string, context: Context): Promise<number> {
  return database.withTenant(tenant, async (client) => {
    const day = await dayThere(client, tenant, context.now);
    if (!day) return 0;
    const { rows } = await client.query<Stored>(
      `SELECT ${columns} FROM bill_repeats WHERE tenant_id = $1 AND stopped_at IS NULL ORDER BY id FOR UPDATE`,
      [tenant],
    );
    let drafts = 0;
    for (const repeat of rows) drafts += await draftDue(client, tenant, repeat, day, context);
    return drafts;
  });
}

export async function stopRepeat(database: Database, tenant: string, id: string, context: Context): Promise<boolean> {
  if (!isUuid(id)) return false;
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      'UPDATE bill_repeats SET stopped_at = $3 WHERE tenant_id = $1 AND id = $2 AND stopped_at IS NULL',
      [tenant, id, context.now],
    );
    if (rowCount) {
      await noted(client, tenant, 'bill_repeat_stopped', id, context);
      return true;
    }
    const found = await client.query('SELECT FROM bill_repeats WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    return Boolean(found.rowCount);
  });
}

export async function listRepeats(database: Database, tenant: string): Promise<Repeat[]> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<Stored>(`SELECT ${columns} FROM bill_repeats WHERE tenant_id = $1 ORDER BY created_at, id`, [tenant]),
  );
  return rows.map(shown);
}
