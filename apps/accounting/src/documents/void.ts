import type { PoolClient } from 'pg';
import { bookingDay, dayToName, type Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { closedThrough, laterLock } from '../books/closes.ts';
import { insertReversal, reversalKey, type Original } from '../books/reversal.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { billKey, typedKey } from '../invoices/booking.ts';
import type { Send } from '../books/submit-opening.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { creditsHeld } from './credited.ts';

type Booked = Pick<Original, 'id' | 'key' | 'date' | 'state'> & { lockedThrough: string | null; reversed: boolean };

type Reversible = { actions: readonly string[]; booking: { state: string }; date: string; bookedOn?: string; voided?: unknown };

export const reversible = ({ actions, booking, voided }: Reversible) => actions.includes('void') && booking.state === 'booked' && !voided;

export const reversalDay = (document: Reversible, late: Late) =>
  reversible(document) ? dayToName(document.bookedOn ?? document.date, late) : undefined;

export async function withClosedReversalDay<T extends Reversible>(database: Database, tenant: string, document: T): Promise<T & { voidOn?: string }> {
  if (!reversible(document)) return document;
  const lockedThrough = await database.withTenant(tenant, (client) => closedThrough(client, tenant));
  const voidOn = reversalDay(document, { lockedThrough });
  return { ...document, ...(voidOn && { voidOn }) };
}

export const paidAlready = `SELECT FROM allocations a
  JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
  WHERE a.tenant_id = $1 AND a.document_id = $2`;

export const disputedBooking = `SELECT FROM postings WHERE tenant_id = $1 AND external_id IN ($2, $3) AND state = 'conflicted'`;

export type Voided = { id: string } | Refused | { unknown: true };

const kinds = {
  bill: { drafts: 'bill_drafts', key: billKey, notHere: 'this is an open item, not a bill approved here: an operator removes it' },
  invoice: { drafts: 'invoice_drafts', key: typedKey, notHere: 'this invoice was not raised here, so it cannot be voided here' },
} as const;

export type VoidKind = keyof typeof kinds;

export const bookingKey = (kind: VoidKind, id: string) => kinds[kind].key(id);

export async function voidDocument(
  database: Database,
  send: Send | null,
  tenant: string,
  { kind, id, reason, ...late }: { kind: VoidKind; id: string; reason: string } & Late,
  { by, now }: { by: Actor; now: Date },
): Promise<Voided> {
  if (!isUuid(id)) return { unknown: true };
  const voided = await database.withTenant(tenant, async (client): Promise<Voided> => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const { rows } = await client.query<{ removed: boolean; before: boolean; approved: boolean; paid: boolean; credited: boolean }>(
      `SELECT d.removed_at IS NOT NULL AS removed,
         EXISTS (SELECT FROM document_voids v WHERE v.tenant_id = d.tenant_id AND v.document_id = d.id) AS before,
         EXISTS (SELECT FROM ${kinds[kind].drafts} b WHERE b.tenant_id = d.tenant_id AND b.id = d.id AND b.approved_at IS NOT NULL) AS approved,
         EXISTS (${paidAlready}) AS paid,
         EXISTS (SELECT FROM (${creditsHeld}) c WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id) AS credited
       FROM documents d WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = $3`,
      [tenant, id, kind],
    );
    const document = rows.at(0);
    if (!document || (document.removed && !document.before)) return { unknown: true };
    if (document.paid) return refused({ code: `${kind}_paid`, message: `a payment is recorded on this ${kind}: undo that first` });
    if (document.credited) return refused({ code: `${kind}_credited`, message: `a credit note is recorded on this ${kind}, so it cannot be voided` });
    if (!document.approved) return refused({ code: 'open_item', message: kinds[kind].notHere });
    const undone = await reverse(client, tenant, kind, id, late);
    if (undone) return undone;
    if (document.before) return { id };
    await client.query('INSERT INTO document_voids (tenant_id, document_id, reason, voided_at) VALUES ($1, $2, $3, $4)', [tenant, id, reason, now]);
    await client.query('UPDATE documents SET removed_at = $3 WHERE tenant_id = $1 AND id = $2', [tenant, id, now]);
    await record(client, { tenant, at: now, by, action: 'document_voided', subject: id });
    return { id };
  });
  if ('id' in voided) await send?.(tenant);
  return voided;
}

async function reverse(client: PoolClient, tenant: string, kind: VoidKind, id: string, late: Late): Promise<Refused | undefined> {
  const key = bookingKey(kind, id);
  const keys = [tenant, key, reversalKey(key)];
  if ((await client.query(disputedBooking, keys)).rowCount) {
    return refused({ code: 'conflicted', message: `the books hold another entry for this ${kind}: an operator has to settle it first` });
  }
  const { rows } = await client.query<Booked>(
    `SELECT p.id, p.external_id AS key, p.state, p.posting_date::text AS date,
       (SELECT max(substring(r.refusal from 'through (\\d{4}-\\d{2}-\\d{2})')) FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.external_id = $3) AS "lockedThrough",
       EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.external_id = $3
         AND (r.state <> 'refused' OR r.refusal LIKE 'ALREADY_REVERSED%')) AS reversed
     FROM postings p WHERE p.tenant_id = $1 AND p.external_id = $2 AND p.state <> 'refused'`,
    keys,
  );
  const booked = rows.at(0);
  if (!booked || booked.reversed) return undefined;
  if (booked.state === 'pending') {
    return refused({ code: 'not_booked', message: `the books have not answered for this ${kind} yet: try again shortly` });
  }
  const lockedThrough = late.ledgerUnread
    ? laterLock(late.lockedThrough ?? '', booked.lockedThrough ?? '')
    : late.lockedThrough ?? booked.lockedThrough ?? undefined;
  const booking = bookingDay(booked.date, { ...late, lockedThrough });
  if ('refused' in booking) return booking;
  await insertReversal(client, tenant, { id: booked.id, key: booked.key, ...booking });
}
