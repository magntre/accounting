import assert from 'node:assert/strict';
import { test } from 'node:test';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import { reversalTarget, type Link } from './chain.ts';
import { payRunMethods, payRunService } from './service.ts';
import { answerOf, notPosted, type Standing } from './take.ts';
import { lockedThrough } from './locked.ts';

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
    ['UNKNOWN_REPLACED', status.NOT_FOUND],
    ['NOT_STANDING', status.FAILED_PRECONDITION],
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

test('a replacement is answered with the run it replaces and the date of the reversal', async () => {
  const { method } = served({ state: 'BOOKED', reason: '', reversalDate: '2026-07-15' });
  assert.deepEqual(await method.handler({ ...request, lines: [], replaces: 'run-0' }, claims, () => {}), {
    state: 'POSTING_STATE_BOOKED',
    reason: '',
    reversal_date: '2026-07-15',
    replaces: 'run-0',
  });
});

const booking = (state: State, refusal: string | null = null, sent = false) =>
  ({ id: 'posting', state, date: '2026-07-15', refusal, sent });
const link = (posting: Link['posting'], reversal: Link['reversal'] = null): Link =>
  ({ id: 'run-0', lines: 2, posting, reversal });

test('the answer says how far the booking of a saved run is', () => {
  const standing = { target: undefined, superseded: false, waits: false, beforeOpening: false };
  const of = (posting: Link['posting'], change: Partial<Standing> = {}) =>
    answerOf({ ...standing, run: { lines: 2, posting }, ...change });
  const saved = { state: 'SAVED', reason: '' };
  assert.deepEqual(of(null), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
  assert.deepEqual(of(null, { beforeOpening: true }), { state: 'HELD', reason: 'BEFORE_OPENING' });
  assert.deepEqual(of(null, { target: 'unanswered' }), saved);
  assert.deepEqual(of(null, { waits: true }), saved);
  const sent = { id: 'p', state: 'pending' as const, date: '2026-07-15', refusal: null, sent: true };
  assert.deepEqual(of(sent, { superseded: true }), saved);
  assert.deepEqual(of({ ...sent, sent: false }, { superseded: true }), { state: 'REFUSED', reason: 'REPLACED' });
  assert.deepEqual(of(booking('pending')), saved);
  assert.deepEqual(of(booking('conflicted')), saved);
  assert.deepEqual(of(booking('refused', 'UNKNOWN_ACCOUNT')), saved);
  assert.deepEqual(of(booking('booked')), { state: 'BOOKED', reason: '', bookedDate: '2026-07-15' });
  const locked = booking('refused', 'PERIOD_LOCKED through 2026-07-31');
  assert.deepEqual(of(locked), { state: 'REFUSED', reason: 'PERIOD_LOCKED' });
  assert.deepEqual(of(null, { superseded: true }), { state: 'REFUSED', reason: 'REPLACED' });
  assert.deepEqual(of(booking('booked'), { superseded: true }), { state: 'BOOKED', reason: '', bookedDate: '2026-07-15' });
});

test('a correction answers with its reversal, and a reversal alone is booked when that is', () => {
  const answered = (lines: number, reversal: Link['reversal'], posting: Link['posting'] = null) =>
    answerOf({
      run: { lines, posting },
      target: { ...link(booking('booked'), reversal), posting: booking('booked') },
      superseded: false,
      waits: false,
      beforeOpening: false,
    });
  const reversed = { id: 'void', state: 'booked' as const, date: '2026-07-15', refusal: null };
  assert.deepEqual(answered(0, null), { state: 'SAVED', reason: '' });
  assert.deepEqual(answered(0, reversed), { state: 'BOOKED', reason: '', reversalDate: '2026-07-15' });
  assert.deepEqual(answered(2, reversed, booking('booked')), {
    state: 'BOOKED',
    reason: '',
    bookedDate: '2026-07-15',
    reversalDate: '2026-07-15',
  });
  const locked = booking('refused', 'PERIOD_LOCKED through 2026-07-31');
  assert.deepEqual(answered(2, reversed, locked), { state: 'SAVED', reason: '' });
  const refused = { ...reversed, state: 'refused' as const, refusal: 'PERIOD_LOCKED through 2026-07-31' };
  assert.deepEqual(answered(2, refused), { state: 'SAVED', reason: '' });
  const nothing = { run: { lines: 0, posting: null }, target: undefined };
  assert.deepEqual(answerOf({ ...nothing, superseded: false, waits: false, beforeOpening: false }), {
    state: 'BOOKED',
    reason: '',
  });
});

test('the list says which saved run no wait will book', () => {
  const standing = (posting: Link['posting'], reversal: Link['reversal'] = null) => ({
    run: { lines: 2, posting },
    target: { ...link(booking('booked'), reversal), posting: booking('booked') },
    superseded: false,
    waits: false,
    beforeOpening: false,
  });
  const reversal = (state: State, refusal: string | null) => ({ id: 'void', state, date: '2026-07-15', refusal });
  assert.equal(notPosted(standing(booking('pending'))), undefined);
  assert.equal(notPosted(standing(booking('conflicted'))), 'CONFLICTED');
  assert.equal(notPosted(standing(null, reversal('refused', 'UNKNOWN_ACCOUNT'))), 'NOT_POSTED UNKNOWN_ACCOUNT');
  const abandoned = standing(null, reversal('refused', 'ABANDONED'));
  assert.equal(notPosted(abandoned), undefined);
  assert.deepEqual(answerOf(abandoned), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
});

test('the entry to reverse is the nearest replaced one that was booked, unless a nearer one is not answered', () => {
  const booked = link(booking('booked'));
  const unsent = link(booking('pending'));
  const gone = link(booking('refused', 'REPLACED'));
  assert.deepEqual(reversalTarget([unsent, gone, link(null), booked]), booked);
  assert.equal(reversalTarget([unsent, link(booking('pending', null, true)), booked]), 'unanswered');
  assert.equal(reversalTarget([link(booking('conflicted')), booked]), 'unanswered');
  assert.equal(reversalTarget([unsent]), undefined);
});

test('the locked day is read from a refusal for a locked period only', () => {
  assert.equal(lockedThrough('PERIOD_LOCKED through 2026-07-31'), '2026-07-31');
  assert.equal(lockedThrough('PERIOD_LOCKED'), undefined);
  assert.equal(lockedThrough('UNKNOWN_ACCOUNT'), undefined);
  assert.equal(lockedThrough(null), undefined);
});
