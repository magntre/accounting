import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { formatAmount, knownCurrency } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import type { By } from '../tax/settings.ts';
import { readDelivery, type Delivery, type DeliveryRequest } from './delivery.ts';
import type { IntakeReason, Verdict } from './intake.ts';
import { recordSale } from './record.ts';
import { latestDate } from './service.ts';
import { keepDelivery, lockInvoice } from './store.ts';

export type Held = {
  invoiceId: string;
  number: string;
  date: string;
  total: string;
  currency: string;
  reason: IntakeReason;
};

type Item = { delivery: Delivery; request: DeliveryRequest; body: string; caller: string; reason: IntakeReason };

const open = `held_hash IS NOT NULL AND NOT EXISTS (SELECT FROM held_resolutions r
  WHERE r.tenant_id = s.tenant_id AND r.source_id = s.source_id
    AND r.content_sha256 = s.held_hash AND r.resolution = 'dismissed')`;

const notHeld = refused({ code: 'not_held', message: 'this invoice has nothing held' });

async function itemOf(
  client: PoolClient,
  tenant: string,
  invoiceId: string,
  now: Date,
  latest: string,
): Promise<Item | undefined> {
  const found = await client.query<{ hash: string; reason: IntakeReason }>(
    `SELECT held_hash AS hash, held_reason AS reason FROM sent_invoices s
     WHERE tenant_id = $1 AND source_id = $2 AND ${open}`,
    [tenant, invoiceId],
  );
  if (!found.rows[0]) return undefined;
  const { hash, reason } = found.rows[0];
  const { rows } = await client.query<{ body: string; caller: string }>(
    `SELECT body, caller FROM deliveries WHERE tenant_id = $1 AND source_id = $2 AND outcome = 'HELD'
     ORDER BY received_at DESC`,
    [tenant, invoiceId],
  );
  let item: Item | undefined;
  for (const { body, caller } of rows) {
    const request = JSON.parse(body) as DeliveryRequest;
    const delivery = readDelivery(request, now, latest);
    if ('unreadable' in delivery || delivery.content.hash !== hash) continue;
    if (!item || (delivery.sentAt ?? 0n) > (item.delivery.sentAt ?? 0n)) item = { delivery, request, body, caller, reason };
  }
  if (!item) throw new Error('a held invoice has no delivery');
  return item;
}

async function resolve(
  client: PoolClient,
  tenant: string,
  { delivery, reason }: Item,
  resolution: 'released' | 'dismissed',
  note: string,
  { by, now }: By,
): Promise<void> {
  await client.query(
    `INSERT INTO held_resolutions (tenant_id, source_id, content_sha256, reason, resolution, note, by, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [tenant, delivery.invoiceId, delivery.content.hash, reason, resolution, note, by, now],
  );
}

function shownTotal(total: { amount: string; currency: string } | null): string {
  if (!total || !knownCurrency(total.currency) || !/^-?\d{1,15}$/.test(total.amount)) return '';
  return formatAmount(BigInt(total.amount), total.currency);
}

export function judgeNote(note: string): Refused | undefined {
  if (/^\P{Cc}{1,500}$/u.test(note)) return undefined;
  return refused({ code: 'note', message: 'a note is 1 to 500 characters on one line' });
}

export async function listHeld(database: Database, tenant: string, now: Date): Promise<Held[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT source_id AS id FROM sent_invoices s WHERE tenant_id = $1 AND ${open} ORDER BY source_id`,
      [tenant],
    );
    const latest = await latestDate(client, tenant, now);
    const held: Held[] = [];
    for (const { id } of rows) {
      const item = await itemOf(client, tenant, id, now, latest);
      if (!item) continue;
      const { number, billing_date: date, total } = item.request.invoice!;
      held.push({
        invoiceId: id,
        number: number.replace(/[\p{C}\u2028\u2029]/gu, '').slice(0, 50),
        date: isDate(date) ? date : '',
        total: shownTotal(total),
        currency: total && /^[A-Z]{3}$/.test(total.currency) ? total.currency : '',
        reason: item.reason,
      });
    }
    return held;
  });
}

export async function releaseHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  note: string,
  by: By,
): Promise<Verdict | Refused> {
  return (
    judgeNote(note) ??
    database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, invoiceId);
      const item = await itemOf(client, tenant, invoiceId, by.now, await latestDate(client, tenant, by.now));
      if (!item) return notHeld;
      const book = (within: PoolClient, sent: Delivery, payments: string[]) => recordSale(within, tenant, sent, payments);
      const verdict = await keepDelivery(client, tenant, item.caller, item.delivery, item.body, book, { again: true });
      if (verdict.outcome === 'ACCEPTED' || verdict.outcome === 'UNCHANGED') {
        await resolve(client, tenant, item, 'released', note, by);
      }
      return verdict;
    })
  );
}

export async function dismissHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  note: string,
  by: By,
): Promise<true | Refused> {
  return (
    judgeNote(note) ??
    database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, invoiceId);
      const item = await itemOf(client, tenant, invoiceId, by.now, await latestDate(client, tenant, by.now));
      if (!item) return notHeld;
      await resolve(client, tenant, item, 'dismissed', note, by);
      return true as const;
    })
  );
}
