import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError, unanswered, type Send } from './api.ts';

function server(status: number, body?: unknown) {
  const calls: { path: string; init: RequestInit }[] = [];
  const send: Send = async (path, init) => {
    calls.push({ path, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { api: new Api(send), calls };
}

test('a change is sent as JSON, also without a body', async () => {
  const { api, calls } = server(204);
  await api.signOut();
  assert.equal(calls.length, 1);
  const { signal, ...init } = calls[0]!.init;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual([calls[0]!.path, init], ['/api/session', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: undefined, credentials: 'same-origin' }]);
});

test('an empty one-time code is left out', async () => {
  const { api, calls } = server(200, { redirect: 'https://provider.example.test/authorize' });
  assert.equal(await api.startSignIn('work', ''), 'https://provider.example.test/authorize');
  assert.deepEqual([calls[0]?.path, calls[0]?.init.body], ['/api/signin', '{"provider":"work"}']);
});

test('a one-time code is sent', async () => {
  const { api, calls } = server(200, { redirect: 'https://provider.example.test/authorize' });
  await api.startSignIn('work', 'abc');
  assert.equal(calls[0]?.init.body, '{"provider":"work","code":"abc"}');
});

test('the ways to sign in are read from their route', async () => {
  const { api, calls } = server(200, { providers: [] });
  await api.providers();
  assert.equal(calls[0]?.path, '/api/signin/providers');
});

test('only a lost connection, too many requests and a server failure are worth another try', () => {
  const retryable = [0, 400, 401, 403, 404, 429, 500, 503].filter((status) => new ApiError(status, '', '').retryable);
  assert.deepEqual(retryable, [0, 429, 500, 503]);
});

test('a redirect that is not HTTPS is refused', async () => {
  for (const redirect of ['javascript:alert(1)', 'http://provider.example.test/', '//provider.example.test/']) {
    await assert.rejects(server(200, { redirect }).api.startSignIn('work', ''), { code: 'bad_redirect' });
  }
});

test('an error carries its status, code and reference', async () => {
  const { api } = server(503, { error: { code: 'unavailable', requestId: 'r-1' } });
  await assert.rejects(api.session(), (error: ApiError) => {
    assert.deepEqual([error.status, error.code, error.requestId, error.retryable], [503, 'unavailable', 'r-1', true]);
    return true;
  });
});

test('an answer that is not the app and a lost connection are still errors with a code', async () => {
  await assert.rejects(server(404, 'nothing here').api.session(), { status: 404, code: 'unknown' });
  const lost = new Api(async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(lost.session(), { status: 0, code: 'unreachable' });
});

test('a success without the expected body is an error', async () => {
  for (const body of [undefined, 'a page', {}, { user: {} }, { user: { name: 'Sam Reed' } }, { user: { name: 'Sam Reed' }, decimals: -1 }, { user: { name: 'Sam Reed' }, decimals: 5 }, { user: { name: 'Sam Reed' }, decimals: 2 }, { user: { name: 'Sam Reed' }, decimals: 2, timeZone: 'UTC' }, { user: { name: 'Sam Reed' }, permissions: 'bank.read', decimals: 2, timeZone: 'UTC', currency: 'NZD' }]) await assert.rejects(server(200, body).api.session(), { code: 'bad_answer' });
  for (const decimals of [0, 4]) assert.equal((await server(200, { user: { name: 'Sam Reed' }, decimals, timeZone: 'UTC', currency: 'NZD' }).api.session()).decimals, decimals);
  await assert.rejects(server(204).api.session(), { code: 'bad_answer' });
  await assert.rejects(server(204).api.providers(), { code: 'bad_answer' });
  await assert.rejects(server(200, {}).api.providers(), { code: 'bad_answer' });
  await assert.rejects(server(200, {}).api.startSignIn('work', ''), { code: 'bad_answer' });
});

test('a file is sent as CSV, byte for byte', async () => {
  const { api, calls } = server(200, {});
  const file = new Blob(['code,name,type\r\n']);
  await api.postCsv('/api/accounts/import', file);
  assert.equal(calls[0]?.init.body, file);
  assert.deepEqual(calls[0]?.init.headers, { 'Content-Type': 'text/csv' });
});

test('a refused file keeps the rows that were refused', async () => {
  const details = [{ code: 'bad_type', row: 3, column: 'type' }];
  const { api } = server(400, { error: { code: 'refused', requestId: 'r-2', details } });
  await assert.rejects(api.postCsv('/api/accounts/import', new Blob()), (error: ApiError) => {
    assert.deepEqual(error.details, details);
    return true;
  });
});

test('only no answer and a server failure leave the outcome unknown', () => {
  assert.deepEqual([0, 400, 409, 499, 500, 503].map((status) => unanswered({ status })), [true, false, false, false, true, true]);
});
