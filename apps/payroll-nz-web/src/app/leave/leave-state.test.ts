import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { editing, LeaveStore, type LeaveState } from './leave-state.ts';

type Ready = Extract<LeaveState, { kind: 'ready' }>;

const taken = { id: 'l', employmentId: 'e', date: '2026-12-22', mayCorrect: true };
const forOwner = { id: 'f', employmentId: 'e', date: '2026-12-23', mayCorrect: false };
const period = { from: '2026-12-21', to: '2027-02-14', entries: [taken, forOwner], mayApprove: ['l'], entry: { earliest: '2026-12-21', kinds: ['sick'], employments: [] } };
const typed = { employmentId: 'e', date: '2026-12-28', kind: 'sick', hours: '8' };

async function opened(view: object = period, refusal?: string) {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    if (init.method === 'GET') return Response.json(view);
    sent.push([path, JSON.parse(String(init.body))]);
    if (!refusal) return new Response(null, { status: 204 });
    return Response.json({ error: { code: 'refused', details: [{ code: refusal }] } }, { status: 400 });
  });
  const store = new LeaveStore(api);
  await store.load();
  return { store, sent, ready: () => store.state() as Ready };
}

test('new leave is sent as typed and the form closes', async () => {
  const { store, sent, ready } = await opened();
  store.pick({ correcting: undefined });
  await store.save(typed);
  assert.deepEqual(sent, [['/api/leave', { employmentId: 'e', date: '2026-12-28', kind: 'sick', hoursHundredths: '800' }]]);
  assert.equal(editing(ready()), undefined);
});

test('a correction keeps who and which day, whatever was typed for them', async () => {
  const { store, sent } = await opened();
  store.pick({ correcting: 'l' });
  await store.save({ ...typed, employmentId: 'other', date: '', hours: '' });
  assert.deepEqual(sent, [['/api/leave', { employmentId: 'e', date: '2026-12-22', replaces: 'l', kind: 'sick', hoursHundredths: '0' }]]);
});

test('leave without who, which day, a kind or readable hours is not sent', async () => {
  const { store, sent, ready } = await opened();
  store.pick({ correcting: undefined });
  for (const [missing, words] of [['employmentId', /who and which day/], ['date', /who and which day/], ['kind', /kind of leave/]] as const) {
    await store.save({ ...typed, [missing]: '' });
    assert.match(ready().problem, words);
  }
  await store.save({ ...typed, hours: 'x' });
  assert.match(ready().problem, /such as/);
  assert.deepEqual(sent, []);
});

test('what may not be corrected or entered opens no form', async () => {
  const closed = await opened();
  for (const correcting of ['f', 'gone']) {
    closed.store.pick({ correcting });
    assert.equal(editing(closed.ready()), undefined);
    await closed.store.save(typed);
  }
  const before = await opened({ ...period, entry: undefined });
  before.store.pick({ correcting: undefined });
  await before.store.save(typed);
  assert.deepEqual([...closed.sent, ...before.sent], []);
});

test('leave the server refuses keeps the form and says why', async () => {
  const { store, ready } = await opened(period, 'already_entered');
  store.pick({ correcting: undefined });
  await store.save(typed);
  assert.match(ready().problem, /has leave already/);
  assert.ok(editing(ready()));
});

test('approval sends the leave the period offers', async () => {
  const { store, sent } = await opened();
  await store.approve();
  assert.deepEqual(sent, [['/api/leave/approvals', { ids: ['l'] }]]);
});
