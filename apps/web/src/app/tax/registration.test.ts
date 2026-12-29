import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { RegistrationStore } from './registration-state.ts';
import { askedOf, changeOf, historyWords, movedWords, newStart, nextWords, periodWords, registrationProblem, unpaidWords } from './registration-texts.ts';

const none = { history: [], declined: false, unpaidAccount: null, takeBack: false };
const change = { ends: ['2026-05-31'], usual: '2026-05-31', fromRegistration: { booked: 2 }, last: null };
const registered = { history: [{ from: '2026-04-01', basis: 'payments', filingMonths: 2, cycleEndMonth: 3 }], declined: false, unpaidAccount: null, takeBack: true };
const asked = { from: '2026-04-01', filingMonths: '2', cycleEndMonth: '3' };
const refusal = (code: string) => ({ error: { code: 'refused', requestId: 'r', details: [{ code }] } });
const fields = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

const loaded = async (...answers: [status: number, body: unknown][]) => loadedWith([200, change], ...answers);

const loadedWith = async (choices: [status: number, body: unknown], ...answers: [status: number, body: unknown][]) => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    const read = path === '/api/tax/filing-period' && !init.body;
    if (!read) sent.push([path, init.body && JSON.parse(String(init.body))]);
    const [status, body] = read ? choices : answers.shift()!;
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

const changed = { ...registered, history: [...registered.history, { from: '2026-06-01', basis: 'payments', filingMonths: 1, cycleEndMonth: 1 }] };
const next = { periods: [{ start: '2026-06-01', end: '2026-06-30' }, { start: '2026-07-01', end: '2026-07-31' }], due: '2026-07-28' };
const monthly = { filingMonths: '1', cycleEndMonth: '1', after: '2026-05-31', confirmed: true };

test('a change of filing period needs a start and the tick before it can be confirmed', () => {
  const given = { filingMonths: '1', after: '2026-05-31', confirmed: 'on' };
  assert.deepEqual(changeOf(fields(given)), monthly);
  assert.match(String(changeOf(fields({ ...given, confirmed: '' }))), /confirmed/);
  assert.match(String(changeOf(fields({ ...given, after: '' }))), /start/);
  assert.match(String(changeOf(fields({ ...given, filingMonths: '6' }))), /month a period ends/);
});

test('the new periods start the day after the chosen period, or with the registration', () => {
  assert.equal(newStart('2026-12-31', registered.history), '2027-01-01');
  assert.equal(newStart('registration', registered.history), '2026-04-01');
});

test('what moves is said only when GST is booked', () => {
  assert.equal(movedWords(0), '');
  assert.match(movedWords(1), /on 1 entry will/);
  assert.match(movedWords(12), /on 12 entries will/);
});

test('a confirmed change is sent once, and a refusal returns to the form', async () => {
  const { store, sent } = await loaded([200, registered], [200, next], [200, changed]);
  await store.checkChange(monthly);
  assert.deepEqual(await Promise.all([store.recordChange(), store.recordChange()]), [true, false]);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], ['/api/tax/filing-period/next', monthly]);
  assert.deepEqual(sent[2], ['/api/tax/filing-period', monthly]);
  assert.equal(store.step().kind, 'choosing');

  const refused = await loaded([200, registered], [200, next], [409, refusal('books_closed')], [200, registered]);
  await refused.store.checkChange(monthly);
  assert.equal(await refused.store.recordChange(), false);
  assert.deepEqual(refused.store.step(), { kind: 'changing', asked: monthly });
  assert.match(refused.store.problem(), /closed/);
});

test('the periods and the first due date are the ones the server gives, and a refusal stays on the form', async () => {
  assert.deepEqual(nextWords(next, monthly), {
    periods: 'Your next GST periods: 1 Jun 2026 to 30 Jun 2026, then 1 Jul 2026 to 31 Jul 2026, and so on every month.',
    due: 'The first return is due 28 Jul 2026.',
  });
  assert.match(nextWords(next, { ...monthly, after: 'registration' }).periods, /^Your GST periods:/);

  const { store } = await loaded([200, registered], [409, refusal('tax_same')], [500, { error: { code: 'internal' } }]);
  store.change();
  assert.equal(await store.checkChange(monthly), false);
  assert.match(store.problem(), /already file/);
  assert.equal(store.step().kind, 'changing');
  assert.equal(await store.checkChange(monthly), false);
  assert.match(store.problem(), /nothing was recorded/);
});

test('a second press sends one preview, and an answer to a form that was left is dropped', async () => {
  const { store, sent } = await loaded([200, registered], [200, next]);
  store.change();
  const asking = Promise.all([store.checkChange(monthly), store.checkChange(monthly)]);
  store.forget();
  assert.deepEqual(await asking, [false, false]);
  assert.equal(sent.length, 2);
  assert.equal(store.step().kind, 'choosing');
});

test('the choices for a change are read only once registered, and a failed read keeps what was saved', async () => {
  const before = await loadedWith([500, refusal('internal')], [200, none], [200, registered]);
  assert.equal(before.store.state().kind, 'ready');
  before.store.check(asked);
  await before.store.register();
  const saved = before.store.state();
  assert.equal(saved.kind === 'ready' && saved.history.length, 1);
  assert.equal(saved.kind === 'ready' && saved.change, null);
});

test('the last change is taken back by the day it started', async () => {
  const { store, sent } = await loaded([200, changed], [200, registered]);
  store.askTakeBackChange('2026-06-01');
  assert.equal(await store.takeBackChange(), true);
  assert.deepEqual(sent[1], ['/api/tax/filing-period/take-back', { from: '2026-06-01' }]);
});
