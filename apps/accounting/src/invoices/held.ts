import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { knownCurrency } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import type { By } from '../tax/settings.ts';
import { codesFor, readDelivery, type Delivery, type DeliveryRequest } from './delivery.ts';
import type { IntakeReason, Verdict } from './intake.ts';
import { recordSale } from './record.ts';
import { latestDate } from './service.ts';
import { keepDelivery, lockInvoice } from './store.ts';

export type Held = {
  invoiceId: string;
  content: string;
  number: string;
  date: string;
  total: string | null;
  currency: string;
  reason: IntakeReason;
};

type Item = {
  delivery: Delivery;
  request: DeliveryRequest;
  body: string;
  caller: string;
  reason: IntakeReason;
  content: string;
};

const open = `held_hash IS NOT NULL AND NOT EXISTS (SELECT FROM held_resolutions r
  WHERE r.tenant_id = s.tenant_id AND r.source_id = s.source_id
    AND r.content_sha256 = s.held_hash AND r.resolution = 'dismissed')`;

const heldDeliveries = `FROM sent_invoices s
  JOIN deliveries d ON d.tenant_id = s.tenant_id AND d.source_id = s.source_id
    AND d.body_sha256 = s.held_body AND d.outcome = 'HELD'
  WHERE s.tenant_id = $1 AND ${open}`;

const notHeld = refused({ code: 'not_held', message: 'this invoice has nothing held' });
const heldChanged = refused({ code: 'held_changed', message: 'another delivery is held now: list it again' });

async function itemOf(
  client: PoolClient,
  tenant: string,
  invoiceId: string,
  now: Date,
  latest: string,
): Promise<Item | undefined> {
  const { rows } = await client.query<{ reason: IntakeReason; content: string; body: string; caller: string }>(
    `SELECT s.held_reason AS reason, s.held_hash AS content, d.body, d.caller ${heldDeliveries} AND s.source_id = $2 LIMIT 1`,
    [tenant, invoiceId],
  );
  if (!rows[0]) return undefined;
  const { reason, content, body, caller } = rows[0];
  const request = JSON.parse(body) as DeliveryRequest;
  const delivery = readDelivery(request, now, latest);
  if ('unreadable' in delivery) throw new Error('a held delivery cannot be read');
  return { delivery, request, body, caller, reason, content };
}

async function resolve(
  client: PoolClient,
  tenant: string,
  { delivery, reason }: Item,
  resolution: 'released' | 'accepted' | 'adopted' | 'dismissed',
  note: string,
  { by, now }: By,
): Promise<void> {
  await client.query(
    `INSERT INTO held_resolutions (tenant_id, source_id, content_sha256, reason, resolution, note, by, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [tenant, delivery.invoiceId, delivery.content.hash, reason, resolution, note, by, now],
  );
}

function readableTotal(total: { amount: string; currency: string } | null): string | null {
  return total && knownCurrency(total.currency) && /^-?\d{1,15}$/.test(total.amount) ? total.amount : null;
}

export function judgeNote(note: string): Refused | undefined {
  if (/^[^\p{Cc}\p{Zl}\p{Zp}]{1,500}$/u.test(note)) return undefined;
  return refused({ code: 'note', message: 'a note is 1 to 500 characters on one line' });
}

export async function listHeld(
  database: Database,
  tenant: string,
  { after = '', limit = 100 }: { after?: string; limit?: number } = {},
): Promise<{ invoices: Held[]; next: string | null }> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string; content: string; reason: IntakeReason; body: string }>(
      `SELECT DISTINCT ON (s.source_id) s.source_id AS id, s.held_hash AS content, s.held_reason AS reason, d.body
         ${heldDeliveries}
         AND s.source_id > $2
       ORDER BY s.source_id LIMIT $3`,
      [tenant, after, limit + 1],
    );
    const invoices = rows.slice(0, limit).map(({ id, content, reason, body }) => {
      const { number, billing_date: date, total } = (JSON.parse(body) as DeliveryRequest).invoice!;
      return {
        invoiceId: id,
        content,
        number: Array.from(number.replace(/[\p{C}\u2028\u2029]/gu, '')).slice(0, 50).join(''),
        date: isDate(date) ? date : '',
        total: readableTotal(total),
        currency: total && /^[A-Z]{3}$/.test(total.currency) ? total.currency : '',
        reason,
      };
    });
    return { invoices, next: rows.length > limit ? invoices.at(-1)!.invoiceId : null };
  });
}

async function onHeld<T>(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  now: Date,
  work: (client: PoolClient, item: Item, latest: string) => Promise<T | Refused>,
): Promise<T | Refused> {
  return (
    judgeNote(note) ??
    database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, invoiceId);
      const latest = await latestDate(client, tenant, now);
      const item = await itemOf(client, tenant, invoiceId, now, latest);
      if (!item) return notHeld;
      return item.content === content ? work(client, item, latest) : heldChanged;
    })
  );
}

async function takeAgain(
  client: PoolClient,
  tenant: string,
  item: Item,
  delivery: Delivery,
  resolution: 'released' | 'accepted',
  note: string,
  by: By,
): Promise<Verdict> {
  const book = (within: PoolClient, sent: Delivery, payments: string[]) => recordSale(within, tenant, sent, payments);
  const verdict = await keepDelivery(client, tenant, item.caller, delivery, item.body, book, { again: true });
  if (verdict.outcome === 'ACCEPTED' || verdict.outcome === 'UNCHANGED') {
    await resolve(client, tenant, item, resolution, note, by);
  }
  return verdict;
}

export async function releaseHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  by: By,
): Promise<Verdict | Refused> {
  return onHeld(database, tenant, invoiceId, content, note, by.now, (client, item) =>
    takeAgain(client, tenant, item, item.delivery, 'released', note, by),
  );
}

const acceptable: IntakeReason[] = ['TAX_RATE', 'NO_TAX_REASON', 'UNPAID_CLOSED'];

export async function acceptHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  codes: string | undefined,
  note: string,
  by: By,
): Promise<Verdict | Refused> {
  return onHeld<Verdict>(database, tenant, invoiceId, content, note, by.now, async (client, item, latest) => {
    if (!acceptable.includes(item.reason)) {
      return refused({ code: 'not_acceptable', message: `an invoice held as ${item.reason} cannot be accepted` });
    }
    const chosen = codes === undefined ? undefined : codesFor(item.request.invoice!.lines, codes);
    if (codes !== undefined && !chosen) {
      return refused({ code: 'codes', message: 'give one code that fits for each line, in order' });
    }
    const accepted = { codes: chosen, unpaid: item.reason === 'UNPAID_CLOSED' };
    const delivery = readDelivery(item.request, by.now, latest, accepted) as Delivery;
    return takeAgain(client, tenant, item, delivery, 'accepted', note, by);
  });
}

export async function dismissHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  by: By,
  { adopt = false } = {},
): Promise<true | Refused> {
  return onHeld<true>(database, tenant, invoiceId, content, note, by.now, async (client, item) => {
    if (adopt) {
      if (item.reason !== 'CHANGED' && item.reason !== 'PAYMENT_REMOVED') {
        return refused({ code: 'not_booked', message: 'only a change to a booked invoice can be adopted' });
      }
      await client.query(
        `UPDATE sent_invoices SET accepted = $3, held_hash = NULL, held_reason = NULL, held_envelope = NULL
         WHERE tenant_id = $1 AND source_id = $2`,
        [tenant, invoiceId, { ...item.delivery.content, byHand: true }],
      );
    }
    await resolve(client, tenant, item, adopt ? 'adopted' : 'dismissed', note, by);
    return true;
  });
}
