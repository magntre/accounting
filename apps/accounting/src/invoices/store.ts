import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { keepContact } from './contacts.ts';
import type { Delivery } from './delivery.ts';
import { judgeDelivery, type BookReason, type Kept, type Verdict } from './intake.ts';
import { lockInvoice } from './lock.ts';
import { holdSale, leftOut, unbookedSale } from './unbooked.ts';

export type Book = (client: PoolClient, delivery: Delivery, payments: string[]) => Promise<BookReason | undefined>;

export function keptAfter(kept: Kept, delivery: Delivery, verdict: Verdict): Kept {
  if (verdict.outcome === 'STALE') return kept;
  const { sentAt, contact, content, dueDate } = delivery;
  const newer = sentAt !== undefined && (kept.newestSentAt === undefined || sentAt > kept.newestSentAt);
  const next = { ...kept, newestSentAt: newer ? sentAt : kept.newestSentAt };
  if (verdict.outcome === 'ACCEPTED') return { ...next, accepted: content, held: undefined, dueDate };
  if (verdict.outcome === 'UNCHANGED') return { ...next, held: undefined, dueDate };
  if (verdict.repeat) return next;
  const envelope = sentAt === undefined || !contact;
  return { ...next, held: { hash: content.hash, reason: verdict.reason, envelope } };
}

type Row = {
  newestSentAt: string | null;
  accepted: Kept['accepted'] | null;
  hash: string | null;
  reason: NonNullable<Kept['held']>['reason'] | null;
  envelope: boolean | null;
  dismissed: Kept['dismissed'] | null;
  dueDate: string | null;
  leftOut: boolean;
};

async function readKept(client: PoolClient, tenant: string, invoiceId: string): Promise<Kept> {
  await lockInvoice(client, tenant, invoiceId);
  await client.query('INSERT INTO sent_invoices (tenant_id, source_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    tenant,
    invoiceId,
  ]);
  const { rows } = await client.query<Row>(
    `SELECT newest_sent_at::text AS "newestSentAt", accepted, held_hash AS hash, held_reason AS reason,
       held_envelope AS envelope, due_date::text AS "dueDate",
       (SELECT jsonb_object_agg(r.content_sha256, r.reason) FROM held_resolutions r
        WHERE r.tenant_id = s.tenant_id AND r.source_id = s.source_id AND r.resolution = 'dismissed') AS dismissed, ${leftOut('s.tenant_id', 's.source_id')} AS "leftOut"
     FROM sent_invoices s WHERE tenant_id = $1 AND source_id = $2`,
    [tenant, invoiceId],
  );
  const { newestSentAt, accepted, hash, reason, envelope, dismissed, dueDate, leftOut: left } = rows[0]!;
  return {
    newestSentAt: newestSentAt === null ? undefined : BigInt(newestSentAt),
    accepted: accepted ?? undefined,
    held: hash === null ? undefined : { hash, reason: reason!, envelope: envelope! },
    dismissed: dismissed ?? undefined,
    dueDate: dueDate ?? undefined,
    leftOut: left,
  };
}

export async function keepDelivery(
  client: PoolClient,
  tenant: string,
  caller: string,
  delivery: Delivery,
  body: string,
  book: Book,
  { again = false } = {},
): Promise<Verdict> {
  const { invoiceId, contact } = delivery;
  const kept = await readKept(client, tenant, invoiceId);
  const bookingHeld = kept.held !== undefined && kept.held.hash === kept.accepted?.hash;
  let verdict = again
    ? judgeDelivery({ ...kept, held: undefined, dismissed: undefined }, { ...delivery, again: undefined })
    : judgeDelivery(bookingHeld ? { ...kept, held: undefined } : kept, delivery);
  if (contact && verdict.outcome !== 'STALE') await keepContact(client, tenant, contact);
  if (verdict.outcome === 'ACCEPTED') {
    await client.query('SAVEPOINT booking');
    const reason = await book(client, delivery, verdict.payments);
    if (reason) {
      await client.query('ROLLBACK TO SAVEPOINT booking');
      verdict = { outcome: 'HELD', reason, repeat: false };
    }
  }
  const { newestSentAt, accepted, held, dueDate } = keptAfter(kept, delivery, verdict);
  const hash = createHash('sha256').update(body).digest();
  const newest = verdict.outcome === 'HELD' && (!verdict.repeat || newestSentAt !== kept.newestSentAt);
  await client.query(
    `UPDATE sent_invoices SET newest_sent_at = $3, accepted = $4, held_hash = $5, held_reason = $6, held_envelope = $7,
       held_body = coalesce($8, held_body), due_date = $9
     WHERE tenant_id = $1 AND source_id = $2`,
    [
      tenant,
      invoiceId,
      newestSentAt?.toString(),
      accepted,
      held?.hash,
      held?.reason,
      held?.envelope,
      newest && held?.hash === delivery.content.hash ? hash : null,
      dueDate,
    ],
  );
  await client.query(
    `INSERT INTO deliveries (tenant_id, source_id, body_sha256, outcome, reason, body, caller)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (tenant_id, source_id, body_sha256, outcome, reason) DO UPDATE SET repeats = deliveries.repeats + 1`,
    [
      tenant,
      invoiceId,
      hash,
      verdict.outcome,
      verdict.outcome === 'HELD' ? verdict.reason : '',
      body,
      caller,
    ],
  );
  if (!again && (verdict.outcome === 'ACCEPTED' || verdict.outcome === 'UNCHANGED')) {
    const unbooked = await unbookedSale(client, tenant, invoiceId);
    if (unbooked) await holdSale(client, tenant, invoiceId, unbooked.reason);
  }
  return verdict;
}
