import assert from 'node:assert/strict';
import { test } from 'node:test';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { Database } from '../database/database.ts';
import { releaseHeld } from './held.ts';
import { NoRoleAccount } from './record.ts';
import { invoiceMethods, invoiceService } from './service.ts';

const tenant = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';
const claims = { tenant, sub: 'billing' } as never;

function served(database = {} as Database) {
  const logged: unknown[] = [];
  const service = invoiceService(database, (event, fields) => logged.push([event, fields]), 4);
  const methods = servedMethods([service], invoiceMethods);
  return { methods, logged };
}

test('both calls are served under the invoice scope', () => {
  const { methods } = served();
  assert.deepEqual(
    methods.map(({ path }) => [path, invoiceMethods[path]!.scopes]),
    [
      ['/magntre.invoices.v1.InvoiceService/UpsertContact', ['accounting.invoices']],
      ['/magntre.invoices.v1.InvoiceService/ReceiveInvoice', ['accounting.invoices']],
    ],
  );
});

test('a refused contact names its field, and is logged with no value', async () => {
  const { methods, logged } = served();
  const request = { contact: { source_id: 'c-1', changed_at: 'Payee' } };
  await assert.rejects(methods[0]!.handler(request, claims, () => {}), (error: any) => {
    assert.equal(error.code, status.INVALID_ARGUMENT);
    assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': 'BAD_REQUEST', 'magntre-field': 'changed_at' });
    return true;
  });
  assert.deepEqual(logged, [['contact refused', { tenant, sub: 'billing', field: 'changed_at' }]]);
});

test('a request over 1 MiB has no refusal trailer', async () => {
  const { methods, logged } = served();
  const large = 'a'.repeat(1024 * 1024);
  for (const [method, request] of [
    [methods[0]!, { contact: { name: large } }],
    [methods[1]!, { invoice: { number: large } }],
  ] as const) {
    await assert.rejects(method.handler(request, claims, () => {}), (error: any) => {
      assert.equal(error.code, status.RESOURCE_EXHAUSTED);
      assert.deepEqual(error.trailers.getMap(), {});
      return true;
    });
  }
  assert.deepEqual(logged, []);
});

const books = (rows: object[]) =>
  ({
    withTenant: async (_: string, work: (client: object) => Promise<unknown>) => work({ query: async () => ({ rows }) }),
  }) as unknown as Database;

test('an invoice without a usable id is refused, and one is not taken before the books are set up', async () => {
  const unready = served(books([]));
  await assert.rejects(unready.methods[1]!.handler({ invoice: null }, claims, () => {}), { code: status.UNAVAILABLE });

  const { methods, logged } = served(books([{ timeZone: 'Pacific/Auckland' }]));
  await assert.rejects(methods[1]!.handler({ invoice: null }, claims, () => {}), (error: any) => {
    assert.equal(error.code, status.INVALID_ARGUMENT);
    assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': 'BAD_REQUEST' });
    return true;
  });
  assert.deepEqual(logged, [['invoice refused', { tenant, sub: 'billing' }]]);
});

const lacksRole = {
  withTenant: async () => {
    throw new NoRoleAccount('sales');
  },
} as unknown as Database;

test('a missing account role is named to the sender, to the log and to who releases', async () => {
  const { methods, logged } = served(lacksRole);
  const reason = 'no account has the role sales';
  await assert.rejects(methods[1]!.handler({ invoice: null }, claims, () => {}), { code: status.UNAVAILABLE, message: reason });
  assert.deepEqual(logged, [['invoice not taken', { tenant, sub: 'billing', invoice: undefined, reason }]]);
  const released = await releaseHeld(lacksRole, tenant, 'i-1', 'hash', 'set', { by: 'test', now: new Date() }, 4);
  assert.deepEqual(released, { refused: [{ code: 'no_role', value: 'sales', message: reason }], more: 0 });
});

test('a contact is kept for the tenant of the token, and the answer says what happened', async () => {
  const tenants: string[] = [];
  const database = {
    withTenant: async (given: string, work: (client: object) => Promise<unknown>) => {
      tenants.push(given);
      return work({ query: async () => ({ rowCount: 1 }) });
    },
  } as unknown as Database;
  const { methods, logged } = served(database);
  const contact = {
    source_id: 'c-1',
    changed_at: '2026-07-09T00:00:00Z',
    name: 'Example Ltd',
    email: '',
    country: '',
    address_lines: [],
    tax_number: '',
  };
  const answer = await methods[0]!.handler({ contact }, claims, () => {});
  assert.deepEqual(answer, { outcome: 'CONTACT_OUTCOME_STORED' });
  assert.deepEqual(tenants, [tenant]);
  assert.deepEqual(logged, [['contact taken', { tenant, sub: 'billing', outcome: 'STORED' }]]);
});

test('a due date that is not a usable day is logged with the invoice and the reason, never the value', async () => {
  const database = {
    withTenant: async (_: string, work: (client: object) => Promise<unknown>) =>
      work({
        query: async (text: string) => {
          if (text.includes('time_zone')) return { rows: [{ timeZone: 'Pacific/Auckland' }] };
          throw new Error('the delivery is being kept');
        },
      }),
  } as unknown as Database;
  const { methods, logged } = served(database);
  const invoice = { id: 'i-1', number: '', billing_date: '', lines: [], due_date: 'Payee' };
  const request = { invoice, payments: [], credit_notes: [], applied_credits: [], refunds: [], sent_at: '' };
  await assert.rejects(methods[1]!.handler(request, claims, () => {}), { message: 'the delivery is being kept' });
  assert.deepEqual(logged, [['invoice due date not kept', { tenant, sub: 'billing', invoice: 'i-1', reason: 'not_a_day' }]]);
});
