import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { AmendmentStore } from './amendment-state.ts';
import { amendmentProblem } from './filing-view.ts';
import { boxNumbers } from './return-api.ts';

const money = { amount: '1500', currency: 'NZD' };
const item = { id: 'd', date: '2026-02-20', code: 'standard_sale', net: money, tax: money, gross: money, bankLineId: null, document: null, description: 'Late sale' };
const request = {
  id: 'new',
  period: { start: '2026-01-01', end: '2026-02-28' },
  version: 2,
  state: 'requested',
  changeOnly: false,
  requestedOn: '2026-04-01',
  decidedOn: null,
  filedOn: null,
  reference: null,
  note: null,
  boxes: Object.fromEntries(boxNumbers.map((box) => [box, money])),
};
const asked = { dueIds: ['d'], requestedOn: '2026-04-01' };

const answering = (...answers: Array<[number, unknown]>) => {
  const sent: string[] = [];
  const bodies: unknown[] = [];
  const api = new Api(async (path, init) => {
    sent.push(`${init.method} ${path}`);
    if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  return { store: new AmendmentStore(api, () => 'NZD'), sent, bodies };
};

const refused = (code: string): [number, unknown] => [409, { error: { code: 'conflict', requestId: 'q', details: [{ code }] } }];

test('what can be added is listed, and a request answers the new record', async () => {
  const { store, sent, bodies } = answering([200, { items: [item] }], [200, { returns: [request], next: null }]);
  await store.list('r');
  assert.deepEqual(store.untaken(), { kind: 'ready', items: [item] });
  assert.equal(await store.request('r', '2026-02-28', asked), 'new');
  assert.deepEqual(sent, ['GET /api/tax/returns/r/untaken', 'POST /api/tax/returns/r/amendments']);
  assert.deepEqual(bodies, [asked]);
});

test('when what can be added has changed, the list is read again and the reason stays', async () => {
  const { store } = answering(refused('not_untaken'), [200, { items: [] }]);
  assert.equal(await store.request('r', '2026-02-28', asked), undefined);
  assert.deepEqual(store.untaken(), { kind: 'ready', items: [] });
  assert.match(store.problem(), /has changed.*Reference: q/);
});

test('a request with nothing ticked sends nothing', async () => {
  const { store, sent } = answering();
  assert.equal(await store.request('r', '2026-02-28', { ...asked, dueIds: [] }), undefined);
  assert.match(store.problem(), /Tick at least one/);
  assert.deepEqual(sent, []);
});

test('an outcome is recorded, or the refusal says why', async () => {
  const { store, sent, bodies } = answering([200, { returns: [], next: null }], refused('decided'));
  const decision = { outcome: 'declined', decidedOn: '2026-04-09' } as const;
  assert.equal(await store.decide('new', decision), true);
  assert.equal(await store.decide('new', decision), false);
  assert.match(store.problem(), /already recorded/);
  assert.equal(sent[0], 'POST /api/tax/returns/new/outcome');
  assert.deepEqual(bodies[0], decision);
});

test('an answer without the new request stays on the return it came from', async () => {
  const { store } = answering([200, { returns: [], next: null }]);
  assert.equal(await store.request('r', '2026-02-28', asked), 'r');
});

test('a second press while the first is on its way sends nothing', async () => {
  const { store, sent } = answering([200, { returns: [request], next: null }]);
  const first = store.request('r', '2026-02-28', asked);
  assert.equal(await store.request('r', '2026-02-28', asked), undefined);
  assert.equal(await first, 'new');
  assert.equal(sent.length, 1);
});

test('a refusal or a lost answer says what to do', () => {
  const words = (status: number, code = '') => amendmentProblem(new ApiError(status, 'refused', '', code ? [{ code }] : []));
  assert.match(words(400, 'requested_on'), /after the period ends/);
  assert.match(words(400, 'decided_on'), /before the request/);
  assert.match(words(400, 'requested'), /already recorded/);
  assert.match(words(400, 'unsettled'), /not in the ledger yet/);
  assert.match(words(400, 'not_requested'), /is not a request/);
  assert.match(words(403), /not allowed/);
  assert.match(words(401), /Sign in again/);
  assert.match(words(0), /may or may not be recorded/);
  assert.match(words(502), /may or may not be recorded/);
  assert.equal(words(400), 'That was not done.');
});

test('entries in another currency are not listed', async () => {
  const foreign = { ...item, gross: { amount: '1500', currency: 'EUR' } };
  const { store } = answering([200, { items: [foreign] }]);
  await store.list('r');
  assert.deepEqual(store.untaken(), { kind: 'unasked' });
  assert.notEqual(store.problem(), '');
});

test('an accepted answer is booked on the day the plan named, and a declined one books nothing', async () => {
  const done: [number, unknown] = [200, { returns: [], next: null }];
  const { store, bodies } = answering([200, { moved: { bookedOn: '2026-04-01' } }], done, done);
  await store.plan('new');
  await store.decide('new', { outcome: 'accepted', decidedOn: '2026-04-09' });
  await store.decide('new', { outcome: 'declined', decidedOn: '2026-04-09' });
  assert.deepEqual(bodies, [
    { outcome: 'accepted', decidedOn: '2026-04-09', bookOn: '2026-04-01' },
    { outcome: 'declined', decidedOn: '2026-04-09' },
  ]);
});

test('when the lock has changed, the day is asked again and the reason stays', async () => {
  const { store } = answering(refused('period_locked'), [200, { moved: { bookedOn: '2026-05-01' } }]);
  assert.equal(await store.decide('new', { outcome: 'accepted', decidedOn: '2026-04-09' }), false);
  assert.equal(store.moved()?.bookedOn, '2026-05-01');
  assert.match(store.problem(), /What is closed has changed/);
});

test('the plan says when a rounding is booked with the answer', async () => {
  const { store } = answering([200, { rounded: true }], [200, {}]);
  await store.plan('new');
  assert.equal(store.rounded(), true);
  await store.plan('new');
  assert.equal(store.rounded(), false);
});

test('a plan that cannot be read names no day, and the answer is sent without one', async () => {
  const { store, bodies } = answering([502, {}], [200, { returns: [], next: null }]);
  await store.plan('new');
  assert.equal(store.moved(), undefined);
  assert.equal(await store.decide('new', { outcome: 'accepted', decidedOn: '2026-04-09' }), true);
  assert.deepEqual(bodies, [{ outcome: 'accepted', decidedOn: '2026-04-09' }]);
});
