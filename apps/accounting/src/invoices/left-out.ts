import type { PoolClient } from 'pg';
import { closedThrough, laterLock } from '../books/closes.ts';
import type { Late } from '../books/first-open-day.ts';
import type { Database } from '../database/database.ts';
import { dayAfter } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import type { By } from '../tax/settings.ts';
import { readDelivery, readPayments, type DeliveryRequest } from './delivery.ts';
import { lockInvoice } from './lock.ts';
import { NoRoleAccount, NotBookable, recordSale, standingOf } from './record.ts';
import { latestDate } from './service.ts';
import { paymentsLeftOut } from './set-aside.ts';

const notLeftOut = refused({ code: 'not_left_out', message: 'this payment is not left out of the books' });

class Stopped extends Error {
  readonly refusal: Refused;

  constructor(refusal: Refused) {
    super('the payment was not booked');
    this.refusal = refusal;
  }
}

async function alone(client: PoolClient, tenant: string, invoiceId: string, key: string, terms: string): Promise<DeliveryRequest> {
  const { rows } = await client.query<{ body: string }>(
    'SELECT body FROM deliveries WHERE tenant_id = $1 AND source_id = $2 ORDER BY received_at DESC',
    [tenant, invoiceId],
  );
  for (const { body } of rows) {
    const whole = JSON.parse(body) as DeliveryRequest;
    const shown = whole.payments.find((payment) =>
      readPayments({ ...whole, payments: [payment] }).some((read) => read.key === key && read.terms === terms));
    if (!shown) continue;
    const payments = [shown];
    return { ...whole, payments, credit_notes: [], applied_credits: [], refunds: [], invoice: { ...whole.invoice!, closed: false } };
  }
  throw new Error('no delivery carries a payment that was left out');
}

export async function bookLeftOut(
  database: Database,
  tenant: string,
  document: string,
  key: string,
  { by, now }: By,
  maxAgeDays: number,
  late: Late = {},
): Promise<true | Refused | undefined> {
  const booked = database.withTenant(tenant, async (client) => {
    const found = await client.query<{ invoiceId: string }>(
      `SELECT source_id AS "invoiceId" FROM documents WHERE tenant_id = $1 AND id = $2 AND kind = 'invoice' AND source_id IS NOT NULL`,
      [tenant, document],
    );
    if (!found.rows[0]) return undefined;
    const { invoiceId } = found.rows[0];
    await lockInvoice(client, tenant, invoiceId);
    const live = await client.query('SELECT FROM documents WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL', [tenant, document]);
    if (!live.rowCount) return undefined;
    const offered = await paymentsLeftOut(client, tenant, invoiceId);
    const left = offered.find(({ payment }) => payment === key);
    if (!left) return notLeftOut;
    const only = await alone(client, tenant, invoiceId, key, left.terms);
    const delivery = readDelivery(only, now, await latestDate(client, tenant, now));
    if ('unreadable' in delivery) throw new Error('a delivery that was kept cannot be read');
    const { held, sale } = delivery;
    if (held || !sale) return refused({ code: (held ?? 'BAD_VALUE').toLowerCase(), message: 'this payment cannot be booked as it was sent' });
    const standing = (await standingOf(client, tenant, invoiceId))!;
    const owing = standing.lines.reduce((sum, { gross }) => sum + gross, 0n) - standing.paid;
    if (sale.payments[0]!.applied > owing) return refused({ code: 'overpaid', message: 'that is more than the invoice still owes' });
    const reason = await recordSale(client, tenant, delivery, [key], maxAgeDays, late);
    if (reason === 'PERIOD_CLOSED') {
      const closed = laterLock(await closedThrough(client, tenant), late.lockedThrough ?? '');
      throw new Stopped(refused({ code: 'book_on', value: dayAfter(closed), message: 'the books are closed on that day' }));
    }
    if (reason) throw new Stopped(refused({ code: reason.toLowerCase(), message: 'the payment was not booked' }));
    await client.query(
      `INSERT INTO held_resolutions (tenant_id, source_id, content_sha256, reason, resolution, note, by, at)
       VALUES ($1, $2, $3, 'LEFT_OUT', 'released', 'booked after all', $4, $5)`,
      [tenant, invoiceId, delivery.content.hash, by, now],
    );
    return true as const;
  });
  return booked.catch((error: unknown) => {
    if (error instanceof Stopped) return error.refusal;
    if (error instanceof NotBookable) return refused({ code: error.code, value: error.value, message: error.message });
    if (!(error instanceof NoRoleAccount)) throw error;
    return refused({ code: 'no_role', value: error.roles, message: error.message });
  });
}
