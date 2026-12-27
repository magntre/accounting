import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { invoiceAt } from './document-view.ts';
import { claimedWhen, notRecorded, TaxInvoiceStore } from './tax-invoice-state.ts';

const bill = '1f0c0000-0000-4000-8000-000000000002';

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: { url: string; body: unknown }[] = [];
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, sent };
};
const refusal = (code: string) => ({ error: { code: 'refused', details: [{ code }] } });

test('the day is sent, and a refusal says what to do', async () => {
  const { api, sent } = answering([400, refusal('bad_date')], [409, refusal('held_already')], [200, { documentId: bill, heldOn: '2026-07-31' }]);
  const form = new TaxInvoiceStore(api);
  assert.equal(await form.record(bill, ''), 'here');
  assert.equal(sent.length, 0);
  assert.equal(await form.record(bill, '2027-01-01'), 'here');
  assert.equal(form.stopped(), 'Give the day you got it: today or earlier.');
  assert.equal(await form.record(bill, '2026-07-31'), 'here');
  assert.match(form.stopped(), /recorded for this bill already/);
  assert.equal(await form.record(bill, '2026-07-31'), 'done');
  assert.deepEqual(sent.at(-1), { url: `/api/bills/${bill}/supply-info`, body: { heldOn: '2026-07-31' } });
});

test('what happens to the GST is said with the day', () => {
  assert.match(claimedWhen('2026-07-31', 2026), /later of 31 Jul and the payment.*marked Late/);
});

test('a second press while the first is on its way sends nothing', async () => {
  const { api, sent } = answering([200, { documentId: bill, heldOn: '2026-07-31' }]);
  const form = new TaxInvoiceStore(api);
  const first = form.record(bill, '2026-07-31');
  assert.equal(await form.record(bill, '2026-07-31'), 'here');
  assert.equal(await first, 'done');
  assert.equal(sent.length, 1);
});

test('a refused right, a lost answer and anything else are told apart', () => {
  assert.equal(notRecorded(new ApiError(403, 'forbidden', '')), 'You are not allowed to record a tax invoice.');
  assert.match(notRecorded(new ApiError(503, 'unavailable', '')), /only recorded once/);
  assert.equal(notRecorded(new ApiError(400, 'bad_request', 'r-1')), 'The tax invoice was not recorded. Reference: r-1');
});

test('the action stands at the first waiting tax, or on the bill when none is shown', () => {
  const waiting = { id: 'b', due: 'b', undo: false, said: '' };
  const written = { id: 'a', due: '', undo: true, said: '' };
  assert.equal(invoiceAt(['supply_information'], [written, waiting]), 'b');
  assert.equal(invoiceAt(['supply_information'], []), '');
  assert.equal(invoiceAt(['supply_information'], [written]), null);
  assert.equal(invoiceAt([], [waiting]), null);
});
