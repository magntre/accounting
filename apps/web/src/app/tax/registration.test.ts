import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { RegistrationStore } from './registration-state.ts';
import { askedOf, historyWords, periodWords, registrationProblem, unpaidWords } from './registration-texts.ts';

const none = { history: [], declined: false, unpaidAccount: null, takeBack: false };
const registered = { history: [{ from: '2026-04-01', basis: 'payments', filingMonths: 2, cycleEndMonth: 3 }], declined: false, unpaidAccount: null, takeBack: true };
const asked = { from: '2026-04-01', filingMonths: '2', cycleEndMonth: '3' };
const refusal = (code: string) => ({ error: { code: 'refused', requestId: 'r', details: [{ code }] } });
const fields = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

const loaded = async (...answers: [status: number, body: unknown][]) => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body && JSON.parse(String(init.body))]);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new RegistrationStore(api);
  await store.load();
  return { store, sent };
};

test('nothing is sent before the answer is complete and confirmed', async () => {
  const { store, sent } = await loaded([200, none], [200, registered]);
  store.fill();
  assert.equal(store.check('Give the date the registration starts.'), false);
  assert.match(store.problem(), /date/);
  await store.register();
  assert.equal(sent.length, 1);
  assert.equal(store.check(asked), true);
  await store.register();
  assert.deepEqual(sent[1], ['/api/tax/registration', asked]);
  assert.equal(store.step().kind, 'choosing');
  const now = store.state();
  assert.equal(now.kind === 'ready' && now.history.length, 1);
});

test('a second press while the answer is on its way sends nothing more', async () => {
  const { store, sent } = await loaded([200, none], [200, registered]);
  store.check(asked);
  await Promise.all([store.register(), store.register()]);
  assert.equal(sent.length, 2);
});

test('a refusal is said on the form, which keeps what was typed', async () => {
  const { store } = await loaded([200, none], [400, refusal('tax_booked')], [200, none]);
  store.check(asked);
  await store.register();
  assert.deepEqual(store.step(), { kind: 'filling', asked });
  assert.match(store.problem(), /already booked/);
});

test('not being registered is recorded in one press, and registration stays possible', async () => {
  const { store, sent } = await loaded([200, none], [200, { ...none, declined: true }]);
  await store.decline();
  assert.equal(sent[1]![0], '/api/tax/not-registered');
  const now = store.state();
  assert.equal(now.kind === 'ready' && now.declined, true);
  store.fill();
  assert.equal(store.step().kind, 'filling');
});

test('a refused "not registered" shows what the books hold now', async () => {
  const { store } = await loaded([200, none], [409, refusal('registered')], [200, registered]);
  await store.decline();
  assert.match(store.problem(), /registered for GST already/);
  const now = store.state();
  assert.equal(now.kind === 'ready' && now.history.length, 1);
});

test('the registration is taken back only after the question', async () => {
  const { store, sent } = await loaded([200, registered], [200, none]);
  await store.takeBack();
  assert.equal(sent.length, 1);
  store.askTakeBack();
  await store.takeBack();
  assert.equal(sent[1]![0], '/api/tax/registration/take-back');
  const now = store.state();
  assert.equal(now.kind === 'ready' && now.history.length, 0);
});

test('a take back that is refused says why and shows the books again', async () => {
  const { store } = await loaded([200, registered], [409, refusal('tax_used')], [200, { ...registered, takeBack: false }]);
  store.askTakeBack();
  await store.takeBack();
  assert.match(store.problem(), /registration stays/);
  assert.equal(store.step().kind, 'choosing');
});

test('an answer that is not the registration is a failure, not an empty one', async () => {
  const { store } = await loaded([200, { history: 'no' }]);
  assert.equal(store.state().kind, 'failed');
});

test('the form is complete with a date, how often, and for longer periods a month', () => {
  assert.equal(askedOf(fields({})), 'Give the date the registration starts.');
  assert.equal(askedOf(fields({ from: '2026-04-01' })), 'Choose how often you file.');
  assert.equal(askedOf(fields({ from: '2026-04-01', filingMonths: '6' })), 'Choose a month a period ends in.');
  assert.deepEqual(askedOf(fields({ from: '2026-04-01', filingMonths: '1' })), { from: '2026-04-01', filingMonths: '1', cycleEndMonth: '1' });
  assert.deepEqual(askedOf(fields({ ...asked })), asked);
  assert.equal(typeof askedOf(fields({ from: '1900-01-01', filingMonths: '1' })), 'object');
  for (const from of ['0026-12-20', '1899-12-31', '20266-04-01']) assert.equal(askedOf(fields({ from, filingMonths: '1' })), 'Give a year from 1900, in four digits.');
});

test('periods, history and the account for unpaid GST in words', () => {
  assert.equal(periodWords('1', '1'), 'every month');
  assert.equal(periodWords(6, 9), 'every six months, with a period ending in September');
  assert.equal(historyWords(registered.history[0]!), 'From 1 Apr 2026: payments basis, returns every two months, with a period ending in March.');
  assert.match(unpaidWords(null), /GSTUNPAID is added/);
  assert.equal(unpaidWords({ code: '2250', name: 'GST waiting' }), 'GST on unpaid invoices and bills waits on 2250 GST waiting.');
  assert.match(registrationProblem(new ApiError(503, 'unavailable', '')), /may or may not/);
  assert.match(registrationProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
});

test('a lost answer is settled by what the books hold, and only by what was asked', async () => {
  const other = { ...registered, history: [{ ...registered.history[0]!, filingMonths: 6 }] };
  for (const [read, kind] of [[registered, 'choosing'], [other, 'filling'], [none, 'filling']] as const) {
    const { store } = await loaded([200, none], [500, { error: { code: 'internal' } }], [200, read]);
    store.check(asked);
    await store.register();
    assert.equal(store.step().kind, kind);
    assert.equal(store.problem() === '', kind === 'choosing');
  }
});

test('a lost "not registered" is settled by what the books hold', async () => {
  for (const [declined, problem] of [[true, false], [false, true]] as const) {
    const { store } = await loaded([200, none], [500, { error: { code: 'internal' } }], [200, { ...none, declined }]);
    await store.decline();
    assert.equal(store.problem() !== '', problem);
  }
});

test('a lost take back is settled once the registration is gone', async () => {
  for (const [read, gone] of [[none, true], [registered, false]] as const) {
    const { store } = await loaded([200, registered], [500, { error: { code: 'internal' } }], [200, read]);
    store.askTakeBack();
    await store.takeBack();
    assert.equal(store.problem() === '', gone);
    assert.equal(store.step().kind, 'choosing');
  }
});
