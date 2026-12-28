import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from './api.ts';
import { signInRoutes } from './routes.ts';
import { SessionStore } from './session-state.ts';

const session = { user: { name: 'Sam Reed' }, country: 'NZ', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' };

class Source extends Api {
  session(): Promise<unknown> {
    return this.call('GET', `/${signInRoutes.session}`);
  }
}

function store(...answers: number[]) {
  let calls = 0;
  const api = new Source(async () => {
    const status = answers[calls++] ?? 500;
    return new Response(status === 204 ? null : JSON.stringify(status === 200 ? session : { error: { code: 'unauthorized', requestId: 'r-1' } }), { status });
  });
  return { api, store: new SessionStore(api), calls: () => calls };
}

test('the session is read once, however many ask', async () => {
  const one = store(200);
  await Promise.all([one.store.load(), one.store.load()]);
  assert.equal(one.calls(), 1);
  assert.deepEqual(one.store.state(), { kind: 'signed-in', session });
});

test('without a session the person is signed out, not told it ended', async () => {
  assert.deepEqual(await store(401).store.load(), { kind: 'signed-out', ended: false });
});

test('a failure to read the session is kept with its reference', async () => {
  const state = await store(503).store.load();
  assert.deepEqual(state.kind === 'failed' && [state.error.status, state.error.requestId], [503, 'r-1']);
});

test('a 401 from any call while signed in ends the session without asking again', async () => {
  const one = store(200, 401);
  await one.store.load();
  await assert.rejects(one.api.providers(), { status: 401 });
  assert.deepEqual(await one.store.load(), { kind: 'signed-out', ended: true });
  assert.equal(one.calls(), 2);
});

test('signing out works also when the session is already gone, and not when the server fails', async () => {
  for (const status of [204, 401]) {
    const one = store(200, status);
    await one.store.load();
    await one.store.signOut();
    assert.deepEqual(one.store.state(), { kind: 'signed-out', ended: false });
  }
  const failing = store(200, 500);
  await failing.store.load();
  await assert.rejects(failing.store.signOut(), { status: 500 });
  assert.equal(failing.store.state().kind, 'signed-in');
});

test('a change is kept over earlier ones, and only while signed in', async () => {
  const one = store(200);
  one.store.amend({ permissions: ['reports.read'] });
  await one.store.load();
  one.store.amend({ businessName: 'Reed Joinery' });
  one.store.amend({ finalThrough: '2026-03-31' });
  assert.deepEqual(await one.store.load(), { kind: 'signed-in', session: { ...session, businessName: 'Reed Joinery', finalThrough: '2026-03-31' } });
});
