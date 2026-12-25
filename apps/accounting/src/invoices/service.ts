import { status } from '@grpc/grpc-js';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../database/database.ts';
import { keepContact, readContact, type ContactRequest } from './contacts.ts';

const proto = new URL('../../../../proto/magntre/invoices/v1/invoices.proto', import.meta.url);

export const invoiceMethods: MethodTable = {
  '/magntre.invoices.v1.InvoiceService/UpsertContact': { scopes: ['accounting.invoices'] },
  '/magntre.invoices.v1.InvoiceService/ReceiveInvoice': { scopes: ['accounting.invoices'] },
};

const mostBytes = 1024 * 1024;

export function invoiceService(database: Database, log: Log, now = () => new Date()): Service {
  const { service: definition } = loadService(proto, 'magntre.invoices.v1.InvoiceService');
  return {
    definition,
    handlers: {
      UpsertContact: async (request: { contact?: ContactRequest | null }, { tenant, sub }: Claims) => {
        if ((definition as any).UpsertContact.requestSerialize(request).length > mostBytes) {
          throw new CallError(status.RESOURCE_EXHAUSTED, 'the request is over 1 MiB');
        }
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
      ReceiveInvoice: async (_: object, { tenant, sub }: Claims) => {
        log('invoice not taken', { tenant, sub });
        throw new CallError(status.UNAVAILABLE, 'invoices are not taken yet');
      },
    },
  };
}
