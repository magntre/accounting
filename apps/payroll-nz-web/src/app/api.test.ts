import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from './api.ts';

const answering = (body: object) => new Api(async () => Response.json(body));

test('a session is taken only with a name, permissions and a time zone', async () => {
  const session = { user: { name: 'Sam' }, permissions: ['hours.read'], timeZone: 'Pacific/Auckland' };
  assert.deepEqual(await answering(session).session(), session);
  for (const missing of ['user', 'permissions', 'timeZone']) {
    await assert.rejects(answering({ ...session, [missing]: undefined }).session(), { code: 'bad_answer' });
    await assert.rejects(answering({ ...session, [missing]: 1 }).session(), { code: 'bad_answer' });
  }
});

test('a week is asked for by its day and taken only whole', async () => {
  const week = { from: '2026-12-21', to: '2026-12-27', days: [], rows: [], mayApprove: [] };
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(path);
    return Response.json(week);
  });
  assert.deepEqual(await api.hours(), week);
  await api.hours('2026-12-14');
  assert.deepEqual(asked, ['/api/hours', '/api/hours?day=2026-12-14']);
  for (const missing of ['from', 'days', 'rows', 'mayApprove']) {
    await assert.rejects(answering({ ...week, [missing]: undefined }).hours(), { code: 'bad_answer' });
  }
});

test('hours are entered and approved as the server reads them', async () => {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, JSON.parse(String(init.body))]);
    return path.endsWith('approvals') ? new Response(null, { status: 204 }) : Response.json({ id: 'h' }, { status: 201 });
  });
  const entry = { employmentId: 'e', date: '2026-12-21', ordinarySeconds: '28800', overtimeSeconds: '0' };
  await api.enterHours(entry);
  await api.approveHours(['a', 'b']);
  assert.deepEqual(sent, [['/api/hours', entry], ['/api/hours/approvals', { ids: ['a', 'b'] }]]);
});

test('leave is asked for, entered and approved on its own routes, and a period taken only whole', async () => {
  const period = { from: '2026-12-21', to: '2027-02-14', entries: [], mayApprove: [] };
  const asked: string[] = [];
  const api = new Api(async (path, init) => {
    asked.push(`${init.method} ${path}`);
    return init.method === 'GET' ? Response.json(period) : new Response(null, { status: 204 });
  });
  assert.deepEqual(await api.leave('2026-12-14'), period);
  await api.enterLeave({ employmentId: 'e', date: '2026-12-21', kind: 'sick', takenSeconds: '28800' });
  await api.approveLeave(['l']);
  assert.deepEqual(asked, ['GET /api/leave?day=2026-12-14', 'POST /api/leave', 'POST /api/leave/approvals']);
  for (const missing of ['from', 'to', 'entries', 'mayApprove']) {
    await assert.rejects(answering({ ...period, [missing]: undefined }).leave(), { code: 'bad_answer' });
  }
});

test('pay runs are taken only whole, and a calculation only with the new run named', async () => {
  const run = { run: { id: 'r' }, pays: [], withoutHours: [] };
  await assert.rejects(answering({ next: null }).runs(), { code: 'bad_answer' });
  for (const missing of ['run', 'pays', 'withoutHours']) await assert.rejects(answering({ ...run, [missing]: undefined }).run('r'), { code: 'bad_answer' });
  await assert.rejects(answering({}).calculate({ frequency: 'weekly', from: '2027-03-01', payDate: '2027-03-10', anniversaryDayInPeriod: false }), { code: 'bad_answer' });
});

test('changes and last days are sent as the server reads them, and a refusal is kept', async () => {
  const sent: [string, unknown][] = [];
  const paidAfter = [{ from: '2026-03-02', to: '2026-03-08' }];
  const refusal = { code: 'refused', requestId: 'r', details: [{ column: 'born', code: 'a run rests on it' }] };
  const api = new Api(async (path, init) => {
    sent.push([path, JSON.parse(String(init.body))]);
    return path.endsWith('ends') ? Response.json({ paidAfter }) : Response.json({ error: refusal }, { status: 400 });
  });
  const end = { code: 'E1', role: 'Cook', start: '2026-01-05', end: '2026-03-04', endReason: 'resigned' };
  const person = { code: 'E1', name: 'Invented, Person', born: '1990-01-01', ird: { state: 'not-given' as const }, bank: { state: 'not-given' as const } };
  assert.deepEqual(await api.recordEnd(end), paidAfter);
  await assert.rejects(api.changePerson(person), { details: refusal.details });
  assert.deepEqual(sent, [['/api/people/ends', end], ['/api/people/changes', person]]);
  await assert.rejects(answering({}).recordEnd(end), { code: 'bad_answer' });
});
