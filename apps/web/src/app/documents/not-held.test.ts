import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { withdrawCodingSupplyInfo } from '../bank/coding-api.ts';
import { withdrawSupplyInfo } from './documents-api.ts';
import { notWithdrawn, NotHeldStore } from './not-held-state.ts';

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

test('a bill and a coded line are each asked at their own path, and a refusal says why', async () => {
  const { api, sent } = answering([400, { error: { code: 'refused', details: [{ code: 'claimed' }] } }], [200, { documentId: bill }], [200, { bankLineId: 'b' }]);
  const form = new NotHeldStore();
  assert.equal(await form.withdraw(() => withdrawSupplyInfo(api, bill)), 'here');
  assert.equal(form.stopped(), 'A recorded return holds this GST, so the tax invoice stays held.');
  form.forget();
  assert.equal(form.stopped(), '');
  assert.equal(await form.withdraw(() => withdrawSupplyInfo(api, bill)), 'done');
  await withdrawCodingSupplyInfo(api, 'b', 'bank:b:1');
  assert.deepEqual(sent.slice(1), [
    { url: `/api/bills/${bill}/supply-info/withdraw`, body: {} },
    { url: '/api/bank/lines/b/coding/supply-info/withdraw', body: { key: 'bank:b:1' } },
  ]);
});

test('a second press while the first is on its way sends nothing', async () => {
  const { api, sent } = answering([200, { documentId: bill }]);
  const form = new NotHeldStore();
  const first = form.withdraw(() => withdrawSupplyInfo(api, bill));
  assert.equal(await form.withdraw(() => withdrawSupplyInfo(api, bill)), 'here');
  assert.equal(await first, 'done');
  assert.equal(sent.length, 1);
});

test('a refused right, a lost answer and anything else are told apart', () => {
  for (const code of ['claimed', 'credited', 'held_at_coding', 'no_tax', 'not_coded']) {
    assert.doesNotMatch(notWithdrawn(new ApiError(400, 'refused', 'r', [{ code }])), /Nothing was changed/, code);
  }
  assert.equal(notWithdrawn(new ApiError(403, 'forbidden', '')), 'You are not allowed to change this.');
  assert.match(notWithdrawn(new ApiError(503, 'unavailable', '')), /only changed once/);
  assert.equal(notWithdrawn(new ApiError(400, 'bad_request', 'r-1')), 'Nothing was changed. Reference: r-1');
});
