import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { RunsStore, RunStore, type PayState } from './runs-state.ts';

const list = { mayRun: true, runs: [], next: null };
const one = { overpaid: [], run: { id: 'r', frequency: 'weekly', from: '2027-03-01', payDate: '2027-03-10', leftOut: [] }, pays: [], withoutHours: [], employerName: null };
const typed = { frequency: 'weekly', from: '2027-03-01', payDate: '2027-03-10', anniversaryDayInPeriod: false };

function answering(view: object, refusal?: string) {
  const sent: [string, unknown][] = [];
  const read: string[] = [];
  const api = new Api(async (path, init) => {
    if (init.method === 'GET') {
      read.push(path);
      return Response.json(view);
    }
    sent.push([path, JSON.parse(String(init.body))]);
    if (refusal) return Response.json({ error: { code: 'refused', details: [{ code: refusal }] } }, { status: 400 });
    return path === '/api/pay-runs' ? Response.json({ id: 'made' }, { status: 201 }) : new Response(null, { status: 204 });
  });
  return { api, sent, read };
}

const problem = <View>(state: PayState<View>) => (state.kind === 'ready' ? state.problem : undefined);

test('a calculated run is named so that it can be opened, and older runs are asked for by the last one', async () => {
  const { api, sent, read } = answering(list);
  const store = new RunsStore(api);
  await store.load('last');
  assert.equal(await store.calculate(typed), 'made');
  assert.deepEqual(sent, [['/api/pay-runs', typed]]);
  assert.deepEqual(read, ['/api/pay-runs?before=last', '/api/pay-runs?before=last']);
});

test('going back to the newest runs forgets where the older ones started', async () => {
  const { api, read } = answering(list);
  const store = new RunsStore(api);
  await store.load('last');
  await store.load();
  await store.reload();
  assert.deepEqual(read, ['/api/pay-runs?before=last', '/api/pay-runs', '/api/pay-runs']);
});

test('a run without its days is not sent, and a refused one says why and opens nothing', async () => {
  const { api, sent } = answering(list, 'already_paid');
  const store = new RunsStore(api);
  await store.load();
  assert.equal(await store.calculate({ ...typed, from: '' }), undefined);
  assert.match(problem(store.state())!, /first day/);
  assert.deepEqual(sent, []);
  assert.equal(await store.calculate(typed), undefined);
  assert.match(problem(store.state())!, /already pays/);
});

test('a run is approved and calculated again by its id', async () => {
  const { api, sent, read } = answering(one);
  const store = new RunStore(api);
  await store.load('r');
  await store.approve();
  assert.equal(await store.calculateAgain(), 'made');
  assert.deepEqual(sent, [['/api/pay-runs/approvals', { id: 'r', overpaid: [] }], ['/api/pay-runs', { ...typed, replaces: 'r' }]]);
  assert.equal(read[0], '/api/pay-run?id=r');
});

test('what was answered for each person paid too much goes with the approval, and nothing for the rest', async () => {
  const { api, sent } = answering({ ...one, overpaid: [{ employmentId: 'a' }, { employmentId: 'b' }] });
  const store = new RunStore(api);
  await store.load('r');
  await store.approve({ b: 'paid-back', gone: 'agreed' });
  assert.deepEqual(sent, [['/api/pay-runs/approvals', { id: 'r', overpaid: [{ employment: 'b', answer: 'paid-back' }] }]]);
});

test('who is left out goes with the calculation, and who was confirmed goes with the approval', async () => {
  const { api, sent } = answering({ ...one, run: { ...one.run, leftOut: [{ employmentId: 'a', note: 'away' }] } });
  const store = new RunStore(api);
  await store.load('r');
  await store.approve({}, ['a']);
  await store.calculateAgain();
  assert.deepEqual(sent, [
    ['/api/pay-runs/approvals', { id: 'r', overpaid: [], leftOut: ['a'] }],
    ['/api/pay-runs', { ...typed, replaces: 'r', leaveOut: [{ employment: 'a', note: 'away' }] }],
  ]);
});

test('of the answers, each no is sent with the approval and each yes with the next calculation', async () => {
  const { api, sent } = answering(one);
  const store = new RunStore(api);
  await store.load('r');
  await store.approve({}, [], { a: false, b: true });
  await store.calculateAgain({}, { a: false, b: true });
  assert.deepEqual(sent, [
    ['/api/pay-runs/approvals', { id: 'r', overpaid: [], notElsewhere: ['a'] }],
    ['/api/pay-runs', { ...typed, replaces: 'r', leaveOut: [{ employment: 'b', note: '', paidElsewhere: true }] }],
  ]);
});

test('a correction is thrown away by its id and not read again, and a refusal says why', async () => {
  const thrown = answering(one);
  const store = new RunStore(thrown.api);
  await store.load('r');
  assert.equal(await store.throwAway(), true);
  assert.deepEqual([thrown.sent, thrown.read.length], [[['/api/pay-runs/discards', { id: 'r' }]], 1]);
  const kept = new RunStore(answering(one, 'not_a_draft').api);
  await kept.load('r');
  assert.equal(await kept.throwAway(), false);
  assert.match(problem(kept.state())!, /thrown away/);
});

test('a date is recorded on a run, and taken back', async () => {
  const marked = answering(one);
  const store = new RunStore(marked.api);
  await store.load('r');
  await store.mark('paid', '2027-03-10');
  await store.mark('paid', null);
  assert.deepEqual(marked.sent, [
    ['/api/pay-runs/marks', { id: 'r', kind: 'paid', on: '2027-03-10' }],
    ['/api/pay-runs/marks', { id: 'r', kind: 'paid', on: null }],
  ]);
});

test('a refused approval says why', async () => {
  const { api } = answering(one, 'own_entry');
  const store = new RunStore(api);
  await store.load('r');
  await store.approve();
  assert.match(problem(store.state())!, /Another owner/);
});

test('a second press while the first is being sent sends nothing', async () => {
  const { api, sent } = answering(one);
  const store = new RunStore(api);
  await store.load('r');
  await Promise.all([store.approve(), store.approve()]);
  assert.equal(sent.length, 1);
});

test('an answer that arrives late does not replace a newer one', async () => {
  const waiting: ((response: Response) => void)[] = [];
  const store = new RunsStore(new Api(() => new Promise((resolve) => waiting.push(resolve))));
  const [older, newer] = [store.load('last'), store.load()];
  waiting[1]!(Response.json({ ...list, next: 'newer' }));
  waiting[0]!(Response.json({ ...list, next: 'older' }));
  await Promise.all([older, newer]);
  const state = store.state();
  assert.equal(state.kind === 'ready' && state.view.next, 'newer');
});

test('a refusal for a run that is no longer shown is not told on the next one', async () => {
  const held = Promise.withResolvers<Response>();
  const reads: string[] = [];
  const store = new RunStore(
    new Api(async (path, init) => {
      if (init.method === 'POST') return held.promise;
      reads.push(path);
      return Response.json(one);
    }),
  );
  await store.load('r');
  const again = store.calculateAgain();
  await store.load('s');
  held.resolve(Response.json({ error: { code: 'refused', details: [{ code: 'not_current' }] } }, { status: 400 }));
  assert.equal(await again, undefined);
  assert.equal(problem(store.state()), '');
  assert.deepEqual(reads, ['/api/pay-run?id=r', '/api/pay-run?id=s']);
});

test('that something may have been done is still told when the app cannot be read either', async () => {
  let down = false;
  const store = new RunStore(
    new Api(async () => {
      if (down) throw new Error('down');
      return Response.json(one);
    }),
  );
  await store.load('r');
  down = true;
  assert.equal(await store.calculateAgain(), undefined);
  const state = store.state();
  assert.match((state.kind === 'failed' && state.problem) || '', /look before you do it again/);
});

test('a run made after the owner has moved on is not opened for them', async () => {
  const held = Promise.withResolvers<Response>();
  const store = new RunStore(new Api(async (path, init) => (init.method === 'POST' ? held.promise : Response.json(one))));
  await store.load('r');
  const again = store.calculateAgain();
  await store.load('s');
  held.resolve(Response.json({ id: 'made' }, { status: 201 }));
  assert.equal(await again, undefined);
  assert.equal(store.state().kind, 'ready');
});
