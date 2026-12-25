import assert from 'node:assert/strict';
import test from 'node:test';
import { protect } from './serve.ts';

test('a sign-in over its limit is refused, and a return over its own is sent back to the page', () => {
  const noted: string[] = [];
  const guard = protect({
    origin: new URL('https://books.example'),
    mediaTypes: ['application/json'],
    signInsPerAddress: 1,
    apiPerAddress: 100,
    now: () => 0,
    refuse: (_response, code) => noted.push(code),
    turnedBack: () => noted.push('turned back'),
  });
  const ask = (method: string, path: string) => {
    const answer: { status?: number; location?: string; passed: boolean } = { passed: false };
    const headers = { host: 'books.example', origin: 'https://books.example', 'content-type': 'application/json' };
    const response = {
      locals: {},
      setHeader: () => {},
      writeHead: (status: number, { Location }: { Location: string }) => {
        Object.assign(answer, { status, location: Location });
        return { end: () => {} };
      },
    };
    guard({ method, path, headers, socket: {} } as never, response as never, () => (answer.passed = true));
    return answer;
  };
  assert.ok(ask('POST', '/api/signin').passed);
  assert.ok(!ask('POST', '/api/signin').passed);
  assert.deepEqual(noted.splice(0), ['too_many_requests']);
  for (let returned = 0; returned < 6; returned++) assert.ok(ask('GET', '/auth/callback').passed);
  assert.deepEqual(ask('GET', '/auth/callback'), { status: 303, location: '/signin?error=too_many_requests', passed: false });
  assert.deepEqual(noted, ['turned back']);
  assert.ok(ask('GET', '/api/signin/providers').passed);
});

test('the headers of an app that posts forms keep its own origin on them', () => {
  const policy = (mediaTypes: string[]) => {
    const headers: Record<string, string> = {};
    const guard = protect({ origin: new URL('https://books.example'), mediaTypes, signInsPerAddress: 1, apiPerAddress: 100, now: () => 0, refuse: () => {} });
    const response = { locals: {}, setHeader: (name: string, value: string) => (headers[name] = value) };
    guard({ method: 'GET', path: '/', headers: { host: 'books.example' }, socket: {} } as never, response as never, () => {});
    return headers['Referrer-Policy'];
  };
  assert.equal(policy(['application/json']), 'no-referrer');
  assert.equal(policy(['application/x-www-form-urlencoded']), 'same-origin');
});

test('requests of the API are limited by address, and pages are not', () => {
  const guard = protect({
    origin: new URL('https://books.example'),
    mediaTypes: ['application/json'],
    signInsPerAddress: 1,
    apiPerAddress: 2,
    now: () => 0,
    refuse: () => {},
  });
  const passes = (method: string, path: string, remoteAddress: string) => {
    let passed = false;
    const headers = { host: 'books.example', origin: 'https://books.example', 'content-type': 'application/json' };
    const response = { locals: {}, setHeader: () => {} };
    guard({ method, path, headers, socket: { remoteAddress } } as never, response as never, () => (passed = true));
    return passed;
  };
  assert.deepEqual(
    ['/api/session', '/healthz', '/api/session', '/accounts'].map((path) => passes('GET', path, '192.0.2.1')),
    [true, true, false, true],
  );
  assert.ok(passes('GET', '/api/session', '192.0.2.2'));
});
