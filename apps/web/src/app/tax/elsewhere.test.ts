import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { ElsewhereStore } from './elsewhere-state.ts';
import { backPlan, elsewhereProblem, offered, plan } from './elsewhere-texts.ts';

const period = (start: string, end: string, entries = 0, gst = '0') => ({ start, end, due: end, entries, gst: { amount: gst, currency: 'NZD' } });
const choices = {
  periods: [period('2025-10-01', '2025-11-30'), period('2025-12-01', '2026-01-31'), period('2026-02-01', '2026-03-31')],
  next: { start: '2026-04-01', end: '2026-05-31', due: '2026-06-28' },
  recorded: [] as { start: string; end: string }[],
};
const done = { periods: [], next: null, recorded: [{ start: '2025-12-01', end: '2026-01-31' }, { start: '2025-10-01', end: '2025-11-30' }] };

const loaded = async (...answers: [status: number, body: unknown][]) => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body && JSON.parse(String(init.body))]);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new ElsewhereStore(api, () => 2);
  await store.load();
  return { store, sent };
};

test('the step is offered while there is a period to record', () => {
  assert.equal(offered(choices), true);
  assert.equal(offered({ periods: [], next: choices.next, recorded: [] }), false);
  assert.equal(offered(done), true);
});

test('the confirmation says how many returns, which periods and which comes next', () => {
  assert.deepEqual(plan(choices, '2026-01-31', 2), {
    taking: false,
    date: '2026-01-31',
    title: 'Record 2 returns as filed in the old system?',
    words: 'This covers the 2 periods ending 30 Nov 2025 to 31 Jan 2026. No figures are stored. The next return is then the period ending 31 Mar 2026.',
    held: '',
    note: 'You can take this back until you record a return here for a later period, or a change to one of these.',
    done: 'Recorded: 2 returns filed in the old system, up to 31 Jan 2026.',
  });
  assert.match(plan(choices, '2025-11-30', 2)!.words, /covers the period ending 30 Nov 2025\./);
  assert.match(plan(choices, '2026-03-31', 2)!.words, /then the period ending 31 May 2026\./);
  assert.equal(plan(choices, '2026-04-30', 2), undefined);
});

test('the confirmation says what these books hold in the periods, which will be in no return here', () => {
  const held = (entries: number, gst: string) => plan({ periods: [period('2026-04-01', '2026-05-31', entries, gst)], next: null, recorded: [] }, '2026-05-31', 2)!.held;
  assert.equal(
    held(4, '31250'),
    '4 entries in these books, GST 312.50, fall in these periods. They will be in no return here, so they must be in the one you filed there.',
  );
  assert.equal(
    held(1, '-5000'),
    '1 entry in these books, GST 50.00 to get back, falls in these periods. It will be in no return here, so it must be in the one you filed there.',
  );
  assert.equal(held(0, '0'), '');
  const two = plan({ ...choices, periods: [period('2025-10-01', '2025-11-30'), period('2025-12-01', '2026-01-31', 2, '100')] }, '2026-01-31', 2)!;
  assert.match(two.held, /must be in the returns you filed there\.$/);
});

test('nothing is sent before it is confirmed, and a second press sends nothing more', async () => {
  const { store, sent } = await loaded([200, choices], [200, {}], [200, { periods: [], next: null, recorded: [] }]);
  await store.record();
  store.ask('2026-01-31');
  assert.equal(sent.length, 1);
  assert.deepEqual(await Promise.all([store.record(), store.record()]), [true, false]);
  assert.deepEqual(sent[1], ['/api/tax/filed-elsewhere', { through: '2026-01-31' }]);
  assert.equal(sent.length, 3);
  assert.match(store.done(), /2 returns/);
  assert.equal(store.step().kind, 'choosing');
});

test('a refusal is said and what can be recorded is read again', async () => {
  const refusal = { error: { code: 'refused', requestId: 'r', details: [{ code: 'unsettled' }] } };
  const { store, sent } = await loaded([200, choices], [400, refusal], [200, choices]);
  store.ask('2026-01-31');
  assert.equal(await store.record(), false);
  assert.match(store.problem(), /not in the ledger yet/);
  assert.deepEqual([sent.length, store.done()], [3, '']);
  assert.match(elsewhereProblem(new ApiError(503, 'unavailable', ''), false), /Recorded returns/);
});

test('taking back goes from the latest to the one chosen, and only once confirmed', async () => {
  assert.equal(backPlan(done, '2026-01-31')!.words, 'After this, the period ending 31 Jan 2026 is no longer recorded here.');
  assert.equal(backPlan(done, '2025-11-30')!.words, 'After this, the 2 periods ending 30 Nov 2025 to 31 Jan 2026 are no longer recorded here.');
  assert.equal(backPlan(done, '2026-03-31'), undefined);
  const { store, sent } = await loaded([200, done], [200, {}], [200, choices]);
  store.askBack('2025-11-30');
  assert.equal(sent.length, 1);
  assert.equal(await store.record(), true);
  assert.deepEqual(sent[1], ['/api/tax/filed-elsewhere/take-back', { from: '2025-11-30' }]);
  assert.equal(store.done(), 'Taken back: 2 returns.');
});

test('a refused take back says so', () => {
  assert.equal(elsewhereProblem(new ApiError(503, 'unavailable', ''), true).includes('Recorded returns'), true);
  assert.match(elsewhereProblem(new ApiError(400, 'refused', ''), true), /Nothing was taken back/);
});

test('an answer that is not the list offers nothing', async () => {
  const { store } = await loaded([200, { periods: 'no' }]);
  assert.equal(store.choices(), undefined);
});

test('a lost answer is settled by whether the periods are recorded now', async () => {
  const lost = { error: { code: 'internal' } };
  for (const [before, after, back, settled] of [
    [choices, done, false, true],
    [choices, choices, false, false],
    [done, choices, true, true],
    [done, done, true, false],
  ] as const) {
    const { store } = await loaded([200, before], [500, lost], [200, after]);
    if (back) store.askBack('2025-11-30');
    else store.ask('2026-01-31');
    assert.equal(await store.record(), settled);
    assert.equal(store.problem() === '', settled);
    assert.equal(store.done() !== '', settled);
  }
});
