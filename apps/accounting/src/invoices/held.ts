import type { PoolClient } from 'pg';
import type { Late } from '../books/first-open-day.ts';
import { openingDate } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { knownCurrency } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { typedInvoice } from '../documents/unheld.ts';
import type { By } from '../tax/settings.ts';
import { sameName } from './contacts.ts';
import { gatewayCode, readDelivery, type Delivery, type DeliveryRequest } from './delivery.ts';
import type { IntakeReason, Verdict } from './intake.ts';
import { NoRoleAccount, NotBookable, recordSale, untouched } from './record.ts';
import { latestDate } from './service.ts';
import { lockInvoice } from './lock.ts';
import { readBookedAfter, readSetAside, setAsidePayments, unbookedPayments } from './set-aside.ts';
import { keepDelivery } from './store.ts';
import { bookUnbookedSale, leftOut, unbookedSale } from './unbooked.ts';

export type Held = {
  invoiceId: string;
  content: string;
  number: string;
  customer: string;
  date: string;
  total: string | null;
  currency: string;
  reason: IntakeReason | 'PAID_BEFORE_OPENING' | 'PAYMENT_LEFT_OUT_BEFORE';
  alike: string[];
  dismissable: boolean;
  booked: boolean;
  leftBefore: string[];
  leavesOut: number;
  leavable: boolean;
  gateways: GatewayNeeded[];
};

type GatewayNeeded = { gateway: string; currency: string };

export type LeftOut = Pick<Held, 'number' | 'customer' | 'date' | 'total' | 'currency'>;

type Item = {
  delivery: Delivery;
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

const unrecorded = `${untouched} AND NOT EXISTS (SELECT FROM invoice_payments i
  WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id)`;

const notHeld = refused({ code: 'not_held', message: 'this invoice has nothing held' });
const heldChanged = refused({ code: 'held_changed', message: 'another delivery is held now: list it again' });

const onlyBooked = refused({ code: 'not_booked', message: 'this invoice is taken but not booked: it can only be booked' });

async function isAccepted(client: PoolClient, tenant: string, invoiceId: string, content: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT FROM sent_invoices WHERE tenant_id = $1 AND source_id = $2 AND accepted->>'hash' = $3`,
    [tenant, invoiceId, content],
  );
  return !!rowCount;
}

async function heldAs(client: PoolClient, tenant: string, invoiceId: string, reason: IntakeReason): Promise<Verdict> {
  await client.query('UPDATE sent_invoices SET held_reason = $3 WHERE tenant_id = $1 AND source_id = $2', [
    tenant,
    invoiceId,
    reason,
  ]);
  return { outcome: 'HELD', reason, repeat: false };
}

async function clearHeld(client: PoolClient, tenant: string, invoiceId: string): Promise<void> {
  await client.query(
    'UPDATE sent_invoices SET held_hash = NULL, held_reason = NULL, held_envelope = NULL WHERE tenant_id = $1 AND source_id = $2',
    [tenant, invoiceId],
  );
}

async function itemOf(
  client: PoolClient,
  tenant: string,
  invoiceId: string,
  now: Date,
): Promise<Item | undefined> {
  const { rows } = await client.query<{ reason: IntakeReason; content: string; body: string; caller: string }>(
    `SELECT s.held_reason AS reason, s.held_hash AS content, d.body, d.caller ${heldDeliveries} AND s.source_id = $2 LIMIT 1`,
    [tenant, invoiceId],
  );
  if (!rows[0]) return undefined;
  const { reason, content, body, caller } = rows[0];
  const request = JSON.parse(body) as DeliveryRequest;
  const setAside = await readSetAside(client, tenant, invoiceId);
  const delivery = readDelivery(request, now, await latestDate(client, tenant, now), setAside, await readBookedAfter(client, tenant, invoiceId, setAside));
  if ('unreadable' in delivery) throw new Error('a held delivery cannot be read');
  return { delivery, body, caller, reason, content };
}

async function resolve(
  client: PoolClient,
  tenant: string,
  { delivery, reason, content }: Item,
  resolution: 'released' | 'dismissed' | 'left_out',
  note: string,
  { by, now }: By,
): Promise<void> {
  await client.query(
    `INSERT INTO held_resolutions (tenant_id, source_id, content_sha256, reason, resolution, note, by, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [tenant, delivery.invoiceId, content, reason, resolution, note, by, now],
  );
}

async function leaveOutPayments(client: PoolClient, tenant: string, item: Item, note: string, by: By): Promise<void> {
  const { invoiceId } = item.delivery;
  const request = JSON.parse(item.body) as DeliveryRequest;
  await setAsidePayments(client, tenant, invoiceId, request, note, by);
  const setAside = await readSetAside(client, tenant, invoiceId);
  const bookedAfter = await readBookedAfter(client, tenant, invoiceId, setAside);
  const rest = readDelivery(request, by.now, await latestDate(client, tenant, by.now), setAside, bookedAfter);
  if ('unreadable' in rest) return;
  if (rest.removed && item.reason !== 'PAYMENT_REMOVED') {
    await client.query(`UPDATE sent_invoices SET held_hash = $3, held_reason = 'PAYMENT_REMOVED' WHERE tenant_id = $1 AND source_id = $2`, [
      tenant,
      invoiceId,
      rest.content.hash,
    ]);
    return;
  }
  if (rest.content.hash === item.delivery.content.hash) return;
  const booked = await client.query(
    `SELECT FROM sent_invoices WHERE tenant_id = $1 AND source_id = $2 AND accepted->>'hash' = $3`,
    [tenant, invoiceId, rest.content.hash],
  );
  if (!booked.rowCount) await resolve(client, tenant, { ...item, delivery: rest, content: rest.content.hash }, 'dismissed', note, by);
}

function readableTotal(total: { amount: string; currency: string } | null): string | null {
  return total && knownCurrency(total.currency) && /^-?\d{1,15}$/.test(total.amount) ? total.amount : null;
}

export function oneLine(text: unknown, most: number): string {
  return typeof text === 'string' ? Array.from(text.replace(/[\p{C}\u2028\u2029]/gu, '')).slice(0, most).join('') : '';
}

export function judgeNote(note: string): Refused | undefined {
  if (/^[^\p{Cc}\p{Zl}\p{Zp}]{1,500}$/u.test(note)) return undefined;
  return refused({ code: 'note', message: 'a note is 1 to 500 characters on one line' });
}

export function unpaidTotal(body: string, date: string, currency: string, openedOn: string | undefined): bigint {
  const { invoice, payments, credit_notes, applied_credits, refunds } = JSON.parse(body) as DeliveryRequest;
  const settled = [payments, credit_notes, applied_credits, refunds].some((given) => given.length);
  if (!invoice || settled || !isDate(invoice.billing_date) || invoice.billing_date > date || (openedOn && invoice.billing_date <= openedOn)) return 0n;
  const total = invoice.total?.currency === currency ? readableTotal(invoice.total) : null;
  return total ? BigInt(total) : 0n;
}

export type HeldSale = { date: string; total: bigint; tax: bigint | null };

export function heldSale(body: string, date: string, currency: string, openedOn: string | undefined): HeldSale | undefined {
  const total = unpaidTotal(body, date, currency, openedOn);
  if (!total) return undefined;
  const { billing_date: billed, tax_total: taxed, lines } = (JSON.parse(body) as DeliveryRequest).invoice!;
  const minor = (money: { amount: string; currency: string } | null | undefined) => {
    const read = money?.currency === currency ? readableTotal(money) : null;
    return read === null ? null : BigInt(read);
  };
  const amounts = Array.isArray(lines) ? lines.map((line) => ({ net: minor(line?.net), tax: minor(line?.tax) })) : null;
  const said = minor(taxed);
  const adds = amounts !== null && said !== null && amounts.every(({ net, tax }) => net !== null && tax !== null)
    && amounts.reduce((sum, { tax }) => sum + tax!, 0n) === said
    && amounts.reduce((sum, { net }) => sum + net!, said) === total;
  return { date: billed, total, tax: adds ? said : null };
}

export async function heldSales(client: PoolClient, tenant: string, date: string, currency: string, openedOn: string | undefined): Promise<HeldSale[]> {
  const { rows } = await client.query<{ body: string }>(
    `SELECT DISTINCT ON (s.source_id) d.body ${heldDeliveries}
       AND s.held_reason NOT IN ('NUMBER_IN_USE', 'BEFORE_OPENING_UNMATCHED')
       AND NOT EXISTS (SELECT FROM documents x WHERE x.tenant_id = s.tenant_id AND x.source_id = s.source_id)`,
    [tenant],
  );
  return rows.flatMap(({ body }) => heldSale(body, date, currency, openedOn) ?? []);
}

export async function countHeld(client: PoolClient, tenant: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(DISTINCT s.source_id)::int AS count ${heldDeliveries}`,
    [tenant],
  );
  return rows[0]!.count;
}

function shown(body: string): LeftOut {
  const { contact, invoice } = JSON.parse(body) as DeliveryRequest;
  const { number, billing_date: date, total } = invoice!;
  return {
    number: oneLine(number, 50),
    customer: oneLine(contact?.name, 100),
    date: isDate(date) ? date : '',
    total: readableTotal(total),
    currency: total && /^[A-Z]{3}$/.test(total.currency) ? total.currency : '',
  };
}

function heldFor(reason: IntakeReason, body: string, openedOn: string | null): Held['reason'] {
  if (reason !== 'BEFORE_OPENING_UNMATCHED' || !openedOn) return reason;
  const { payments } = JSON.parse(body) as DeliveryRequest;
  return payments.some(({ date }) => date <= openedOn) ? 'PAID_BEFORE_OPENING' : reason;
}

const squashed = (column: string) => `lower(regexp_replace(${column}, '\\s', '', 'g'))`;

async function alikeOpenItems(client: PoolClient, tenant: string, openedOn: string | null, held: readonly (LeftOut & { invoiceId: string })[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (!held.length) return found;
  const { rows } = await client.query<{ of: string; number: string; takes: boolean }>(
    `SELECT h.of, o.number, (o.free AND o.number = h.number AND o.currency = h.currency AND o.total = h.total) AS takes FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::numeric[]) h(of, number, party, currency, total)
     JOIN (SELECT d.number, d.party, d.currency, sum(l.gross) AS total, ${untouched} AS free FROM documents d
       JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       WHERE d.tenant_id = $1 AND d.kind = 'invoice' AND d.source_id IS NULL AND NOT ${typedInvoice('d')} AND d.removed_at IS NULL AND d.document_date <= $7
       GROUP BY d.tenant_id, d.id) o
     ON ${squashed('o.number')} = ${squashed('h.number')}
       OR (${sameName('o.party')} = ${sameName('h.party')} AND o.currency = h.currency AND o.total = h.total)
     ORDER BY o.number`,
    [
      tenant,
      held.map((one) => one.invoiceId),
      held.map((one) => one.number),
      held.map((one) => one.customer),
      held.map((one) => one.currency),
      held.map((one) => one.total),
      openedOn,
    ],
  );
  for (const { of, number } of rows) found.set(of, [...(found.get(of) ?? []), number].slice(0, 3));
  for (const { invoiceId } of held) {
    if (rows.filter(({ of, takes }) => of === invoiceId && takes).length === 1) found.delete(invoiceId);
  }
  return found;
}

async function leftToOldSystem(client: PoolClient, tenant: string): Promise<{ count: number; invoices: LeftOut[] }> {
  const { rows } = await client.query<{ count: number; body: string }>(
    `SELECT l.count, d.body FROM (
       SELECT count(*) OVER ()::int AS count, s.tenant_id, s.source_id, s.unbooked_number FROM sent_invoices s
       WHERE s.tenant_id = $1 AND s.unbooked_number IS NOT NULL
         AND NOT EXISTS (SELECT FROM documents x WHERE x.tenant_id = s.tenant_id AND x.source_id = s.source_id)
       ORDER BY s.unbooked_number LIMIT 100) l
     CROSS JOIN LATERAL (SELECT body FROM deliveries d WHERE d.tenant_id = l.tenant_id AND d.source_id = l.source_id
       AND d.outcome IN ('ACCEPTED', 'UNCHANGED') ORDER BY d.received_at DESC LIMIT 1) d
     ORDER BY l.unbooked_number`,
    [tenant],
  );
  return { count: rows[0]?.count ?? 0, invoices: rows.map(({ body }) => shown(body)) };
}

export function unmapped(body: string, mapped: ReadonlySet<string>): GatewayNeeded[] {
  const { invoice, payments = [] } = JSON.parse(body) as DeliveryRequest;
  const needed = new Map<string, GatewayNeeded>();
  for (const { gateway, amount, applied_amount } of payments) {
    const currency = (applied_amount ?? amount)?.currency;
    const key = `${gateway} ${currency}`;
    if (currency && currency === invoice?.total?.currency && gatewayCode.test(gateway) && !mapped.has(key)) needed.set(key, { gateway, currency });
  }
  return [...needed.values()];
}

export async function listHeld(
  database: Database,
  tenant: string,
  { after = '', limit = 100 }: { after?: string; limit?: number } = {},
): Promise<{ invoices: Held[]; next: string | null; openedOn: string | null; leftOut: { count: number; invoices: LeftOut[] } }> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string; content: string; reason: IntakeReason; accepted: boolean | null; booked: boolean; body: string }>(
      `SELECT DISTINCT ON (s.source_id) s.source_id AS id, s.held_hash AS content, s.held_reason AS reason,
         s.accepted->>'hash' = s.held_hash AS accepted, d.body,
         EXISTS (SELECT FROM documents x WHERE x.tenant_id = s.tenant_id AND x.source_id = s.source_id)
           AND (EXISTS (SELECT FROM postings p WHERE p.tenant_id = s.tenant_id AND p.external_id = s.sale_key AND p.state NOT IN ('refused', 'conflicted'))
             OR NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = s.tenant_id AND p.external_id = s.sale_key)) AS booked
         ${heldDeliveries}
         AND s.source_id > $2
       ORDER BY s.source_id LIMIT $3`,
      [tenant, after, limit + 1],
    );
    const bookedOnly = new Set<string>();
    const leavable = new Set<string>();
    for (const { id, accepted } of rows.slice(0, limit)) {
      if (!accepted || !(await unbookedSale(client, tenant, id))) continue;
      bookedOnly.add(id);
      const free = await client.query(`SELECT FROM documents d WHERE d.tenant_id = $1 AND d.source_id = $2 AND ${unrecorded}`, [tenant, id]);
      if (free.rowCount) leavable.add(id);
    }
    const openedOn = (await openingDate(client, tenant)) ?? null;
    const page = rows.slice(0, limit).map(({ id, content, reason, body, booked }) => ({ invoiceId: id, content, ...shown(body), reason: heldFor(reason, body, openedOn), dismissable: !bookedOnly.has(id), booked, leavable: leavable.has(id) }));
    const alike = await alikeOpenItems(client, tenant, openedOn, page.filter(({ reason }) => reason === 'BEFORE_OPENING_UNMATCHED'));
    const unbooked = await unbookedPayments(client, tenant, rows.slice(0, limit).map(({ id, body }) => ({ invoiceId: id, body })));
    const accounts = await client.query<{ key: string }>("SELECT DISTINCT gateway || ' ' || currency AS key FROM gateways WHERE tenant_id = $1", [tenant]);
    const mapped = new Set(accounts.rows.map(({ key }) => key));
    const needed = new Map(rows.slice(0, limit).map(({ id, body }) => [id, unmapped(body, mapped)]));
    const invoices: Held[] = page.map((one) => {
      const found = unbooked.get(one.invoiceId);
      const leftBefore = one.reason === 'DISMISSED_BEFORE' ? (found?.changed ?? []) : [];
      const reason = leftBefore.length ? 'PAYMENT_LEFT_OUT_BEFORE' : one.reason;
      return { ...one, reason, alike: alike.get(one.invoiceId) ?? [], leftBefore, leavesOut: found?.notBooked ?? 0, gateways: needed.get(one.invoiceId)! };
    });
    return {
      invoices,
      next: rows.length > limit ? invoices.at(-1)!.invoiceId : null,
      openedOn,
      leftOut: after ? { count: 0, invoices: [] } : await leftToOldSystem(client, tenant),
    };
  });
}

async function takeBack(client: PoolClient, tenant: string, invoiceId: string): Promise<boolean | 'number_taken'> {
  const out = await client.query(`SELECT WHERE ${leftOut('$1', '$2')}`, [tenant, invoiceId]);
  if (!out.rowCount) return false;
  const { rowCount } = await client.query(
    `UPDATE documents d SET removed_at = NULL WHERE d.tenant_id = $1 AND d.source_id = $2
       AND NOT EXISTS (SELECT FROM documents x WHERE x.tenant_id = d.tenant_id AND x.id <> d.id AND x.number = d.number
         AND x.removed_at IS NULL AND (x.source_id IS NOT NULL OR x.kind = d.kind AND (x.party = d.party OR ${typedInvoice('x')})))
       AND NOT EXISTS (SELECT FROM sent_invoices s WHERE s.tenant_id = d.tenant_id AND s.source_id <> d.source_id
         AND s.unbooked_number = d.number)`,
    [tenant, invoiceId],
  );
  return rowCount ? true : 'number_taken';
}

export async function leaveOutHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  by: By,
): Promise<true | Refused> {
  return (
    judgeNote(note) ??
    database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, invoiceId);
      const item = await itemOf(client, tenant, invoiceId, by.now);
      if (!item) return notHeld;
      if (item.content !== content) return heldChanged;
      if (!(await unbookedSale(client, tenant, invoiceId)) || !(await isAccepted(client, tenant, invoiceId, content))) {
        return refused({ code: 'not_leavable', message: 'only an invoice the ledger refused is left out: dismiss any other' });
      }
      const { rowCount } = await client.query(
        `UPDATE documents d SET removed_at = $3 WHERE d.tenant_id = $1 AND d.source_id = $2 AND ${unrecorded}`,
        [tenant, invoiceId, by.now],
      );
      if (!rowCount) {
        return refused({ code: 'recorded', message: 'a payment, credit note or refund of it is recorded: it has to be booked' });
      }
      await resolve(client, tenant, item, 'left_out', note, by);
      await clearHeld(client, tenant, invoiceId);
      return true as const;
    })
  );
}

export async function releaseHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  by: By,
  maxAgeDays: number,
  late: Late = {},
): Promise<(Verdict & { matched?: string }) | { outcome: 'HELD'; reason: Held['reason']; repeat: boolean } | Refused> {
  const bad = judgeNote(note);
  if (bad) return bad;
  const released = database.withTenant(tenant, async (client) => {
    await lockInvoice(client, tenant, invoiceId);
    const item = await itemOf(client, tenant, invoiceId, by.now);
    if (!item) return notHeld;
    if (item.content !== content) return heldChanged;
    await client.query('SAVEPOINT release');
    const back = await takeBack(client, tenant, invoiceId);
    if (back === 'number_taken') return heldAs(client, tenant, invoiceId, 'NUMBER_IN_USE');
    const unbooked = await unbookedSale(client, tenant, invoiceId);
    const sale = back || item.reason === 'PERIOD_CLOSED' || item.reason === 'LEDGER_REFUSED' ? unbooked : undefined;
    if (sale && !(await bookUnbookedSale(client, tenant, invoiceId, sale, late))) {
      await client.query('ROLLBACK TO SAVEPOINT release');
      return heldAs(client, tenant, invoiceId, 'PERIOD_CLOSED');
    }
    if (sale && (await isAccepted(client, tenant, invoiceId, content))) {
      await resolve(client, tenant, item, 'released', note, by);
      await clearHeld(client, tenant, invoiceId);
      return { outcome: 'UNCHANGED' as const };
    }
    const pressed: { matched?: string } = {};
    const book = (within: PoolClient, sent: Delivery, payments: string[]) =>
      recordSale(within, tenant, sent, payments, maxAgeDays, late, pressed);
    const verdict = await keepDelivery(client, tenant, item.caller, item.delivery, item.body, book, { again: true });
    if (sale && (verdict.outcome === 'STALE' || (verdict.outcome === 'HELD' && !back))) {
      await client.query('ROLLBACK TO SAVEPOINT release');
      return verdict.outcome === 'HELD' ? heldAs(client, tenant, invoiceId, verdict.reason) : verdict;
    }
    if (verdict.outcome === 'ACCEPTED' || verdict.outcome === 'UNCHANGED') {
      await resolve(client, tenant, item, 'released', note, by);
    }
    if (verdict.outcome !== 'HELD') return pressed.matched === undefined ? verdict : { ...verdict, matched: pressed.matched };
    return { ...verdict, reason: heldFor(verdict.reason, item.body, (await openingDate(client, tenant)) ?? null) };
  });
  return released.catch((error: unknown) => {
    if (error instanceof NotBookable) return refused({ code: error.code, value: error.value, message: error.message });
    if (!(error instanceof NoRoleAccount)) throw error;
    return refused({ code: 'no_role', value: error.roles, message: error.message });
  });
}

export async function dismissHeld(
  database: Database,
  tenant: string,
  invoiceId: string,
  content: string,
  note: string,
  by: By,
): Promise<true | Refused> {
  return (
    judgeNote(note) ??
    database.withTenant(tenant, async (client) => {
      await lockInvoice(client, tenant, invoiceId);
      const item = await itemOf(client, tenant, invoiceId, by.now);
      if (!item) return notHeld;
      if (item.content !== content) return heldChanged;
      if ((await unbookedSale(client, tenant, invoiceId)) && (await isAccepted(client, tenant, invoiceId, content))) {
        return onlyBooked;
      }
      await resolve(client, tenant, item, 'dismissed', note, by);
      await leaveOutPayments(client, tenant, item, note, by);
      return true as const;
    })
  );
}
