import { status } from '@grpc/grpc-js';
import type { PoolClient } from 'pg';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../database/database.ts';
import { dayAfter, today } from '../dates.ts';
import { keepContact, readContact, type ContactRequest } from './contacts.ts';
import { readDelivery, type Delivery, type DeliveryRequest } from './delivery.ts';
import { NoRoleAccount, recordSale } from './record.ts';
import { readBookedAfter, readSetAside } from './set-aside.ts';
import { lockInvoice } from './lock.ts';
import { keepDelivery } from './store.ts';

const proto = new URL('../../../../proto/magntre/invoices/v1/invoices.proto', import.meta.url);

export const invoiceMethods: MethodTable = {
  '/magntre.invoices.v1.InvoiceService/UpsertContact': { scopes: ['accounting.invoices'] },
  '/magntre.invoices.v1.InvoiceService/ReceiveInvoice': { scopes: ['accounting.invoices'] },
};

const mostBytes = 1024 * 1024;

export async function latestDate(client: PoolClient, tenant: string, now: Date): Promise<string> {
  const { rows } = await client.query<{ timeZone: string }>('SELECT time_zone AS "timeZone" FROM books WHERE tenant_id = $1', [
    tenant,
  ]);
  if (!rows[0]) throw new CallError(status.UNAVAILABLE, 'the books are not set up');
  return dayAfter(today(rows[0].timeZone, now));
}

export function invoiceService(database: Database, log: Log, maxAgeDays: number, now = () => new Date()): Service {
  const { service: definition } = loadService(proto, 'magntre.invoices.v1.InvoiceService');
  const sized = (method: 'UpsertContact' | 'ReceiveInvoice', request: object) => {
    if ((definition as any)[method].requestSerialize(request).length > mostBytes) {
      throw new CallError(status.RESOURCE_EXHAUSTED, 'the request is over 1 MiB');
    }
  };
  return {
    definition,
    handlers: {
      UpsertContact: async (request: { contact?: ContactRequest | null }, { tenant, sub }: Claims) => {
        sized('UpsertContact', request);
        const contact = readContact(request.contact, now());
        if ('field' in contact) {
          log('contact refused', { tenant, sub, field: contact.field });
          throw new CallError(status.INVALID_ARGUMENT, `contact: ${contact.field}`, {
            'magntre-refusal': 'BAD_REQUEST',
            'magntre-field': contact.field,
          });
        }
        const outcome = await database.withTenant(tenant, (client) => keepContact(client, tenant, contact));
        log('contact taken', { tenant, sub, outcome });
        return { outcome: `CONTACT_OUTCOME_${outcome}` };
      },
      ReceiveInvoice: async (request: DeliveryRequest, { tenant, sub }: Claims) => {
        sized('ReceiveInvoice', request);
        let invoice: string | undefined;
        const taken = database.withTenant(tenant, async (client) => {
          const at = now();
          const latest = await latestDate(client, tenant, at);
          const sent = readDelivery(request, at, latest);
          if ('unreadable' in sent) {
            log('invoice refused', { tenant, sub });
            throw new CallError(status.INVALID_ARGUMENT, 'invoice.id', { 'magntre-refusal': 'BAD_REQUEST' });
          }
          invoice = sent.invoiceId;
          if (sent.unusableDueDate) {
            log('invoice due date not kept', { tenant, sub, invoice: sent.invoiceId, reason: sent.unusableDueDate });
          }
          await lockInvoice(client, tenant, invoice);
          const setAside = await readSetAside(client, tenant, invoice);
          const delivery = readDelivery(request, at, latest, setAside, await readBookedAfter(client, tenant, invoice, setAside)) as Delivery;
          return keepDelivery(client, tenant, sub, delivery, JSON.stringify(request), (within, sent, payments) =>
            recordSale(within, tenant, sent, payments, maxAgeDays),
          );
        });
        const verdict = await taken.catch((error: unknown) => {
          if (!(error instanceof NoRoleAccount)) throw error;
          log('invoice not taken', { tenant, sub, invoice, reason: error.message });
          throw new CallError(status.UNAVAILABLE, error.message);
        });
        const reason = verdict.outcome === 'HELD' ? verdict.reason : '';
        log('invoice taken', { tenant, sub, outcome: verdict.outcome, ...(reason && { reason }) });
        return { outcome: `INVOICE_OUTCOME_${verdict.outcome}`, held_reason: reason };
      },
    },
  };
}
