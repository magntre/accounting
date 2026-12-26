import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { editing, HoursStore, type HoursState } from './hours-state.ts';

type Ready = Extract<HoursState, { kind: 'ready' }>;

const monday = { employmentId: 'e', date: '2026-12-21' };
const week = { from: monday.date, to: '2026-12-27', days: [monday.date], mayApprove: ['h'], rows: [{ employmentId: 'e', cells: [{ date: monday.date, mayEnter: true }] }] };
const refusal = { error: { code: 'refused', requestId: 'r', details: [{ code: 'already_entered' }] } };

async function opened(write = () => new Response(null, { status: 204 })) {
  const sent: unknown[] = [];
  const reads: string[] = [];
  const answers = { read: (): Response | Promise<Response> => Response.json(week) };
  const api = new Api(async (path, init) => {
    if (init.method === 'GET') {
      reads.push(path);
      return answers.read();
    }
    sent.push(JSON.parse(String(init.body)));
    return write();
  });
  const store = new HoursStore(api);
  await store.load('2026-12-21');
  return { store, sent, reads, answers, ready: () => store.state() as Ready };
}

test('saved twice at once it is sent once, the form closes and the week is read again', async () => {
  const { store, sent, reads, ready } = await opened();
  store.pick(monday);
  await Promise.all([store.save('8', ''), store.save('8', '')]);
  assert.deepEqual(sent, [{ ...monday, ordinaryHundredths: '800', overtimeHundredths: '0' }]);
  assert.equal(reads.length, 2);
  assert.equal(editing(ready()), undefined);
  assert.deepEqual([ready().busy, ready().problem], [false, '']);
});

test('a refusal is told, the form stays and the week is read again', async () => {
  const { store, reads, ready } = await opened(() => Response.json(refusal, { status: 409 }));
  store.pick(monday);
  await store.save('8', '');
  assert.match(ready().problem, /hours already/);
  assert.equal(editing(ready())?.cell.date, monday.date);
  assert.equal(reads.length, 2);
  store.pick(monday);
  assert.equal(ready().problem, '');
});

test('nothing is sent for hours that cannot be read or for no day picked', async () => {
  const { store, sent, ready } = await opened();
  await store.save('8', '');
  store.pick(monday);
  await store.save('7,5', '');
  assert.match(ready().problem, /such as 7.5/);
  assert.deepEqual(sent, []);
});

test('approval sends what the week offers, once', async () => {
  const { store, sent } = await opened();
  await Promise.all([store.approve(), store.approve()]);
  assert.deepEqual(sent, [{ ids: ['h'] }]);
});

test('a week that cannot be read says its reference and can be asked for again', async () => {
  const { store, reads, answers } = await opened();
  answers.read = () => Response.json({ error: { code: 'internal', requestId: 'r1' } }, { status: 500 });
  await store.load('2026-12-14');
  assert.deepEqual(store.state(), { kind: 'failed', reference: 'r1' });
  answers.read = () => Response.json(week);
  await store.reload();
  assert.equal(store.state().kind, 'ready');
  assert.equal(reads.at(-1), '/api/hours?day=2026-12-14');
  await store.load();
  assert.equal(reads.at(-1), '/api/hours');
});

test('a late answer for an earlier week is not shown', async () => {
  const { store, answers, ready } = await opened();
  const held = Promise.withResolvers<Response>();
  answers.read = () => held.promise;
  const earlier = store.load('2026-12-07');
  answers.read = () => Response.json({ ...week, from: 'later' });
  await store.load('2026-12-14');
  held.resolve(Response.json({ ...week, from: 'earlier' }));
  await earlier;
  assert.equal(ready().view.from, 'later');
});

test('a day the week does not let be entered opens no form and sends nothing', async () => {
  const { store, sent, answers, ready } = await opened();
  answers.read = () => Response.json({ ...week, rows: [{ employmentId: 'e', cells: [{ date: monday.date, mayEnter: false }] }] });
  await store.load();
  store.pick(monday);
  await store.save('8', '');
  assert.equal(editing(ready()), undefined);
  assert.deepEqual(sent, []);
});

test('a refusal that comes after moving to another week is not told there', async () => {
  const held = Promise.withResolvers<Response>();
  const { store, reads, ready } = await opened(() => held.promise as never);
  store.pick(monday);
  const saving = store.save('8', '');
  await store.load('2026-12-28');
  held.resolve(Response.json(refusal, { status: 409 }));
  await saving;
  assert.equal(ready().problem, '');
  assert.deepEqual(reads, ['/api/hours?day=2026-12-21', '/api/hours?day=2026-12-28']);
});

test('that the app does not answer is still told when the week cannot be read either', async () => {
  let down = false;
  const { store, answers } = await opened(() => {
    down = true;
    throw new Error('down');
  });
  answers.read = () => (down ? Response.json({}, { status: 503 }) : Response.json(week));
  store.pick(monday);
  await store.save('8', '');
  const state = store.state();
  assert.match((state.kind === 'failed' && state.problem) || '', /not answering/);
});
