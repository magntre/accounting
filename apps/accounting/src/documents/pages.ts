import type { DocumentDetail, DocumentList, DocumentPayment, DocumentRow, Money } from '../../../../libs/api/src/routes.ts';
import { cursorOf, placeOf } from '../bank/pages.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { openPage, type Stored } from '../reports/owed.ts';
import type { Kind } from './items.ts';

const documentsAPage = 100;
const documentsARequest = 1000;
const everyDate = '9999-12-31';

export type Held = Stored & { sent: boolean };

export function shown({ id, number, party, date, dueDate, sent, currency, total, paid, notBooked }: Held): DocumentRow {
  const money = (amount: bigint): Money => ({ amount: String(amount), currency });
  return {
    id,
    number,
    party,
    date,
    dueDate,
    sent,
    currency,
    decimals: decimalsOf(currency) ?? null,
    total: money(BigInt(total)),
    paid: money(BigInt(paid)),
    owing: money(BigInt(total) - BigInt(paid)),
    notBooked: money(BigInt(notBooked)),
  };
}

export async function documentList(
  database: Database,
  tenant: string,
  kind: Kind,
  before?: string,
  size = documentsAPage,
  most = documentsARequest,
): Promise<DocumentList> {
  const from = before === undefined ? undefined : placeOf(before);
  const rows = await database.withTenant(tenant, async (client) => {
    const found = await client.query<Held & { open: boolean }>(openPage, [tenant, everyDate, kind, from?.date ?? null, from?.id ?? null, most + 1]);
    return found.rows;
  });
  const found: Held[] = [];
  let looked = 0;
  while (looked < Math.min(rows.length, most) && found.length < size) {
    if (rows[looked].open) found.push(rows[looked]);
    looked += 1;
  }
  return { documents: found.map(shown), next: looked < rows.length ? cursorOf(rows[looked - 1]) : null };
}

type Payment = { date: string; amount: string; from: DocumentPayment['from']; booked: DocumentPayment['booked'] };

const booked = `CASE
    WHEN EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked') THEN 'reversed'
    WHEN p.state IN ('refused', 'conflicted') THEN 'not_booked'
    ELSE p.state END`;

export async function documentDetail(
  database: Database,
  tenant: string,
  kind: Kind,
  id: string,
): Promise<DocumentDetail | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query<Held>(
      `SELECT d.id, d.kind, d.number, d.party, d.document_date::text AS date, coalesce(s.due_date, d.due_date)::text AS "dueDate",
         d.currency, d.source_id IS NOT NULL AS sent, coalesce(sum(l.gross), 0)::text AS total
       FROM documents d LEFT JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       LEFT JOIN sent_invoices s ON s.tenant_id = d.tenant_id AND s.source_id = d.source_id
       WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = $3 AND d.removed_at IS NULL
       GROUP BY d.tenant_id, d.id, s.due_date`,
      [tenant, id, kind],
    );
    if (!found.rows.length) return undefined;
    const { rows } = await client.query<Payment>(
      `SELECT x.date::text AS date, x.amount::text AS amount, x.source AS "from", ${booked} AS booked
       FROM (
         SELECT q.posting_date AS date, a.amount, 'bank' AS source, m.posting_id FROM allocations a
         JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
         JOIN postings q ON q.tenant_id = m.tenant_id AND q.id = m.posting_id
         WHERE a.tenant_id = $1 AND a.document_id = $2 AND q.state <> 'refused'
         UNION ALL
         SELECT i.paid_on, i.amount, 'sender', i.posting_id FROM invoice_payments i
         WHERE i.tenant_id = $1 AND i.document_id = $2
       ) x JOIN postings p ON p.tenant_id = $1 AND p.id = x.posting_id
       ORDER BY x.date, x.amount, x.posting_id`,
      [tenant, id],
    );
    const sum = (states: DocumentPayment['booked'][]) =>
      String(rows.filter((row) => states.includes(row.booked)).reduce((total, { amount }) => total + BigInt(amount), 0n));
    const document = { ...found.rows[0], paid: sum(['booked', 'pending']), notBooked: sum(['not_booked']) };
    const { currency } = document;
    return {
      ...shown(document),
      payments: rows.map(({ amount, ...payment }) => ({ ...payment, amount: { amount, currency } })),
    };
  });
}
