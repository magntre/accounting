import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { authenticator, dismissRefused } from './authenticator-api.ts';
import { AuthenticatorStore } from './authenticator-state.ts';
import { codeProblem, grouped, refusedWords } from './authenticator-texts.ts';

const locked = { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refused = (code: string, value?: string) => json({ error: { code: 'refused', details: [{ code, value }] } }, 422);

function server(answers: Record<string, () => Response>) {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    const call = `${init?.method} ${path}`;
    calls.push(`${call} ${init?.body ?? ''}`.trim());
    return (answers[call] ?? (() => json(locked)))();
  });
  return { calls, store: new AuthenticatorStore(api, () => 'Pacific/Auckland') };
}

test('an answer without its flags is not taken', async () => {
  for (const body of [{ setUp: true }, { ...locked, unlockedUntil: 'soon' }, { ...locked, refusedCodes: { count: 1.5, last: '2026-07-01T02:30:00Z' } }]) {
    await assert.rejects(authenticator(new Api(async () => json(body))), ApiError);
  }
});

test('a code is sent without its spaces, and an empty one is not sent', async () => {
  const { calls, store } = server({ 'POST /api/session/unlock': () => json({ unlockedUntil: '2026-07-01T02:30:00Z' }) });
  await store.unlock('  ');
  assert.deepEqual(calls, []);
  await store.unlock('123 456');
  assert.equal(calls[0], 'POST /api/session/unlock {"code":"123456"}');
  assert.deepEqual(store.step(), { kind: 'done', words: '' });
  assert.equal(calls[1], 'GET /api/session/authenticator');
});

test('a replaced authenticator reads nothing more, because the session is gone', async () => {
  const { calls, store } = server({ 'POST /api/session/authenticator/confirm': () => json({ replaced: true }) });
  await store.confirm('123456');
  assert.equal(store.replaced(), true);
  assert.equal(calls.length, 1);
});

test('a first authenticator is confirmed and the state read again', async () => {
  const { calls, store } = server({ 'POST /api/session/authenticator/confirm': () => json({ replaced: false }) });
  await store.confirm('123456');
  assert.deepEqual(store.step(), { kind: 'done', words: 'Your authenticator is set up.' });
  assert.equal(store.enrolment(), null);
  assert.equal(calls[1], 'GET /api/session/authenticator');
});

test('a wrong code is said and the state read again, and locking deletes the unlock', async () => {
  const { calls, store } = server({ 'POST /api/session/unlock': () => refused('code_wrong'), 'DELETE /api/session/unlock': () => new Response(null, { status: 204 }) });
  await store.unlock('000000');
  assert.equal(store.step().kind, 'refused');
  assert.equal(store.view().kind, 'ready');
  await store.lock();
  assert.equal(calls[2], 'DELETE /api/session/unlock');
  assert.equal(calls[3], 'GET /api/session/authenticator');
  assert.deepEqual(store.step(), { kind: 'done', words: '' });
});

test('dismissing sends the last refused time back', async () => {
  const sent: string[] = [];
  await dismissRefused(new Api(async (path, init) => (sent.push(`${path} ${init?.body}`), new Response(null, { status: 204 }))), '2026-07-01T02:30:00Z');
  assert.deepEqual(sent, ['/api/session/authenticator/seen {"through":"2026-07-01T02:30:00Z"}']);
});

test('setting up that ran out drops the key, so it can be started again', async () => {
  const { store } = server({
    'POST /api/session/authenticator/enrol': () => json({ secret: 'ABCDEFGH', uri: 'otpauth://totp/x' }),
    'POST /api/session/authenticator/confirm': () => refused('not_started'),
  });
  await store.start('');
  assert.equal(store.enrolment()?.secret, 'ABCDEFGH');
  await store.confirm('123456');
  assert.equal(store.enrolment(), null);
  assert.deepEqual(store.step(), { kind: 'refused', words: 'Setting up ran out of time or tries. Start again.' });
});

test('each refusal says what to do', () => {
  const wait = new ApiError(422, 'refused', 'r1', [{ code: 'code_wait', value: '2026-07-01T02:30:00Z' }]);
  assert.equal(codeProblem(wait, 'Pacific/Auckland'), 'Too many wrong codes. Try again after 2:30 pm.');
  assert.match(codeProblem(new ApiError(422, 'refused', 'r1', [{ code: 'code_wrong' }]), 'UTC'), /newest one/);
});

test('refused codes are counted with their last time, and a key is read in fours', () => {
  assert.match(refusedWords({ count: 1, last: '2026-07-01T02:30:00Z' }, 'Pacific/Auckland'), /^1 wrong code was typed in for your account, the last on 1 Jul 2026 at 2:30 pm\./);
  assert.match(refusedWords({ count: 1, last: '2026-07-01T02:30:00Z' }, 'UTC'), /on 1 Jul 2026 at /);
  assert.match(refusedWords({ count: 5, last: '2026-07-01T02:30:00Z' }, 'UTC'), /^5 wrong codes were /);
  assert.equal(grouped('ABCDEFGHIJ'), 'ABCD EFGH IJ');
});
