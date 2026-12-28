import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { BillDraftDetail, BillDraft, BillDraftFields, BillDraftLine, BillDraftList } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { sameName } from '../invoices/contacts.ts';
import { record, type Action, type Actor } from '../users/events.ts';

export type Context = { by: Actor; now: Date };

export type Saved<Draft = BillDraft> = { draft: Draft } | { refused: 'unknown' | 'changed' };

const most = 100;
const shown = (longest: number) => new RegExp(`^\\P{Cc}{1,${longest}}$`, 'u');
const minor = /^(0|-?[1-9][0-9]{0,14})$/;

export const isBillNumber = (value: string) => shown(50).test(value);

export const shapes = {
  supplier: (value: string) => shown(200).test(value),
  number: isBillNumber,
  date: isDate,
  dueDate: isDate,
  reference: (value: string) => shown(100).test(value),
  note: (value: string) => shown(500).test(value),
  currency: (value: string) => value.length <= 16 && /^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$/.test(value),
};

export const lineShapes: Record<keyof BillDraftLine, (value: string) => boolean> = {
  description: (value) => shown(500).test(value),
  account: (value) => shown(32).test(value),
  amount: (value) => minor.test(value),
  taxCode: (value) => /^[a-z_]{1,40}$/.test(value),
  tax: (value) => minor.test(value),
};

export function read<Key extends string>(given: unknown, shape: Record<Key, (value: string) => boolean>): Record<Key, string | null> | undefined {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return undefined;
  const found = {} as Record<Key, string | null>;
  for (const key of Object.keys(shape) as Key[]) {
    const value = (given as Record<string, unknown>)[key] ?? null;
    if (value !== null && (typeof value !== 'string' || !shape[key](value))) return undefined;
    found[key] = value;
  }
  return found;
}

const billLine = (given: unknown): BillDraftLine | undefined => read(given, lineShapes);

export function readLines(given: unknown, readLine = billLine): BillDraftLine[] | undefined {
  const lines = (given as { lines?: unknown } | null | undefined)?.lines ?? [];
  if (!Array.isArray(lines) || lines.length > most) return undefined;
  const found = lines.map(readLine);
  return found.every((line) => line !== undefined) ? found : undefined;
}

export function readFields(given: unknown): BillDraftFields | undefined {
  const header = read(given, shapes);
  const lines = readLines(given);
  return header && lines ? { ...header, lines } : undefined;
}

export const draftColumns = `id, revision, supplier, number, bill_date::text AS date, due_date::text AS "dueDate", currency, reference, note, lines`;

const values = ({ supplier, number, date, dueDate, currency, reference, note, lines }: BillDraftFields) => [
  supplier,
  number,
  date,
  dueDate,
  currency,
  reference,
  note,
  JSON.stringify(lines),
];

export const fieldsOf = ({ id, revision, ...fields }: BillDraft): BillDraftFields => ({
  ...fields,
  lines: fields.lines.map((line) => read(line, lineShapes)!),
});

const supplying = `SELECT id FROM contacts WHERE tenant_id = $1 AND ${sameName('name')} = ${sameName('$3')}
  ORDER BY source_id NULLS FIRST, id LIMIT 1`;

async function open<Draft extends BillDraft = BillDraft>(client: PoolClient, tenant: string, id: string, lock = '', more = ''): Promise<Draft | undefined> {
  const { rows } = await client.query<Draft>(
    `SELECT ${draftColumns}${more} FROM bill_drafts WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL AND approved_at IS NULL ${lock}`,
    [tenant, id],
  );
  return rows[0];
}

const noted = (client: PoolClient, tenant: string, action: Action, subject: string, { by, now }: Context) =>
  record(client, { tenant, at: now, by, action, subject });

export async function insertDraft(
  client: PoolClient,
  tenant: string,
  id: string,
  fields: BillDraftFields,
  context: Context,
  repeated: { id: string; month: string } | null = null,
): Promise<void> {
  const { rowCount } = await client.query(
    `INSERT INTO bill_drafts (tenant_id, id, supplier, number, bill_date, due_date, currency, reference, note, lines, created_at, contact_id,
       repeat_id, repeat_month)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, (${supplying}), $12, $13) ON CONFLICT DO NOTHING`,
    [tenant, id, ...values(fields), context.now, repeated?.id ?? null, repeated?.month ?? null],
  );
  if (rowCount) await noted(client, tenant, 'bill_drafted', id, context);
}

export async function createDraft(database: Database, tenant: string, id: string, fields: BillDraftFields, context: Context): Promise<Saved> {
  return database.withTenant(tenant, async (client) => {
    await insertDraft(client, tenant, id, fields, context);
    const draft = await open(client, tenant, id);
    return draft && isDeepStrictEqual(fieldsOf(draft), fields) ? { draft } : { refused: 'changed' };
  });
}

export async function changeDraft(
  database: Database,
  tenant: string,
  id: string,
  revision: number,
  fields: BillDraftFields,
  context: Context,
): Promise<Saved> {
  if (!isUuid(id)) return { refused: 'unknown' };
  return database.withTenant(tenant, async (client) => {
    const draft = await open(client, tenant, id, 'FOR UPDATE');
    if (!draft) return { refused: 'unknown' };
    if (isDeepStrictEqual(fieldsOf(draft), fields)) return { draft };
    if (draft.revision !== revision) return { refused: 'changed' };
    await client.query(
      `UPDATE bill_drafts SET revision = revision + 1, supplier = $3, number = $4, bill_date = $5, due_date = $6,
         currency = $7, reference = $8, note = $9, lines = $10, contact_id = (${supplying}) WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, ...values(fields)],
    );
    await noted(client, tenant, 'bill_draft_changed', id, context);
    return { draft: { id, revision: revision + 1, ...fields } };
  });
}

export async function discardDraft(database: Database, tenant: string, id: string, context: Context): Promise<boolean> {
  if (!isUuid(id)) return false;
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      'UPDATE bill_drafts SET discarded_at = $3 WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL AND approved_at IS NULL',
      [tenant, id, context.now],
    );
    if (rowCount) await noted(client, tenant, 'bill_draft_discarded', id, context);
    return Boolean(rowCount);
  });
}

export async function findDraft(database: Database, tenant: string, id: string): Promise<BillDraftDetail | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, (client) => open<BillDraftDetail>(client, tenant, id, '', ', repeat_id IS NOT NULL AS repeated'));
}

const waiting = 'discarded_at IS NULL AND approved_at IS NULL';

export async function countDrafts(client: PoolClient, tenant: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM bill_drafts WHERE tenant_id = $1 AND ${waiting}`,
    [tenant],
  );
  return rows[0]!.count;
}

const attached = `(SELECT f.name FROM file_links l JOIN files f ON f.tenant_id = l.tenant_id AND f.id = l.file_id
  WHERE l.tenant_id = bill_drafts.tenant_id AND l.draft_id = bill_drafts.id AND l.removed_at IS NULL ORDER BY l.linked_at, f.id LIMIT 1) AS file`;

export async function listDrafts(database: Database, tenant: string, after?: string, fileNames = false): Promise<BillDraftList> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<BillDraftList['drafts'][number]>(
      `SELECT ${draftColumns}, ${fileNames ? attached : 'NULL AS file'} FROM bill_drafts
       WHERE tenant_id = $1 AND ${waiting} AND ($2::uuid IS NULL OR (created_at, id) <
         (SELECT created_at, id FROM bill_drafts WHERE tenant_id = $1 AND id = $2))
       ORDER BY created_at DESC, id DESC LIMIT $3`,
      [tenant, after ?? null, most + 1],
    ),
  );
  const drafts = rows.slice(0, most);
  return { drafts, next: rows.length > most ? drafts.at(-1)!.id : null };
}
