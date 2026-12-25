import assert from 'node:assert/strict';
import { test } from 'node:test';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { Database } from '../database/database.ts';
import { payRunMethods, payRunService } from './service.ts';
import { answerOf } from './take.ts';

const tenant = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';
const claims = { tenant, sub: 'payroll' } as never;
const lines = [
  { role: 'ROLE_WAGES', amount: '123456' },
  { role: 'ROLE_NET_PAY_PAYABLE', amount: '123456' },
];
const request = { id: 'run-1', pay_date: '2026-07-15', currency: 'NZD', lines };

function served(taken?: object) {
  const logged: unknown[] = [];
  const database = { withTenant: async () => taken } as unknown as Database;
  const service = payRunService(database, (event, fields) => logged.push([event, fields]));
  return { method: servedMethods([service], payRunMethods)[0]!, logged };
}

test('the call is served under the payroll scope', () => {
  const { method } = served();
  assert.equal(method.path, '/magntre.payroll.v1.PayrollService/PostPayRun');
  assert.deepEqual(payRunMethods[method.path]!.scopes, ['accounting.payroll']);
});

test('a request that breaks a rule is refused with its reason, and is logged with no amount', async () => {
  for (const [change, reason] of [
    [{ currency: 'x' }, 'BAD_REQUEST'],
    [{ lines: [lines[0]] }, 'UNBALANCED'],
  ] as const) {
    const { method, logged } = served();
    await assert.rejects(method.handler({ ...request, ...change }, claims, () => {}), (error: any) => {
      assert.equal(error.code, status.INVALID_ARGUMENT);
      assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': reason });
      return true;
    });
    assert.deepEqual(logged, [['pay run refused', { tenant, sub: 'payroll', reason }]]);
  }
});

test('each refusal of the books has its status and reason', async () => {
  for (const [refusal, code] of [
    ['NO_BOOKS', status.FAILED_PRECONDITION],
    ['CURRENCY_MISMATCH', status.FAILED_PRECONDITION],
    ['BEFORE_OPENING', status.FAILED_PRECONDITION],
    ['ID_IN_USE', status.ALREADY_EXISTS],
  ] as const) {
    const { method } = served({ refusal });
    await assert.rejects(method.handler(request, claims, () => {}), (error: any) => {
      assert.equal(error.code, code);
      assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': refusal });
      return true;
    });
  }
});

test('a taken run is answered in the words of the contract, and is logged with no amount', async () => {
  const { method, logged } = served({ state: 'BOOKED', reason: '', bookedDate: '2026-07-15' });
  assert.deepEqual(await method.handler(request, claims, () => {}), {
    state: 'POSTING_STATE_BOOKED',
    reason: '',
    booked_date: '2026-07-15',
  });
  assert.deepEqual(logged, [['pay run taken', { tenant, sub: 'payroll', state: 'BOOKED' }]]);
});

test('a run that replaces one is not taken yet', async () => {
  const { method } = served();
  await assert.rejects(
    method.handler({ ...request, replaces: 'run-0' }, claims, () => {}),
    (error: any) => error.code === status.UNIMPLEMENTED,
  );
});

test('the answer says how far the booking of a saved run is', () => {
  const posting = { date: '2026-07-15', refusal: null };
  assert.deepEqual(answerOf(undefined, false), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
  assert.deepEqual(answerOf(undefined, true), { state: 'HELD', reason: 'BEFORE_OPENING' });
  assert.deepEqual(answerOf({ ...posting, state: 'pending' }, false), { state: 'SAVED', reason: '' });
  assert.deepEqual(answerOf({ ...posting, state: 'booked' }, false), {
    state: 'BOOKED',
    reason: '',
    bookedDate: '2026-07-15',
  });
  const refused = { date: '2026-07-15', state: 'refused' as const };
  assert.deepEqual(answerOf({ ...refused, refusal: 'PERIOD_LOCKED through 2026-07-31' }, false), {
    state: 'REFUSED',
    reason: 'PERIOD_LOCKED',
  });
  assert.deepEqual(answerOf({ ...refused, refusal: 'UNKNOWN_ACCOUNT' }, false), { state: 'SAVED', reason: '' });
  assert.deepEqual(answerOf({ ...posting, state: 'conflicted' }, false), { state: 'SAVED', reason: '' });
});
