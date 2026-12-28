import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { closedThrough, laterLock } from '../books/closes.ts';
import type { Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { dayAfter } from '../dates.ts';
import { copyDues } from '../documents/tax-day.ts';
import { keyOf } from './booking.ts';
import { lockInvoice } from './lock.ts';

export const leftOut = (tenant: string, sourceId: string) => `EXISTS (SELECT FROM documents x
  WHERE x.tenant_id = ${tenant} AND x.source_id = ${sourceId} AND x.removed_at IS NOT NULL)`;

export type Unbooked = { posting: string; date: string; reason: 'PERIOD_CLOSED' | 'LEDGER_REFUSED' };

export async function unbookedSale(client: PoolClient, tenant: string, sourceId: string): Promise<Unbooked | undefined> {
  const { rows } = await client.query<{ posting: string; date: string; refusal: string | null }>(
    `SELECT id AS posting, coalesce(true_date, posting_date)::text AS date, refusal FROM postings p
     WHERE tenant_id = $1 AND external_id = $2 AND state = 'refused' AND NOT EXISTS (SELECT FROM postings q
       WHERE q.tenant_id = $1 AND q.external_id = $2 AND q.state <> 'refused')
       AND NOT ${leftOut('$1', '$3')}
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [tenant, keyOf('inv', sourceId), sourceId],
  );
  if (!rows[0]) return undefined;
  const { posting, date, refusal } = rows[0];
  return { posting, date, reason: refusal?.startsWith('PERIOD_LOCKED') ? 'PERIOD_CLOSED' : 'LEDGER_REFUSED' };
}

export const waitsForItsSale = (posting: string) => `EXISTS (SELECT FROM invoice_payments i
  JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id AND d.source_id IS NOT NULL
  WHERE i.tenant_id = ${posting}.tenant_id AND i.posting_id = ${posting}.id
    AND NOT (SELECT bool_or(s.state = 'booked') FROM sent_invoices v
      JOIN postings s ON s.tenant_id = v.tenant_id AND s.external_id = v.sale_key
      WHERE v.tenant_id = d.tenant_id AND v.source_id = d.source_id))`;

export async function holdSale(client: PoolClient, tenant: string, sourceId: string, reason: Unbooked['reason']): Promise<void> {
  const { rows } = await client.query<{ hash: string; body: string; caller: string; sha: Buffer }>(
    `SELECT s.accepted->>'hash' AS hash, d.body, d.caller, d.body_sha256 AS sha FROM sent_invoices s
     JOIN deliveries d ON d.tenant_id = s.tenant_id AND d.source_id = s.source_id AND d.outcome IN ('ACCEPTED', 'UNCHANGED')
     WHERE s.tenant_id = $1 AND s.source_id = $2
       AND (s.held_hash IS NULL OR EXISTS (SELECT FROM held_resolutions r WHERE r.tenant_id = s.tenant_id
         AND r.source_id = s.source_id AND r.content_sha256 = s.held_hash AND r.resolution = 'dismissed'))
     ORDER BY (d.body::jsonb ->> 'sent_at')::timestamptz DESC NULLS LAST, d.received_at DESC, d.body_sha256 LIMIT 1`,
    [tenant, sourceId],
  );
  if (!rows[0]) return;
  const { hash, body, caller, sha } = rows[0];
  await client.query(
    `INSERT INTO deliveries (tenant_id, source_id, body_sha256, outcome, reason, body, caller)
     VALUES ($1, $2, $3, 'HELD', $4, $5, $6) ON CONFLICT DO NOTHING`,
    [tenant, sourceId, sha, reason, body, caller],
  );
  await client.query(
    `UPDATE sent_invoices SET held_hash = $3, held_reason = $4, held_envelope = false, held_body = $5
     WHERE tenant_id = $1 AND source_id = $2`,
    [tenant, sourceId, hash, reason, sha],
  );
}

export async function holdUnbookedSales(database: Database, tenant: string): Promise<void> {
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ sourceId: string }>(
      `SELECT DISTINCT s.source_id AS "sourceId" FROM postings p
       JOIN sent_invoices s ON s.tenant_id = p.tenant_id AND s.sale_key = p.external_id
         AND (s.held_hash IS NULL OR EXISTS (SELECT FROM held_resolutions r WHERE r.tenant_id = s.tenant_id
           AND r.source_id = s.source_id AND r.content_sha256 = s.held_hash AND r.resolution = 'dismissed'))
       WHERE p.tenant_id = $1 AND p.state = 'refused' AND p.kind = 'invoice' AND NOT EXISTS (SELECT FROM postings q
         WHERE q.tenant_id = p.tenant_id AND q.external_id = p.external_id AND q.state <> 'refused') AND NOT ${leftOut('s.tenant_id', 's.source_id')}`,
      [tenant],
    );
    return rows;
  });
  for (const { sourceId } of found) {
    await database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, sourceId);
      const unbooked = await unbookedSale(client, tenant, sourceId);
      if (unbooked) await holdSale(client, tenant, sourceId, unbooked.reason);
    });
  }
}

export async function bookUnbookedSale(
  client: PoolClient,
  tenant: string,
  sourceId: string,
  { posting, date }: Unbooked,
  { lockedThrough = '', bookOn }: Late,
): Promise<boolean> {
  await lockPostings(client, tenant);
  const closed = laterLock(await closedThrough(client, tenant), lockedThrough);
  const { rows: moved } = await client.query<{ id: string }>(
    `SELECT p.id FROM postings p
     JOIN invoice_payments i ON i.tenant_id = p.tenant_id AND i.posting_id = p.id
     JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id
     WHERE p.tenant_id = $1 AND d.source_id = $2 AND p.state = 'pending' AND p.sent_at IS NULL
       AND p.posting_date <= nullif($3, '')::date`,
    [tenant, sourceId, closed],
  );
  if ((date <= closed || moved.length) && bookOn !== dayAfter(closed)) return false;
  const open = date <= closed ? dayAfter(closed) : date;
  const id = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date)
     VALUES ($1, $2, 'invoice', $3, $4, $5)`,
    [tenant, id, keyOf('inv', sourceId), open, open === date ? null : date],
  );
  await client.query(
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     SELECT tenant_id, $3, position, account_id, side, amount, currency FROM posting_lines
     WHERE tenant_id = $1 AND posting_id = $2`,
    [tenant, posting, id],
  );
  await copyDues(client, tenant, posting, id);
  for (const payment of moved) {
    await client.query('SELECT redate_waiting_payment($1, $2)', [payment.id, dayAfter(closed)]);
  }
  return true;
}
