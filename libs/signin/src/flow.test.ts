import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mock, test } from 'node:test';
import { tenantClaim, testProvider } from '../test/provider.ts';
import type { Database } from '../../database/src/database.ts';
import { readCookie, sealer } from './cookies.ts';
import { SignIn } from './flow.ts';
import { newChecks, Provider } from './provider.ts';
import { providerNames, providerSettings } from './settings.ts';

const origin = new URL('https://books.example');
const sessions = { idleMinutes: 30, hours: 12 };
const cookies = { signIn: '__Host-signin', session: '__Host-session' };
const tid = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';

type Given = { provider?: ReturnType<typeof testProvider>; tenants?: string[] };

function setup({ provider = testProvider(), tenants }: Given = {}) {
  const lookups: string[] = [];
  const database = {
    withLookup: async (key: string, work: (client: object) => unknown) => {
      lookups.push(key);
      return work({ query: async () => ({ rows: [] }) });
    },
  } as unknown as Database;
  const clock = { now: Date.now() };
  const settings = { origin, sessions, cookies, providers: [{ ...provider.settings, tenants }] };
  const signIn = new SignIn(database, settings, () => clock.now, provider.fetch);
  async function arrive(user: { sub: string; tid?: string } = { sub: 'sam' }, before = () => {}) {
    const { redirect, cookie } = await signIn.begin({ provider: 'test' });
    const callback = provider.authorize(redirect, user);
    before();
    return signIn.finish(callback.slice(origin.origin.length), cookie.split(';')[0]);
  }
  return { provider, signIn, lookups, clock, arrive };
}

const refusedAs = (code: string) => `/signin?error=${code}`;

test('a sound answer is looked up by issuer and subject, never by email', async () => {
  const { arrive, lookups } = setup();
  const { location, cookies } = await arrive();
  assert.equal(location, refusedAs('not_linked'));
  assert.deepEqual(lookups, ['https://provider.test sam']);
  assert.deepEqual(cookies, ['__Host-signin=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0']);
});

test('after signing in a person lands on the page they asked for, if the app has it', async () => {
  const row = { tenant_id: tid, user_id: 'sam' };
  const client = { query: async () => ({ rows: [row], rowCount: 1 }) };
  const run = async (_key: string, work: (given: object) => unknown) => work(client);
  const database = { withLookup: run, withTenant: run } as unknown as Database;
  const provider = testProvider();
  const settings = { origin, sessions, cookies, providers: [provider.settings], pages: ['/people/:ref'] };
  const signIn = new SignIn(database, settings, Date.now, provider.fetch);
  for (const [page, lands] of [['/people/a1', '/people/a1'], ['//elsewhere.test', '/'], [undefined, '/']]) {
    const { redirect, cookie } = await signIn.begin({ provider: 'test', page });
    const callback = provider.authorize(redirect, { sub: 'sam' }).slice(origin.origin.length);
    const { location } = await signIn.finish(`${callback}&page=/people/other`, cookie.split(';')[0]);
    assert.equal(location, lands, String(page));
  }
});

test('the sign-in cookie and the redirect carry what the flow needs', async () => {
  const { signIn } = setup();
  const { redirect, cookie } = await signIn.begin({ provider: 'test', code: 'ABCD-EFGH' });
  assert.match(cookie, /^__Host-signin=[\w-]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  const query = new URL(redirect).searchParams;
  assert.equal(query.get('redirect_uri'), 'https://books.example/auth/callback');
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.ok(query.get('state') && query.get('nonce'));
  assert.doesNotMatch(redirect, /ABCD/);
});

test('a token that is wrong in any way signs nobody in', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const faults = [
    { claims: { nonce: 'another' } },
    { claims: { aud: 'another' } },
    { claims: { iss: 'https://another.test' } },
    { claims: { exp: 1 } },
    { signer: other },
  ];
  for (const fault of faults) {
    const { provider, arrive, lookups } = setup();
    Object.assign(provider.faults, fault);
    const { location, failure } = await arrive();
    assert.equal(location, refusedAs('signin_failed'), JSON.stringify(fault.claims ?? 'signature'));
    assert.equal(failure?.code, 'signin_failed');
    assert.deepEqual(lookups, []);
  }
});

test('without its own cookie and state a callback sends nothing to the provider', async () => {
  const { provider, signIn, clock } = setup();
  const { redirect, cookie } = await signIn.begin({ provider: 'test' });
  const sent = cookie.split(';')[0];
  const path = provider.authorize(redirect, { sub: 'sam' }).slice(origin.origin.length);
  provider.asked.length = 0;
  for (const [url, cookies] of [
    [path, undefined],
    [path, `${sent.slice(0, 40)}${sent[40] === 'A' ? 'B' : 'A'}${sent.slice(41)}`],
    ['/auth/callback?code=x&state=another', sent],
    ['/auth/callback?code=x', sent],
  ] as const) {
    assert.equal((await signIn.finish(url, cookies)).location, refusedAs('signin_failed'));
  }
  clock.now += 600_000;
  assert.equal((await signIn.finish(path, sent)).location, refusedAs('signin_failed'));
  assert.deepEqual(provider.asked, []);
});

test('a sealed cookie is new each time and opens until it expires', () => {
  const { seal, open } = sealer('one');
  const pending = { provider: 'test', state: 's', nonce: 'n', verifier: 'v', expires: 1000 };
  const [first, second] = [seal(pending), seal(pending)];
  assert.notEqual(first, second);
  assert.deepEqual(open(first, 999), pending);
  assert.equal(open(first, 1000), undefined);
  assert.equal(open(sealer('one').seal(pending), 0), undefined);
  assert.equal(open(`${first.slice(0, 20)}${first[20] === 'A' ? 'B' : 'A'}${first.slice(21)}`, 0), undefined);
  assert.equal(readCookie(`a=1; ${cookies.signIn}=${first}`, cookies.signIn), first);
});

test('a provider that does not answer is remembered for 30 seconds', async () => {
  const { provider, signIn, clock } = setup();
  provider.faults.down = true;
  const unavailable = { code: 'provider_unavailable' };
  await assert.rejects(signIn.begin({ provider: 'test' }), unavailable);
  provider.faults.down = false;
  clock.now += 29_999;
  await assert.rejects(signIn.begin({ provider: 'test' }), unavailable);
  assert.equal(provider.asked.length, 1);
  clock.now += 1;
  await signIn.begin({ provider: 'test' });
});

test('a key the provider has rotated to is fetched', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    const { provider, arrive } = setup();
    await arrive();
    provider.rotate();
    mock.timers.tick(61_000);
    assert.equal((await arrive()).location, refusedAs('not_linked'));
  } finally {
    mock.timers.reset();
  }
});

test('a templated issuer needs a tenant id, a key of that issuer and an allowed tenant', async () => {
  const issuer = 'https://login.microsoftonline.com/common/v2.0';
  const published = `https://login.microsoftonline.com/${tenantClaim}/v2.0`;
  const tried = async (keyIssuer: string | undefined, user: { sub: string; tid?: string }, tenants?: string[]) => {
    const provider = testProvider(issuer, published);
    provider.faults.keyIssuer = keyIssuer;
    return (await setup({ provider, tenants }).arrive(user)).location;
  };
  const sam = { sub: 'sam', tid };
  assert.equal(await tried(published, sam), refusedAs('not_linked'));
  assert.equal(await tried(published, sam, [tid]), refusedAs('not_linked'));
  assert.equal(await tried(published, sam, [tid.replace('6', '7')]), refusedAs('signin_failed'));
  assert.equal(await tried(published, { sub: 'sam', tid: 'common' }), refusedAs('signin_failed'));
  assert.equal(await tried(published.replace(tenantClaim, tid.replace('6', '7')), sam), refusedAs('signin_failed'));
  assert.equal(await tried(undefined, sam), refusedAs('signin_failed'));
});

test('a provider that stops answering during sign-in is reported as unavailable', async () => {
  const { provider, arrive, lookups } = setup();
  const { location, failure } = await arrive(undefined, () => (provider.faults.lost = true));
  assert.equal(location, refusedAs('provider_unavailable'));
  assert.equal(failure?.code, 'provider_unavailable');
  assert.deepEqual(lookups, []);
});

test('a database that fails leaves nobody signed in', async () => {
  const provider = testProvider();
  const database = { withLookup: async () => Promise.reject(new Error('gone')) } as unknown as Database;
  const signIn = new SignIn(database, { origin, sessions, cookies, providers: [provider.settings] }, Date.now, provider.fetch);
  const { redirect, cookie } = await signIn.begin({ provider: 'test' });
  const callback = provider.authorize(redirect, { sub: 'sam' }).slice(origin.origin.length);
  const { location, cookies: set } = await signIn.finish(callback, cookie.split(';')[0]);
  assert.equal(location, refusedAs('unavailable'));
  assert.equal(set.length, 1);
  assert.match(set[0], /^__Host-signin=;/);
});

test('an email is kept only when it is short plain text', async () => {
  const provider = testProvider();
  const client = new Provider(provider.settings, Date.now, provider.fetch);
  for (const [email, kept] of [['sam@provider.test', 'sam@provider.test'], ['a\nb', null], ['a'.repeat(254), 'a'.repeat(254)], ['a'.repeat(255), null], [7, null]]) {
    const checks = newChecks();
    const redirect = await client.authorize('https://books.example/auth/callback', checks);
    provider.faults.claims = { email };
    const identity = await client.identify(new URL(provider.authorize(redirect, { sub: 'sam' })), checks);
    assert.equal(identity.email, kept);
  }
});

test('only a known provider and a short code begin a sign-in', async () => {
  const { signIn } = setup();
  for (const body of [undefined, {}, { provider: 'other' }, { provider: 'test', code: 1 }, { provider: 'test', code: '' }, { provider: 'test', code: 'a'.repeat(65) }]) {
    await assert.rejects(signIn.begin(body), { code: 'bad_request' }, JSON.stringify(body));
  }
});

test('provider settings are checked before serving', () => {
  const env = {
    EXAMPLE_SIGNIN_PROVIDERS: 'work-id',
    EXAMPLE_SIGNIN_WORK_ID_ISSUER: 'https://issuer.test',
    EXAMPLE_SIGNIN_WORK_ID_CLIENT_ID: 'accounting',
    EXAMPLE_SIGNIN_WORK_ID_CLIENT_SECRET_FILE: new URL(import.meta.url).pathname,
  };
  assert.deepEqual(providerSettings({}, 'EXAMPLE'), []);
  assert.equal(providerSettings(env, 'EXAMPLE')[0].clientId, 'accounting');
  assert.equal(providerSettings(env, 'EXAMPLE')[0].label, 'work-id');
  assert.equal(providerSettings({ ...env, EXAMPLE_SIGNIN_WORK_ID_LABEL: 'Work' }, 'EXAMPLE')[0].label, 'Work');
  for (const [name, value] of [
    ['ISSUER', 'http://issuer.test'],
    ['ISSUER', 'https://issuer.test?a=1'],
    ['CLIENT_ID', ''],
    ['CLIENT_SECRET_FILE', '/nothing'],
    ['TENANTS', 'contoso'],
    ['LABEL', 'a'.repeat(41)],
    ['LABEL', 'a\nb'],
  ]) {
    const bad = { ...env, [`EXAMPLE_SIGNIN_WORK_ID_${name}`]: value };
    assert.throws(() => providerSettings(bad, 'EXAMPLE'), new RegExp(`EXAMPLE_SIGNIN_WORK_ID_${name}`), value);
  }
  for (const names of ['Google', 'a,a', 'a b']) {
    assert.throws(() => providerNames({ EXAMPLE_SIGNIN_PROVIDERS: names }, 'EXAMPLE'), /EXAMPLE_SIGNIN_PROVIDERS/);
  }
});
