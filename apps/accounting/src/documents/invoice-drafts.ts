import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { InvoiceDraft, InvoiceDraftFields, InvoiceDraftLine, InvoiceDraftList } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { record, type Action } from '../users/events.ts';
import { lineShapes, read, readLines, shapes, type Context, type Saved } from './drafts.ts';

const most = 100;

const { supplier: customer, date, dueDate, currency, reference, note } = shapes;
const header = { customer, date, dueDate, currency, reference, note };
const reasons = { taxReason: lineShapes.taxCode };

function invoiceLine(given: unknown): InvoiceDraftLine | undefined {
  const line = read(given, lineShapes);
  const why = line && read(given, reasons);
  return line && why ? { ...line, ...(why.taxReason !== null && { taxReason: why.taxReason }) } : undefined;
}

export function readInvoiceFields(given: unknown): InvoiceDraftFields | undefined {
  const found = read(given, header);
  const lines = readLines(given, invoiceLine);
  const early = read(given, { moneyFrom: shapes.date });
  return found && early && lines ? shown({ ...found, lines, moneyFrom: early.moneyFrom ?? undefined }) : undefined;
}

export function shown<Draft extends InvoiceDraftFields>({ moneyFrom, ...draft }: Draft) {
  return { ...draft, ...(moneyFrom && { moneyFrom }) };
}

const columns = `id, revision, customer, invoice_date::text AS date, due_date::text AS "dueDate", currency, reference, note, lines,
  money_from::text AS "moneyFrom"`;

const values = ({ customer, date, dueDate, currency, reference, note, lines, moneyFrom }: InvoiceDraftFields) => [
  customer,
  date,
  dueDate,
  currency,
  reference,
  note,
  JSON.stringify(lines),
  moneyFrom ?? null,
];

const fieldsOf = ({ id, revision, ...fields }: InvoiceDraft): InvoiceDraftFields => ({
  ...fields,
  lines: fields.lines.map((line) => invoiceLine(line)!),
});

async function open(client: PoolClient, tenant: string, id: string, lock = ''): Promise<InvoiceDraft | undefined> {
  const { rows } = await client.query<InvoiceDraft>(
    `SELECT ${columns} FROM invoice_drafts WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL AND approved_at IS NULL ${lock}`,
    [tenant, id],
  );
  return rows[0] && shown(rows[0]);
}

const noted = (client: PoolClient, tenant: string, action: Action, subject: string, { by, now }: Context) =>
  record(client, { tenant, at: now, by, action, subject });

export async function createInvoiceDraft(
  database: Database,
  tenant: string,
  id: string,
  fields: InvoiceDraftFields,
  context: Context,
): Promise<Saved<InvoiceDraft>> {
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO invoice_drafts (tenant_id, id, customer, invoice_date, due_date, currency, reference, note, lines, money_from, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
      [tenant, id, ...values(fields), context.now],
    );
    if (rowCount) await noted(client, tenant, 'invoice_drafted', id, context);
    const draft = await open(client, tenant, id);
    return draft && isDeepStrictEqual(fieldsOf(draft), fields) ? { draft } : { refused: 'changed' };
  });
}

export async function changeInvoiceDraft(
  database: Database,
  tenant: string,
  id: string,
  revision: number,
  fields: InvoiceDraftFields,
  context: Context,
): Promise<Saved<InvoiceDraft>> {
  if (!isUuid(id)) return { refused: 'unknown' };
  return database.withTenant(tenant, async (client) => {
    const draft = await open(client, tenant, id, 'FOR UPDATE');
    if (!draft) return { refused: 'unknown' };
    if (isDeepStrictEqual(fieldsOf(draft), fields)) return { draft };
    if (draft.revision !== revision) return { refused: 'changed' };
    await client.query(
      `UPDATE invoice_drafts SET revision = revision + 1, customer = $3, invoice_date = $4, due_date = $5, currency = $6,
         reference = $7, note = $8, lines = $9, money_from = $10
       WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, ...values(fields)],
    );
    await noted(client, tenant, 'invoice_draft_changed', id, context);
    return { draft: { id, revision: revision + 1, ...fields } };
  });
}

export async function discardInvoiceDraft(database: Database, tenant: string, id: string, context: Context): Promise<boolean> {
  if (!isUuid(id)) return false;
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      'UPDATE invoice_drafts SET discarded_at = $3 WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL AND approved_at IS NULL',
      [tenant, id, context.now],
    );
    if (rowCount) await noted(client, tenant, 'invoice_draft_discarded', id, context);
    return Boolean(rowCount);
  });
}

export async function findInvoiceDraft(database: Database, tenant: string, id: string): Promise<InvoiceDraft | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, (client) => open(client, tenant, id));
}

export async function listInvoiceDrafts(database: Database, tenant: string, after?: string): Promise<InvoiceDraftList> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<InvoiceDraft>(
      `SELECT ${columns} FROM invoice_drafts
       WHERE tenant_id = $1 AND discarded_at IS NULL AND approved_at IS NULL AND ($2::uuid IS NULL OR (created_at, id) <
         (SELECT created_at, id FROM invoice_drafts WHERE tenant_id = $1 AND id = $2))
       ORDER BY created_at DESC, id DESC LIMIT $3`,
      [tenant, after ?? null, most + 1],
    ),
  );
  const drafts = rows.slice(0, most).map(shown);
  return { drafts, next: rows.length > most ? drafts.at(-1)!.id : null };
}
