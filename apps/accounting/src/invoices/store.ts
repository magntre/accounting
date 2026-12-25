import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { keepContact } from './contacts.ts';
import type { Delivery } from './delivery.ts';
import { judgeDelivery, type BookReason, type Kept, type Verdict } from './intake.ts';

export type Book = (client: PoolClient, delivery: Delivery, payments: string[]) => Promise<BookReason | undefined>;

export function keptAfter(kept: Kept, delivery: Delivery, verdict: Verdict): Kept {
  if (verdict.outcome === 'STALE') return kept;
  const { sentAt, contact, content } = delivery;
  const newer = sentAt !== undefined && (kept.newestSentAt === undefined || sentAt > kept.newestSentAt);
  const next = { ...kept, newestSentAt: newer ? sentAt : kept.newestSentAt };
  if (verdict.outcome === 'ACCEPTED') {
    return { ...next, accepted: kept.accepted?.byHand ? { ...content, byHand: true } : content, held: undefined };
  }
  if (verdict.outcome === 'UNCHANGED') return { ...next, held: undefined };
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
  booked: boolean;
};

export async function lockInvoice(client: PoolClient, tenant: string, invoiceId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`invoice ${tenant} ${invoiceId}`]);
}

async function readKept(client: PoolClient, tenant: string, invoiceId: string): Promise<Kept & { booked: boolean }> {
  await lockInvoice(client, tenant, invoiceId);
  await client.query('INSERT INTO sent_invoices (tenant_id, source_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    tenant,
    invoiceId,
  ]);
  const { rows } = await client.query<Row>(
    `SELECT newest_sent_at::text AS "newestSentAt", accepted, held_hash AS hash, held_reason AS reason,
       held_envelope AS envelope,
       (SELECT jsonb_object_agg(r.content_sha256, r.reason) FROM held_resolutions r
        WHERE r.tenant_id = s.tenant_id AND r.source_id = s.source_id AND r.resolution = 'dismissed') AS dismissed,
       EXISTS (SELECT FROM documents d WHERE d.tenant_id = s.tenant_id AND d.source_id = s.source_id) AS booked
     FROM sent_invoices s WHERE tenant_id = $1 AND source_id = $2`,
    [tenant, invoiceId],
  );
  const { newestSentAt, accepted, hash, reason, envelope, dismissed, booked } = rows[0]!;
  return {
    newestSentAt: newestSentAt === null ? undefined : BigInt(newestSentAt),
    accepted: accepted ?? undefined,
    held: hash === null ? undefined : { hash, reason: reason!, envelope: envelope! },
    dismissed: dismissed ?? undefined,
    booked,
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
  const read = (kept.booked && kept.accepted && delivery.onceBooked?.(kept.accepted)) || delivery;
  let verdict = judgeDelivery(again ? { ...kept, held: undefined } : kept, read);
  if (contact && verdict.outcome !== 'STALE') await keepContact(client, tenant, contact);
  if (verdict.outcome === 'ACCEPTED') {
    await client.query('SAVEPOINT booking');
    const reason = await book(client, read, verdict.payments);
    if (reason) {
      await client.query('ROLLBACK TO SAVEPOINT booking');
      verdict = { outcome: 'HELD', reason, repeat: false };
    }
  }
  const { newestSentAt, accepted, held } = keptAfter(kept, read, verdict);
  const hash = createHash('sha256').update(body).digest();
  const newest = verdict.outcome === 'HELD' && (!verdict.repeat || newestSentAt !== kept.newestSentAt);
  await client.query(
    `UPDATE sent_invoices SET newest_sent_at = $3, accepted = $4, held_hash = $5, held_reason = $6, held_envelope = $7,
       held_body = coalesce($8, held_body)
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
  return verdict;
}
