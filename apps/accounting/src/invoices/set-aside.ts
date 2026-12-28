import type { PoolClient } from 'pg';
import type { By } from '../tax/settings.ts';
import { readPayments, type DeliveryRequest, type SetAside } from './delivery.ts';

const unbooked = `FROM set_aside_payments a
  JOIN sent_invoices s ON s.tenant_id = a.tenant_id AND s.source_id = a.source_id
  WHERE a.tenant_id = $1 AND a.source_id = $2 AND NOT coalesce(s.accepted->'payments' ? a.payment_key, false)`;

const inBooks = `EXISTS (SELECT FROM invoice_payments p JOIN documents x ON x.tenant_id = p.tenant_id AND x.id = p.document_id
  WHERE p.tenant_id = a.tenant_id AND x.source_id = a.source_id AND jsonb_build_array(p.gateway, p.payment_id) = a.payment_key::jsonb)`;

export async function readSetAside(client: PoolClient, tenant: string, invoiceId: string): Promise<SetAside> {
  const { rows } = await client.query<{ key: string; terms: string[] }>(
    `SELECT a.payment_key AS key, array_agg(a.terms_sha256) AS terms ${unbooked} GROUP BY a.payment_key`,
    [tenant, invoiceId],
  );
  return Object.fromEntries(rows.map(({ key, terms }) => [key, terms]));
}

export async function readBookedAfter(client: PoolClient, tenant: string, invoiceId: string, setAside: SetAside): Promise<string[]> {
  if (!Object.keys(setAside).length) return [];
  const { rows } = await client.query<{ key: string }>(`SELECT DISTINCT a.payment_key AS key ${unbooked} AND ${inBooks}`, [tenant, invoiceId]);
  return rows.map(({ key }) => key);
}

export async function setAsidePayments(
  client: PoolClient,
  tenant: string,
  invoiceId: string,
  request: DeliveryRequest,
  note: string,
  { by, now }: By,
): Promise<void> {
  const { rows } = await client.query<{ booked: string[] }>(
    `SELECT array(SELECT jsonb_object_keys(accepted->'payments')) AS booked FROM sent_invoices
     WHERE tenant_id = $1 AND source_id = $2 AND accepted IS NOT NULL`,
    [tenant, invoiceId],
  );
  if (!rows[0]) return;
  const before = await readSetAside(client, tenant, invoiceId);
  for (const { key, terms, id, date, amount, currency } of readPayments(request)) {
    if (rows[0].booked.includes(key) || before[key]?.includes(terms)) continue;
    await client.query(
      `INSERT INTO set_aside_payments (tenant_id, source_id, payment_key, terms_sha256, payment_id, paid_on, amount, currency, note, by, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [tenant, invoiceId, key, terms, id, date, amount, currency, note, by, now],
    );
  }
}

export type Unbooked = { notBooked: number; changed: string[] };

export async function unbookedPayments(
  client: PoolClient,
  tenant: string,
  deliveries: { invoiceId: string; body: string }[],
): Promise<Map<string, Unbooked>> {
  const { rows } = await client.query<{ id: string; booked: string[]; aside: { key: string; terms: string }[] | null }>(
    `SELECT s.source_id AS id, array(SELECT jsonb_object_keys(s.accepted->'payments')) AS booked,
       (SELECT jsonb_agg(jsonb_build_object('key', a.payment_key, 'terms', a.terms_sha256))
        FROM set_aside_payments a WHERE a.tenant_id = s.tenant_id AND a.source_id = s.source_id) AS aside
     FROM sent_invoices s WHERE s.tenant_id = $1 AND s.source_id = ANY($2) AND s.accepted IS NOT NULL`,
    [tenant, deliveries.map(({ invoiceId }) => invoiceId)],
  );
  const bodies = new Map(deliveries.map(({ invoiceId, body }) => [invoiceId, body]));
  return new Map(
    rows.map(({ id, booked, aside }) => {
      const open = readPayments(JSON.parse(bodies.get(id)!) as DeliveryRequest)
        .filter(({ key }) => !booked.includes(key))
        .filter(({ key, terms }) => !aside?.some((left) => left.key === key && left.terms === terms));
      const changed = open.filter(({ key }) => aside?.some((left) => left.key === key)).map((payment) => payment.id);
      return [id, { notBooked: open.length, changed }];
    }),
  );
}

export type PaymentLeftOut = { payment: string; terms: string; amount: string; currency: string; date: string; by: string; at: Date; note: string };

export async function paymentsLeftOut(client: PoolClient, tenant: string, invoiceId: string): Promise<PaymentLeftOut[]> {
  const { rows } = await client.query<PaymentLeftOut>(
    `SELECT payment, terms, amount, currency, date, at, note,
       coalesce((SELECT u.name FROM users u WHERE u.tenant_id = $1 AND u.id::text = latest.by), latest.by) AS by
     FROM (
       SELECT DISTINCT ON (a.payment_key) a.seq, a.payment_key AS payment, a.terms_sha256 AS terms, a.amount, a.currency, a.paid_on::text AS date, a.by, a.at, a.note ${unbooked} AND NOT ${inBooks}
       ORDER BY a.payment_key, a.seq DESC) latest
     ORDER BY seq`,
    [tenant, invoiceId],
  );
  return rows;
}
