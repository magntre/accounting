import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { offeredDay } from './close-api.ts';
import { CloseStore } from './close-state.ts';
import { changeWords, closeProblem, closingWords, reopeningWords } from './close-texts.ts';

const zone = 'Pacific/Auckland';
const session = { today: () => '2026-04-10', timeZone: () => zone };
const books = (closedThrough: string | null, offer: string | null = null) => ({ closedThrough, offer, history: [] });
const plan = (pending = 0) => ({ pending, lines: [], lineCount: 0, drafts: [], draftCount: 0, unfiled: [] });
const refusal = (code: string, value?: string) => ({ error: { code: 'refused', requestId: 'r', details: [{ code, ...(value && { value }) }] } });

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body && JSON.parse(String(init.body))]);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  return { api, sent };
};

const loaded = async (...answers: [number, unknown][]) => {
  const { api, sent } = answering(...answers);
  const store = new CloseStore(api, session);
  await store.load();
  return { store, sent };
};

test('a day is checked before anything is asked', async () => {
  const { store, sent } = await loaded([200, books('2026-01-31')]);
  for (const [day, words] of [['', /Choose a day/], ['2026-04-10', /before today/], ['2026-01-31', /already closed through 31 Jan 2026/]] as const) {
    await store.look(day);
    assert.match(store.problem(), words);
  }
  assert.equal(sent.length, 1);
});

test('the plan comes before the code, and closing reads what is closed again', async () => {
  const { store, sent } = await loaded([200, books(null)], [200, plan()], [200, { closedThrough: '2026-03-31' }], [200, books('2026-03-31')]);
  assert.equal(await store.close('123456'), false);
  await store.look('2026-03-31');
  assert.equal(await store.close('  '), false);
  assert.match(store.problem(), /Type the code/);
  assert.equal(await store.close('123 456'), true);
  assert.deepEqual(sent[2], ['/api/books/closes', { through: '2026-03-31', code: '123456' }]);
  assert.equal(store.said(), 'The books are now closed through 31 Mar 2026.');
  assert.equal(store.step().kind, 'choosing');
});

test('no code is sent while something is still on its way to the ledger', async () => {
  const { store, sent } = await loaded([200, books(null)], [200, plan(2)]);
  await store.look('2026-03-31');
  assert.equal(await store.close('123456'), false);
  assert.equal(sent.length, 2);
});

test('a refused close says to wait for the next code, and looks again when something is pending', async () => {
  const { store } = await loaded([200, books(null)], [200, plan()], [400, refusal('close_pending', '1')], [200, books(null)], [200, plan(1)]);
  await store.look('2026-03-31');
  assert.equal(await store.close('123456'), false);
  assert.match(store.problem(), /still on their way.*wait for the next one/);
  const step = store.step();
  assert.equal(step.kind === 'planned' && step.plan.pending, 1);
});

test('reopening sends an earlier day or nothing at all, never a later one', async () => {
  const { store, sent } = await loaded([200, books('2026-03-31')], [200, { closedThrough: null }], [200, books(null)]);
  store.askReopen();
  assert.equal(await store.reopen('2026-03-31', '123456'), false);
  assert.equal(await store.reopen('2026-04-01', '123456'), false);
  assert.equal(await store.reopen('', '123456'), false);
  assert.equal(sent.length, 1);
  assert.equal(await store.reopen(null, '123456'), true);
  assert.deepEqual(sent[1], ['/api/books/closes/reopen', { through: null, code: '123456' }]);
  assert.match(store.said(), /^The books are open again, except for days the ledger/);
});

test('refusals and history read as words', () => {
  const failed = (status: number, code = 'refused', detail?: string) => new ApiError(status, code, '', detail ? [{ code: detail, value: '2026-03-31' }] : []);
  assert.match(closeProblem(failed(400, 'refused', 'close_not_earlier'), zone, 'code'), /31 Mar 2026 only.*next one/);
  assert.doesNotMatch(closeProblem(failed(400, 'refused', 'close_not_past'), zone, 'plan'), /next one/);
  assert.match(closeProblem(failed(400, 'refused', 'close_not_later'), zone, 'plan'), /through 31 Mar 2026\. Choose a later day/);
  assert.match(closeProblem(failed(0, 'unreachable'), zone, 'code'), /not known whether/);
  assert.match(closeProblem(failed(403, 'forbidden'), zone, 'code'), /not allowed/);
  assert.match(closeProblem(failed(400, 'refused', 'code_wrong'), zone, 'code'), /code is not right/);
  assert.equal(changeWords({ from: null, to: '2026-03-31', by: '', at: '' }), 'Closed through 31 Mar 2026');
  assert.equal(changeWords({ from: '2026-03-31', to: '2026-01-31', by: '', at: '' }), 'Reopened after 31 Jan 2026');
  assert.equal(changeWords({ from: '2026-01-31', to: null, by: '', at: '' }), 'Reopened everything');
  assert.match(reopeningWords('2026-03-31', '2026-01-31'), /^The days from 1 Feb 2026 to 31 Mar 2026 can/);
  assert.match(reopeningWords('2026-03-31', '2026-03-30'), /^31 Mar 2026 can/);
  assert.match(reopeningWords('2026-03-31', null), /^Everything on or before 31 Mar 2026/);
});

test('the return page is offered the day, or nothing when it cannot be read', async () => {
  assert.equal(await offeredDay(answering([200, books(null, '2026-03-31')]).api, ['books.close']), '2026-03-31');
  assert.equal(await offeredDay(answering([500, {}]).api, ['books.close']), null);
  const reader = answering([200, books(null, '2026-03-31')]);
  assert.equal(await offeredDay(reader.api, ['books.closes.read']), null);
  assert.equal(reader.sent.length, 0);
});

test('a plan that arrives after the person moved on is dropped', async () => {
  const { store } = await loaded([200, books('2026-01-31')], [200, plan()]);
  const late = store.look('2026-03-31');
  store.askReopen();
  await late;
  assert.equal(store.step().kind, 'reopening');
});

test('books someone else has reopened leave nothing to reopen', async () => {
  const { store } = await loaded([200, books('2026-03-31')], [400, refusal('close_not_earlier')], [200, books(null)]);
  store.askReopen();
  assert.equal(await store.reopen('2026-01-31', '123456'), false);
  assert.match(store.problem(), /no longer closed/);
  assert.equal(store.step().kind, 'choosing');
});

test('when the books cannot be read back, what happened to the request is still said', async () => {
  const { store } = await loaded([200, books('2026-03-31')], [500, {}], [500, {}]);
  store.askReopen();
  assert.equal(await store.reopen(null, '123456'), false);
  assert.equal(store.state().kind, 'failed');
  assert.match(store.problem(), /not known whether/);
});

test('a plan read again after a refused close does not undo a cancel', async () => {
  let cancel = () => {};
  const late = { toJSON: () => (cancel(), plan(1)) };
  const { store, sent } = await loaded([200, books(null)], [200, plan()], [400, refusal('close_pending', '1')], [200, books(null)], [200, late]);
  cancel = () => store.forget();
  await store.look('2026-03-31');
  await store.close('123456');
  assert.equal(sent.length, 5);
  assert.equal(store.step().kind, 'choosing');
});

test('yesterday can be asked about, and a plan that cannot be read is not shown', async () => {
  const { store, sent } = await loaded([200, books(null)], [200, { lines: [], drafts: [], unfiled: [] }]);
  await store.look('2026-04-09');
  assert.equal(sent.length, 2);
  assert.equal(store.step().kind, 'choosing');
  assert.notEqual(store.problem(), '');
});

test('a close whose answer was lost is said as done only when the books are closed through that day', async () => {
  for (const [closed, done] of [['2026-03-31', true], [null, false]] as const) {
    const { store } = await loaded([200, books(null)], [200, plan()], [500, { error: { code: 'internal' } }], [200, books(closed)]);
    await store.look('2026-03-31');
    assert.equal(await store.close('123456'), done);
    assert.equal(store.said() !== '', done);
    assert.equal(store.problem() === '', done);
  }
});

test('a reopening whose answer was lost is said as done only when the books read as open', async () => {
  for (const [closed, done] of [[null, true], ['2026-03-31', false], ['2026-01-31', false]] as const) {
    const { store } = await loaded([200, books('2026-03-31')], [500, { error: { code: 'internal' } }], [200, books(closed)]);
    store.askReopen();
    assert.equal(await store.reopen(null, '123456'), done);
    assert.equal(store.said() !== '', done);
  }
});

test('closing says the books can be opened again here', () => {
  assert.match(closingWords('2026-03-31'), /The books can be opened again on this page\.$/);
});
