import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Claims } from '../../../../libs/platform-target/src/index.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import { registrationOf } from '../../../../libs/platform-target/src/registration.ts';
import { filingMethods, filingService } from './service.ts';

const claims = { tenant: '6f9a1c1e-3a53-4d0e-9a57-0a1f0e7f2b11', sub: 'payroll' } as Claims;
const origin = 'https://filing.example.test';

function setUp(known: string[] = []) {
  const tenants: string[] = [];
  const logged: unknown[] = [];
  const database = {
    withTenant: async (tenant: string, work: (client: unknown) => Promise<unknown>) => {
      tenants.push(tenant);
      return work({ query: async () => ({ rowCount: 1, rows: known.map((ref) => ({ ref })) }) });
    },
  } as unknown as Database;
  const service = filingService(database, origin, (event, fields) => logged.push({ event, ...fields }));
  const call = (name: string, request: object) => service.handlers[name]!(request, claims, () => {});
  const sent = async (name: string, request: object) => {
    const { responseSerialize, responseDeserialize } = service.definition[name]!;
    return responseDeserialize(responseSerialize(await call(name, request)));
  };
  return { service, call, sent, tenants, logged };
}

const person = (ref: string, state: string, url = '') => ({
  person_ref: ref,
  tax_number_state: `TAX_NUMBER_STATE_${state}`,
  number_ending: '',
  revised_at: '',
  page_url: url,
});

test('the service serves what its table names, under the scopes of the contract', () => {
  const { service } = setUp();
  assert.equal(servedMethods([service], filingMethods).length, 2);
  assert.deepEqual(registrationOf('ird-nz', filingMethods).scopes, [
    { name: 'filing.pay', methods: ['/magntre.filing.v1.FilingService/RegisterPerson'] },
    { name: 'filing.read', methods: ['/magntre.filing.v1.FilingService/GetPeople'] },
  ]);
});

test('registering answers the person as the contract writes it, for the token\'s tenant', async () => {
  const { sent, tenants } = setUp();
  assert.deepEqual(await sent('RegisterPerson', { person_ref: 'emp/1', name: 'Aroha Example' }), {
    person: person('emp/1', 'NOT_GIVEN', `${origin}/person?ref=emp%2F1`),
  });
  assert.deepEqual(tenants, [claims.tenant]);
});

test('each reference asked for is answered in order, with a page only for a registered one', async () => {
  const { sent, tenants } = setUp(['..']);
  const registered = person('..', 'NOT_GIVEN', `${origin}/person?ref=..`);
  assert.deepEqual(await sent('GetPeople', { person_refs: ['..', 'emp/9', '..'] }), {
    people: [registered, person('emp/9', 'NOT_REGISTERED'), registered],
  });
  assert.deepEqual(tenants, [claims.tenant]);
});

test('as many as 1000 persons are asked for at once', async () => {
  const { sent } = setUp();
  const { people } = (await sent('GetPeople', { person_refs: Array(1000).fill('emp/1') })) as { people: unknown[] };
  assert.equal(people.length, 1000);
});

test('a refusal names its reason and field, repeats no value and touches no database', async () => {
  const { call, tenants, logged } = setUp();
  const refused = async (name: string, request: object, reason: string, field: string) => {
    await assert.rejects(call(name, request), (error: any) => {
      assert.equal(error.code, 3);
      assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': reason, 'magntre-field': field });
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
  };
  await refused('RegisterPerson', { person_ref: 'secret value', name: 'A' }, 'BAD_REQUEST', 'person_ref');
  await refused('RegisterPerson', { person_ref: 'emp/1', name: 'secret\n' }, 'BAD_REQUEST', 'name');
  await refused('GetPeople', { person_refs: [] }, 'BAD_REQUEST', 'person_refs');
  await refused('GetPeople', { person_refs: ['secret value'] }, 'BAD_REQUEST', 'person_refs');
  await refused('GetPeople', { person_refs: Array(1001).fill('emp/1') }, 'TOO_MANY_LINES', 'person_refs');
  assert.deepEqual(tenants, []);
  assert.doesNotMatch(JSON.stringify(logged), /secret/);
});
