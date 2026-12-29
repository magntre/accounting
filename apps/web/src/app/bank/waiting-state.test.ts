import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { WaitingStore, whyWaiting } from './waiting-state.ts';

const waiting = { id: 'one', plan: 'a' } as Parameters<WaitingStore['confirm']>[0];

function store(decided: () => Response) {
  const sent: string[] = [];
  const lists: ((response: Response) => void)[] = [];
  const api = new Api(async (path, init) => {
    sent.push(`${init.method} ${path}`);
    if (init.method !== 'GET') return decided();
    return new Promise<Response>((resolve) => lists.push(resolve));
  });
  const until = async (ready: () => boolean) => {
    for (let turn = 0; !ready(); turn++) {
      assert.ok(turn < 100, 'the request was not made');
      await new Promise(setImmediate);
    }
  };
  const answer = async (status = 200, proposals: unknown[] = []) => {
    await until(() => lists.length > 0);
    lists.shift()!(new Response(JSON.stringify({ proposals }), { status }));
  };
  return { waits: new WaitingStore(api), sent, answer, until };
}

test('no other decision is taken until the list has been read again', async () => {
  const { waits, sent, answer, until } = store(() => new Response(null, { status: 204 }));
  const first = waits.reject(waiting);
  await until(() => sent.length === 2);
  assert.equal(waits.state().busy, true);
  assert.equal(await waits.reject(waiting), false);
  assert.equal(sent.length, 2);
  await answer();
  assert.equal(await first, true);
  assert.equal(waits.state().busy, false);
  assert.equal(waits.state().notice, 'Rejected. Nothing was booked.');
});

test('a list that cannot be read again is not left on the page, and the decision is still told', async () => {
  const { waits, answer } = store(() => new Response(null, { status: 204 }));
  const loaded = waits.load();
  await answer();
  await loaded;
  assert.deepEqual(waits.state().proposals, []);
  const decided = waits.reject(waiting);
  await answer(503);
  await decided;
  assert.equal(waits.state().notice, 'Rejected. Nothing was booked.');
  assert.equal(waits.state().unread, true);
  assert.equal(waits.state().proposals, undefined);
});

test('a refused decision says why', async () => {
  const refusal = JSON.stringify({ error: { code: 'conflict', requestId: 'r', details: [{ code: 'proposal_changed' }] } });
  const { waits, answer } = store(() => new Response(refusal, { status: 409 }));
  const decided = waits.confirm(waiting);
  await answer();
  await decided;
  assert.equal(waits.state().notice, '');
  assert.deepEqual(waits.state().problems, ['This proposal is no longer waiting.']);
});

test('a confirm that may have reached the books is not told as refused', async () => {
  const { waits, answer } = store(() => new Response(null, { status: 503 }));
  const decided = waits.confirm(waiting);
  await answer();
  await decided;
  assert.match(waits.state().problems.join(), /^It is not known whether that was done\./);
});

test('a proposal for a locked day is confirmed on the day the list named', async () => {
  const { waits, sent, answer } = store(() => new Response(JSON.stringify({ coding: { state: 'pending' } })));
  const decided = waits.confirm({ ...waiting, coding: { moved: { bookedOn: '2026-04-01' } } } as Parameters<WaitingStore['confirm']>[0]);
  await answer();
  await decided;
  assert.equal(sent[0], 'POST /api/proposals/one/confirm?bookOn=2026-04-01');
});

test('a decision refused for a missing rate names the currency to add', async () => {
  const refusal = JSON.stringify({ error: { code: 'conflict', requestId: 'r', details: [{ code: 'no_rate', value: 'USD' }] } });
  const { waits, answer } = store(() => new Response(refusal, { status: 409 }));
  const decided = waits.confirm(waiting);
  await answer();
  await decided;
  assert.deepEqual(waits.state().unrated, ['USD']);
});

test('a decision that may or may not have been taken offers no rate to add', async () => {
  const failure = JSON.stringify({ error: { code: 'unavailable', requestId: 'r', details: [{ code: 'no_rate', value: 'USD' }] } });
  const { waits, answer } = store(() => new Response(failure, { status: 503 }));
  const decided = waits.confirm(waiting);
  await answer();
  await decided;
  assert.equal(waits.state().unrated, undefined);
});

test('a problem with a conversion does not name one of its two lines', () => {
  const problems = [{ code: 'coded', message: '' }];
  const one = whyWaiting({ problems } as unknown as Parameters<typeof whyWaiting>[0]);
  const two = whyWaiting({ problems, conversion: {} } as unknown as Parameters<typeof whyWaiting>[0]);

  assert.match(one[0]!, /^This line/);
  assert.match(two[0]!, /^One of these two lines/);
});
