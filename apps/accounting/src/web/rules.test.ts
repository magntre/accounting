import assert from 'node:assert/strict';
import test from 'node:test';
import { codeFor, errorBody, errors } from './errors.ts';
import { assetCaching, isPage, isSignIn, refusal, securityHeaders, type Request } from './rules.ts';

const origin = new URL('https://books.example');
const post = { method: 'POST', host: 'books.example', origin: 'https://books.example', contentType: 'application/json' };

test('a request for another host, from another site or of another type is refused', () => {
  const cases: [Partial<Request>, string | undefined][] = [
    [{}, undefined],
    [{ host: 'books.example:443' }, undefined],
    [{ host: 'BOOKS.example' }, undefined],
    [{ contentType: 'text/csv; charset=utf-8' }, undefined],
    [{ method: 'GET', origin: undefined, contentType: undefined }, undefined],
    [{ method: 'HEAD', origin: 'https://elsewhere.example' }, undefined],
    [{ host: undefined }, 'wrong_host'],
    [{ host: 'books.example.evil.example' }, 'wrong_host'],
    [{ host: 'books.example:444' }, 'wrong_host'],
    [{ origin: undefined }, 'wrong_origin'],
    [{ origin: 'null' }, 'wrong_origin'],
    [{ origin: 'http://books.example' }, 'wrong_origin'],
    [{ method: 'OPTIONS', origin: 'https://elsewhere.example' }, 'wrong_origin'],
    [{ contentType: undefined }, 'unsupported_media_type'],
    [{ contentType: 'text/plain' }, 'unsupported_media_type'],
    [{ method: 'DELETE', contentType: 'multipart/form-data' }, 'unsupported_media_type'],
  ];
  for (const [change, expected] of cases) {
    assert.equal(refusal({ ...post, ...change }, origin), expected, JSON.stringify(change));
  }
});

test('security headers are exactly these', () => {
  assert.deepEqual(securityHeaders('abc'), {
    'Strict-Transport-Security': 'max-age=31536000',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-abc'; img-src 'self' data:; font-src 'self'; " +
      "connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  });
});

test('only a file named by its content is cached for good', () => {
  assert.equal(assetCaching('/root/main-5INURTSO.js'), 'public, max-age=31536000, immutable');
  assert.equal(assetCaching('/root/favicon.ico'), 'no-cache');
  assert.equal(assetCaching('/root/main-component.js'), 'no-cache');
  assert.equal(assetCaching('/root/index.html'), 'no-store');
});

test('the page answers reads outside the server paths, and sign-in paths are told apart', () => {
  for (const path of ['/', '/accounts', '/apiary', '/signin']) assert.ok(isPage('GET', path), path);
  for (const path of ['/api', '/API/x', '/auth/callback', '/healthz', '/healthz/']) assert.ok(!isPage('GET', path), path);
  assert.ok(!isPage('POST', '/accounts'));
  for (const path of ['/api/signin', '/api/signin/providers', '/Auth/callback']) assert.ok(isSignIn(path), path);
  for (const path of ['/signin', '/api/session', '/api/signing']) assert.ok(!isSignIn(path), path);
});

test('an error keeps only its code, and only a passing one is retryable', () => {
  assert.equal(codeFor({ status: 413 }), 'too_large');
  assert.equal(codeFor({ getStatus: () => 404 }), 'not_found');
  assert.equal(codeFor({ status: 418 }), 'bad_request');
  assert.equal(codeFor(new Error('secret detail')), 'internal');
  assert.deepEqual(errorBody('internal', 'r'), { error: { code: 'internal', message: 'something went wrong', requestId: 'r' } });
  assert.deepEqual(
    Object.entries(errors).filter(([, entry]) => entry.retryable).map(([code]) => code),
    ['too_many_requests', 'unavailable', 'provider_unavailable'],
  );
});
