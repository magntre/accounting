import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Claims } from '../../../../libs/platform-target/src/index.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import { registrationOf } from '../../../../libs/platform-target/src/registration.ts';
import { paymentMethods, paymentService } from './service.ts';

const claims = { tenant: '6f9a1c1e-3a53-4d0e-9a57-0a1f0e7f2b11', sub: 'payroll' } as Claims;
const origin = 'https://pay.example.test';

function setUp(known: string[] = []) {
  const tenants: string[] = [];
  const logged: unknown[] = [];
  const database = {
    withTenant: async (tenant: string, work: (client: unknown) => Promise<unknown>) => {
      tenants.push(tenant);
      return work({ query: async () => ({ rowCount: 1, rows: known.map((ref) => ({ ref })) }) });
    },
  } as unknown as Database;
  const service = paymentService(database, origin, (event, fields) => logged.push({ event, ...fields }));
  const call = (name: string, request: object) => service.handlers[name]!(request, claims, () => {});
  const sent = async (name: string, request: object) => {
    const { responseSerialize, responseDeserialize } = service.definition[name]!;
    return responseDeserialize(responseSerialize(await call(name, request)));
  };
  return { service, call, sent, tenants, logged };
}

const payee = (ref: string, state: string, url = '') => ({
  payee_ref: ref,
  state: `PAYEE_STATE_${state}`,
  account_ending: '',
  revised_at: '',
  page_url: url,
});

test('the service serves what its table names, under the scopes of the contract', () => {
  const { service } = setUp();
  assert.equal(servedMethods([service], paymentMethods).length, 2);
  assert.deepEqual(registrationOf('payments', paymentMethods).scopes, [
    { name: 'payment.prepare', methods: ['/magntre.payment.v1.PaymentService/RegisterPayee'] },
    { name: 'payment.read', methods: ['/magntre.payment.v1.PaymentService/GetPayees'] },
  ]);
});

test('registering answers the payee as the contract writes it, for the token\'s tenant', async () => {
  const { sent, tenants } = setUp();
  assert.deepEqual(await sent('RegisterPayee', { payee_ref: 'emp/1', name: 'Aroha Example' }), {
    payee: payee('emp/1', 'NOT_GIVEN', `${origin}/payee?ref=emp%2F1`),
  });
  assert.deepEqual(tenants, [claims.tenant]);
});

test('each reference asked for is answered in order, with a page only for a registered one', async () => {
  const { sent, tenants } = setUp(['..']);
  const registered = payee('..', 'NOT_GIVEN', `${origin}/payee?ref=..`);
  assert.deepEqual(await sent('GetPayees', { payee_refs: ['..', 'emp/9', '..'] }), {
    payees: [registered, payee('emp/9', 'NOT_REGISTERED'), registered],
  });
  assert.deepEqual(tenants, [claims.tenant]);
});

test('as many as 1000 payees are asked for at once', async () => {
  const { sent } = setUp();
  const { payees } = (await sent('GetPayees', { payee_refs: Array(1000).fill('emp/1') })) as { payees: unknown[] };
  assert.equal(payees.length, 1000);
});

test('a refusal names its reason and field, repeats no value and touches no database', async () => {
  const { call, tenants, logged } = setUp();
  const refused = async (name: string, request: object, reason: string, field: string, line?: string) => {
    await assert.rejects(call(name, request), (error: any) => {
      assert.equal(error.code, 3);
      const at = line === undefined ? {} : { 'magntre-line': line };
      assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': reason, 'magntre-field': field, ...at });
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
  };
  await refused('RegisterPayee', { payee_ref: 'secret value', name: 'A' }, 'BAD_REQUEST', 'payee_ref');
  await refused('RegisterPayee', { payee_ref: 'emp/1', name: 'secret\n' }, 'BAD_REQUEST', 'name');
  await refused('GetPayees', { payee_refs: [] }, 'BAD_REQUEST', 'payee_refs');
  await refused('GetPayees', { payee_refs: ['emp/1', 'secret value'] }, 'BAD_REQUEST', 'payee_refs', '1');
  await refused('GetPayees', { payee_refs: Array(1001).fill('emp/1') }, 'TOO_MANY_LINES', 'payee_refs');
  assert.deepEqual(tenants, []);
  assert.doesNotMatch(JSON.stringify(logged), /secret/);
});
