import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { ElsewhereStore } from './elsewhere-state.ts';
import { elsewhereProblem, offered, plan, suggested } from './elsewhere-texts.ts';

const period = (start: string, end: string) => ({ start, end, due: end });
const choices = {
  periods: [period('2025-10-01', '2025-11-30'), period('2025-12-01', '2026-01-31'), period('2026-02-01', '2026-03-31')],
  next: { start: '2026-04-01', end: '2026-05-31', due: '2026-06-28' },
};

const loaded = async (...answers: [status: number, body: unknown][]) => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body && JSON.parse(String(init.body))]);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new ElsewhereStore(api, () => 2026);
  await store.load();
  return { store, sent };
};

test('the step is offered while there is a period to record, and suggests the last one', () => {
  assert.equal(offered(choices), true);
  assert.equal(suggested(choices), '2026-03-31');
  assert.equal(offered({ periods: [], next: choices.next }), false);
});

test('the confirmation says how many returns, which periods and which comes next', () => {
  assert.deepEqual(plan(choices, '2026-01-31', 2026), {
    through: '2026-01-31',
    title: 'Record 2 returns as filed in the old system?',
    words: 'This covers the 2 periods ending 30 Nov 2025 to 31 Jan. No figures are stored. The next return is then the period ending 31 Mar.',
    done: 'Recorded: 2 returns filed in the old system, up to 31 Jan.',
  });
  assert.match(plan(choices, '2025-11-30', 2026)!.words, /covers the period ending 30 Nov 2025\./);
  assert.match(plan(choices, '2026-03-31', 2026)!.words, /then the period ending 31 May\./);
  assert.equal(plan(choices, '2026-04-30', 2026), undefined);
});

test('nothing is sent before it is confirmed, and a second press sends nothing more', async () => {
  const { store, sent } = await loaded([200, choices], [200, {}], [200, { periods: [], next: null }]);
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
  assert.match(elsewhereProblem(new ApiError(503, 'unavailable', '')), /Recorded returns/);
});

test('an answer that is not the list offers nothing', async () => {
  const { store } = await loaded([200, { periods: 'no' }]);
  assert.equal(store.choices(), undefined);
});
