import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { heldBack, taxItems, waitingForLedger } from './document-view.ts';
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
    written: [{ id: 'w', line: 1, amount: tax, decimals: 2, day: '2026-07-31', reason: 'Lost', booked: 'booked', refusal: null, undoable: true }],
    writable: [{ due, line: 2, amount: tax, decimals: 2 }],
  }, 'NZD', () => '31 Jul');
  assert.deepEqual(said, [
    { id: 'w', due: '', undo: true, said: 'GST of 15.00 on line 1 written off on 31 Jul: Lost' },
    { id: due, due, undo: false, said: 'GST of 15.00 on line 2 is not claimed yet: its tax invoice is missing.' },
  ]);
  assert.deepEqual(taxItems(undefined, 'NZD', String), []);
});

test('a write-off that is not in the books, or still on its way, says so', () => {
  const written = { id: 'w', line: 1, amount: tax, decimals: 2, day: '2026-07-31', reason: 'Lost', refusal: null, undoable: false };
  const said = (change: object) => taxItems({ written: [{ ...written, booked: 'booked', ...change }], writable: [] }, 'NZD', () => '31 Jul')[0]!.said;
  assert.equal(said({ booked: 'pending' }), 'GST of 15.00 on line 1 written off on 31 Jul, on its way to the ledger: Lost');
  assert.equal(said({ undoing: true }), 'GST of 15.00 on line 1 written off on 31 Jul, its undo on the way to the ledger: Lost');
  assert.equal(said({ booked: 'not_booked', refusal: 'UNBALANCED' }),
    'GST of 15.00 on line 1 is not written off: the books did not take the write-off of 31 Jul (its debits and credits are not equal): Lost');
  assert.match(said({ booked: 'not_booked', conflicted: true }), /another entry[^]*stays out of your returns/);
});

test('a bill waits for the ledger while a write-off or its undo does', () => {
  type Waiting = Parameters<typeof waitingForLedger>[0];
  for (const on of ['payments', 'credits']) {
    const waits = (row: object) => waitingForLedger({
      booking: { state: 'booked', refusal: null },
      voided: null,
      payments: [],
      credits: [],
      [on]: [{ booked: 'booked', writeOffs: { writable: [], written: [row] } }],
    } as unknown as Waiting);
    assert.equal(waits({ booked: 'pending' }), true);
    assert.equal(waits({ booked: 'booked', undoing: true }), true);
    assert.equal(waits({ booked: 'not_booked' }), false);
  }
});

test('a payment that cannot be taken back says why', () => {
  const payment = { from: 'other', booked: 'booked' };
  const bill = (more: object) => ({ voided: null, actions: [], ...more }) as never;
  const said = (more: object, change: object = {}, mayUndo = true) => heldBack(bill(more), { ...payment, ...change } as never, mayUndo);
  assert.match(said({})!.words, /while GST it counts is written off\. Press Undo write-off first\.$/);
  assert.equal(said({}, {}, false), undefined);
  assert.equal(said({ voided: {} }), undefined);
  assert.equal(said({ actions: ['undo_payment'] }), undefined);
  const adjusted = said({ actions: ['undo_payment'] }, { from: 'bank', adjustedBy: { id: 'c', number: 'CN-7' } });
  assert.deepEqual(adjusted, { words: 'To take this back, undo credit note CN-7 first: it changed the GST of this payment.', credit: 'CN-7' });
  for (const change of [{ from: 'bank' }, { booked: 'pending' }, { booked: 'not_booked' }, { undoing: true }]) {
    assert.equal(said({}, change), undefined);
  }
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
