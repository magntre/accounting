import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { taxItems } from './document-view.ts';
import { notWrittenOff, WriteOffStore } from './write-off-state.ts';

const bill = '1f0c0000-0000-4000-8000-000000000002';
const due = '1f0c0000-0000-4000-8000-000000000005';
const ids = ['1f0c0000-0000-4000-8000-000000000010', '1f0c0000-0000-4000-8000-000000000011'];
const tax = { amount: '1500', currency: 'NZD' };

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: { url: string; body: unknown }[] = [];
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, sent };
};
const refusal = (code: string, value?: string) => ({ error: { code: 'refused', details: [{ code, ...(value && { value }) }] } });
const store = (api: Api) => {
  let next = 0;
  return new WriteOffStore(api, () => ids[next++]!);
};

test('tax that stands written off comes first, then what can be written off', () => {
  const said = taxItems({
    written: [{ id: 'w', line: 1, amount: tax, decimals: 2, day: '2026-07-31', reason: 'Lost', undoable: true }],
    writable: [{ due, line: 2, amount: tax, decimals: 2 }],
  }, 'NZD', () => '31 Jul');
  assert.deepEqual(said, [
    { id: 'w', due: '', undo: true, said: 'GST of 15.00 on line 1 written off on 31 Jul: Lost' },
    { id: due, due, undo: false, said: 'GST of 15.00 on line 2 is not claimed yet: its supply information is missing.' },
  ]);
  assert.deepEqual(taxItems(undefined, 'NZD', String), []);
});

test('a write-off needs a reason, and a locked day is booked on the first open one', async () => {
  const { api, sent } = answering([400, refusal('period_locked', '2026-08-01')], [200, { id: ids[0] }]);
  const form = store(api);
  form.reason.set('  ');
  assert.equal(await form.writeOff(bill, due, 2026), 'here');
  assert.equal(form.unsaid(), true);
  form.reason.set(' Lost ');
  assert.equal(await form.writeOff(bill, due, 2026), 'here');
  assert.equal(form.stopped()?.openDay, '2026-08-01');
  assert.equal(await form.writeOff(bill, due, 2026), 'done');
  const body = { id: ids[0], due, reason: 'Lost' };
  assert.deepEqual(sent, [
    { url: `/api/purchases/bills/${bill}/write-off`, body },
    { url: `/api/purchases/bills/${bill}/write-off?bookOn=2026-08-01`, body },
  ]);
});

test('a request the server will not take again is sent with a new id', async () => {
  const { api, sent } = answering([409, refusal('write_off_exists')], [200, { id: ids[1] }]);
  const form = store(api);
  form.reason.set('Lost');
  assert.equal(await form.writeOff(bill, due, 2026), 'here');
  assert.equal(await form.writeOff(bill, due, 2026), 'done');
  assert.deepEqual(sent.map(({ body }) => (body as { id: string }).id), ids);
});

test('an undo posts to the write-off and says why it was refused', async () => {
  const { api, sent } = answering([400, refusal('conflicted')]);
  const form = store(api);
  assert.equal(await form.undo(bill, ids[0]!, 2026), 'here');
  assert.match(form.stopped()!.said, /trying again does not help/);
  assert.equal(sent[0]!.url, `/api/purchases/bills/${bill}/write-off/${ids[0]}/undo`);
  assert.match(notWrittenOff(new ApiError(503, 'unavailable', ''), 2026, true).said, /only booked once/);
  assert.equal(notWrittenOff(new ApiError(400, 'refused', 'r'), 2026, true).said, 'The write-off was not undone. Reference: r');
});

test('a write-off the server does not find loads the page again, and an undo keeps the open day', async () => {
  const gone = answering([404, {}]);
  assert.equal(await store(gone.api).undo(bill, ids[0]!, 2026), 'done');
  const { api, sent } = answering([400, refusal('period_locked', '2026-08-01')], [200, { id: ids[0] }]);
  const form = store(api);
  assert.equal(await form.undo(bill, ids[0]!, 2026), 'here');
  assert.equal(await form.undo(bill, ids[0]!, 2026), 'done');
  assert.equal(sent[1]!.url, `/api/purchases/bills/${bill}/write-off/${ids[0]}/undo?bookOn=2026-08-01`);
});
