import assert from 'node:assert/strict';
import test from 'node:test';
import { assetCaching, compressedType, encodingFor, onward, postsForms, isCallback, isPage, refusal, securityHeaders, startsSignIn, type Request } from './rules.ts';

const origin = new URL('https://books.example');
const mediaTypes = ['application/json', 'text/csv'];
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
    assert.equal(refusal({ ...post, ...change }, origin, mediaTypes), expected, JSON.stringify(change));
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
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
    'Cache-Control': 'no-store',
  });
  assert.equal(
    securityHeaders('abc', false, true)['Content-Security-Policy'],
    "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-abc'; img-src 'self' data:; font-src 'self'; " +
      "connect-src 'self'; frame-src blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
});

test('the first encoding that the build made and the browser takes is chosen, brotli before gzip', () => {
  const chosen = (accepted: string, made = ['.br', '.gz']) => encodingFor(accepted, (suffix) => made.includes(suffix))?.name;
  assert.equal(chosen('gzip, deflate, br'), 'br');
  assert.equal(chosen('GZIP;q=0.5'), 'gzip');
  assert.equal(chosen('br;q=0, gzip'), 'gzip');
  assert.equal(chosen('br', ['.gz']), undefined);
  assert.equal(chosen('gzip;q=0.000'), undefined);
  assert.equal(chosen(''), undefined);
});

test('a packed file is sent as the type of the file it was made from', () => {
  assert.deepEqual(['/a.js', '/a.css', '/a.svg', '/media/a.txt', '/index.html', '/a.woff2'].map(compressedType), [
    'text/javascript; charset=utf-8',
    'text/css; charset=utf-8',
    'image/svg+xml',
    'text/plain; charset=utf-8',
    undefined,
    undefined,
  ]);
});

test('an app that posts forms sends its own origin with them and nothing to another', () => {
  assert.equal(postsForms(['application/json', 'text/csv']), false);
  assert.equal(securityHeaders('n')['Referrer-Policy'], 'no-referrer');
  for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data']) assert.equal(postsForms([type]), true);
  assert.equal(securityHeaders('n', true)['Referrer-Policy'], 'same-origin');
});

test('the page that goes onward holds the address as text, never as markup', () => {
  const page = onward('https://provider.test/a?x=1&y="><script>');
  assert.match(page, /content="0;url=https:\/\/provider\.test\/a\?x=1&amp;y=&quot;&gt;&lt;script&gt;"/);
  assert.doesNotMatch(page, /<script/);
});

test('only a file named by its content is cached for good', () => {
  for (const name of ['main-5INURTSO.js', 'chunk-CThBxxNs.js', 'chunk-a_b-C1de.js']) {
    assert.equal(assetCaching(`/root/${name}`), 'public, max-age=31536000, immutable', name);
  }
  for (const name of ['favicon-settings.svg', 'logo-service1.js']) assert.equal(assetCaching(`/root/${name}`), 'no-cache', name);
  assert.equal(assetCaching('/root/favicon.ico'), 'no-cache');
  assert.equal(assetCaching('/root/main-component.js'), 'no-cache');
  assert.equal(assetCaching('/root/index.html'), 'no-store');
});

test('the page answers reads outside the server paths, and starting a sign-in is told from its callback', () => {
  for (const path of ['/', '/accounts', '/apiary', '/signin']) assert.ok(isPage('GET', path), path);
  for (const path of ['/api', '/API/x', '/auth/callback', '/healthz', '/healthz/', '/.well-known/openid-configuration', '/.Well-Known/x']) assert.ok(!isPage('GET', path), path);
  assert.ok(!isPage('POST', '/accounts'));
  for (const path of ['/api/signin', '/API/SignIn/', '/auth/signin']) assert.ok(startsSignIn('POST', path), path);
  for (const path of ['/signin', '/api/session', '/api/signing']) assert.ok(!startsSignIn('POST', path), path);
  assert.ok(!startsSignIn('GET', '/api/signin/providers'));
  for (const path of ['/auth/callback', '/Auth/Callback/']) assert.ok(isCallback(path), path);
  for (const path of ['/auth', '/auth/callbacks', '/signin']) assert.ok(!isCallback(path), path);
});
