import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import type { RefusedBooking } from './figures-api.ts';
import { firstJournal, RefusedStore } from './refused-state.ts';

const line = { posting: 'one', step: 'journal' } as RefusedBooking;

function store(...answers: Response[]) {
  const sent: [string, unknown][] = [];
  let reads = 0;
  const api = new Api(async (path, init) => {
    sent.push([path, JSON.parse(String(init.body))]);
    return answers.shift()!;
  });
  return { refused: new RefusedStore(api, () => reads++), sent, reads: () => reads };
}

const refusal = (code: string, value?: string) =>
  new Response(JSON.stringify({ error: { code: 'refused', requestId: 'r', details: [{ code, value }] } }), { status: 422 });
const done = () => new Response('{}', { status: 200 });

test('a line in a closed period is booked only after the first open day is named', async () => {
  const { refused, sent, reads } = store(refusal('period_locked', '2026-05-01'), done());
  assert.equal(await refused.again(line), false);
  assert.deepEqual(refused.state().line, { posting: 'one', moved: '2026-05-01' });
  assert.equal(await refused.again(line, '2026-05-01'), true);
  assert.equal(sent[1]![0], '/api/postings/refused/one/journal?bookOn=2026-05-01');
  assert.equal(reads(), 1);
});

test('a note is asked for, and a line already dealt with reads the list again', async () => {
  const { refused, sent, reads } = store(refusal('dealt_already'));
  assert.equal(await refused.dealt(line, '  '), false);
  assert.match(refused.state().line!.problem!, /^Write a note/);
  assert.equal(sent.length, 0);
  assert.equal(await refused.dealt(line, ' by hand '), false);
  assert.deepEqual(sent[0], ['/api/postings/refused/one/dealt', { note: 'by hand' }]);
  assert.equal(reads(), 1);
});

test('an answer that was lost is not told as refused', async () => {
  const { refused } = store(new Response(null, { status: 503 }));
  await refused.again(line);
  assert.match(refused.state().line!.problem!, /^It is not known/);
});

test('a refused payment is told in words why it was not booked', async () => {
  const payment = { posting: 'two', step: 'payment' } as RefusedBooking;
  const { refused, sent, reads } = store(refusal('owes_less'), refusal('not_bookable', 'UNKNOWN_GATEWAY'), refusal('no_role', 'fx_result'), refusal('not_bookable', 'BAD_VALUE'), done());
  await refused.again(payment);
  assert.equal(reads(), 1);
  assert.equal(sent[0]![0], '/api/postings/refused/two/payment');
  assert.match(refused.state().line!.problem!, /^The invoice no longer owes/);
  await refused.again(payment);
  assert.match(refused.state().line!.problem!, /^The gateway of this payment has no account/);
  await refused.again(payment);
  assert.match(refused.state().line!.problem!, /^The books need .*Chart of accounts\.$/);
  await refused.again(payment);
  assert.match(refused.state().line!.problem!, /this code: BAD_VALUE$/);
  assert.equal(await refused.again(payment), true);
});

test('a note refused because the invoice still owes the payment reads the list again', async () => {
  const { refused, reads } = store(refusal('still_owed'));
  assert.equal(await refused.dealt({ posting: 'two', step: 'payment' } as RefusedBooking, 'by hand'), false);
  assert.match(refused.state().line!.problem!, /^The invoice still owes this payment/);
  assert.equal(reads(), 1);
});

test('the code for journals is asked for once, beside the first of them, and not where there is none', () => {
  const rows = [{ posting: 'bill', step: 'bill' }, { posting: 'two', step: 'journal' }, { posting: 'three', step: 'journal' }] as RefusedBooking[];
  assert.equal(firstJournal(rows), 'two');
  assert.equal(firstJournal(rows.slice(0, 1)), undefined);
});
