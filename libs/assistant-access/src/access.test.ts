import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as send } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { assistantAccess } from './access.ts';
import type { Ended, Held, Kept, Store } from './store.ts';

const issuer = 'https://books.example';
const resource = `${issuer}/api/mcp`;
const web = 'https://assistant.example/client.json';
const local = 'https://assistant.example/local.json';
const signing = 'https://assistant.example/signing.json';
const lookalikes = [
  'https://other.example/callback',
  'http://assistant.example/callback',
  'http://localhost:@other.example/callback',
  'http://localhost.other.example/callback',
].map((redirect, at) => [`https://assistant.example/${at}.json`, redirect] as const);
const documents: Record<string, object> = {
  ...Object.fromEntries(lookalikes.map(([client, redirect]) => [client, { redirect_uris: [redirect], token_endpoint_auth_method: 'none' }])),
  [web]: { redirect_uris: ['https://assistant.example/callback'], token_endpoint_auth_method: 'none' },
  [local]: { redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' },
  [signing]: { redirect_uris: ['https://assistant.example/callback'], token_endpoint_auth_method: 'private_key_jwt', jwks_uri: 'https://assistant.example/jwks' },
};
const fetched: string[] = [];
const rows = new Map<string, Kept & Held>();
const key = (kind: string, digest: Buffer) => `${kind} ${digest.toString('hex')}`;
const store: Store = {
  keep: async (kind, digest, kept) => void rows.set(key(kind, digest), { ...kept, used: false }),
  async find(kind, digest) {
    if (broken) throw new TypeError('no database');
    return rows.get(key(kind, digest));
  },
  async use(kind, digest) {
    const row = rows.get(key(kind, digest));
    if (!row || row.used || overtaken) return false;
    row.used = true;
    return true;
  },
  remove: async (kind, digest) => void rows.delete(key(kind, digest)),
  async end(grant, why) {
    ended.push(why);
    for (const [name, row] of rows) if (row.grant.equals(grant)) rows.delete(name);
  },
};
const ended: (Ended | undefined)[] = [];
const heard = () => [...new Set(ended.splice(0))];
let disabled = false;
let overtaken = false;
let broken = false;
const failures: string[] = [];

const access = assistantAccess({
  issuer,
  resourcePath: '/api/mcp',
  consentPath: '/assistant/consent',
  scopes: ['books.reports', 'books.bank'],
  clientHosts: ['assistant.example'],
  store,
  active: async () => !disabled,
  failed: (error) => void failures.push(error.name),
  fetch: async (url) => {
    fetched.push(String(url));
    const document = documents[String(url)];
    return Response.json(document ? { client_id: String(url), client_name: 'An assistant', grant_types: ['authorization_code', 'refresh_token'], ...document } : {}, { status: document ? 200 : 404 });
  },
});

const server = createServer((request, response) => {
  if (request.url!.startsWith('/assistant/consent/') && request.method !== 'POST') {
    const id = request.url!.split('/').at(-1)!;
    const answer = request.method === 'PUT' ? access.cancel(request, response, id) : access.asked(request, response, id);
    return void answer.then((found) => response.writeHead(found ? 200 : 404).end(JSON.stringify(found)));
  }
  if (request.url!.startsWith('/assistant/consent/')) {
    const [id, refuse] = request.url!.split('/').at(-1)!.split('?');
    return void access
      .allow(request, response, id!, 'tenant.user', refuse === 'reports' ? ['books.reports'] : ['books.reports', 'books.bank'], async () => {
        if (refuse === 'fail') throw new Error('not recorded');
        return refuse !== 'refuse';
      })
      .then((redirect) => response.writeHead(redirect ? 303 : redirect === false ? 409 : 404, redirect ? { location: redirect } : {}).end())
      .catch((error: Error) => void response.writeHead(500).end(error.message));
  }
  void access.handle(request, response);
});
let base = '';
before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => void server.close());

function browser() {
  const cookies = new Map<string, string>();
  return async (path: string, method = 'GET') => {
    const url = new URL(path, issuer);
    const response = await fetch(base + url.pathname + url.search, {
      method,
      redirect: 'manual',
      headers: { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, ...value] = cookie.split(';')[0]!.split('=');
      cookies.set(name!, value.join('='));
    }
    return response;
  };
}

const post = (path: string, form: Record<string, string>) =>
  fetch(base + path, { method: 'POST', body: new URLSearchParams(form) });

const absolute = (path: string, form: Record<string, string>) =>
  new Promise<number>((done, fail) => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };
    send(base, { method: 'POST', path: `${issuer}${path}`, headers }, (response) => done(response.resume().statusCode!))
      .on('error', fail)
      .end(String(new URLSearchParams(form)));
  });

function ask(client: string, redirect: string, extra: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, state: 's1', scope: 'books.reports offline_access', code_challenge: challenge, code_challenge_method: 'S256', ...extra });
  return { verifier, path: `/oauth/authorize?${query}` };
}

async function code(client: string, redirect: string, extra: Record<string, string> = {}) {
  const visit = browser();
  const { verifier, path } = ask(client, redirect, extra);
  const consent = (await visit(path)).headers.get('location')!;
  assert.match(consent, /^\/assistant\/consent\//);
  const resume = (await visit(consent, 'POST')).headers.get('location')!;
  const back = new URL((await visit(resume)).headers.get('location')!);
  assert.equal(back.searchParams.get('iss'), issuer);
  assert.equal(back.searchParams.get('state'), 's1');
  return { visit, form: { grant_type: 'authorization_code', client_id: client, redirect_uri: redirect, code: back.searchParams.get('code')!, code_verifier: verifier } };
}

test('the metadata names our own endpoints, S256 and no secret', async () => {
  const metadata = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
  assert.equal(metadata.issuer, issuer);
  assert.equal(metadata.authorization_endpoint, `${issuer}/oauth/authorize`);
  assert.equal(metadata.token_endpoint, `${issuer}/oauth/token`);
  assert.equal(metadata.revocation_endpoint, `${issuer}/oauth/revoke`);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(metadata.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(metadata.client_id_metadata_document_supported, true);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.equal(metadata.registration_endpoint, undefined);
  assert.equal(metadata.pushed_authorization_request_endpoint, undefined);
  assert.equal(metadata.dpop_signing_alg_values_supported, undefined);
  assert.equal(metadata.jwks_uri, `${issuer}/oauth/jwks`);
  assert.deepEqual(metadata.scopes_supported, ['offline_access']);
  const { keys } = (await (await fetch(`${base}/oauth/jwks`)).json()) as { keys: Record<string, string>[] };
  assert.deepEqual(keys.map((key) => [key.kty, Object.keys(key).filter((part) => ['d', 'p', 'q'].includes(part))]), [['RSA', []]]);
  assert.deepEqual(access.resourceMetadata.authorization_servers, [issuer]);
});

test('a web assistant gets tokens, refreshes them, and a reused one ends the connection', async (t) => {
  t.after(() => void (disabled = false));
  const { form } = await code(web, 'https://assistant.example/callback', { resource });
  const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
  assert.equal(issued.token_type, 'Bearer');
  assert.equal(issued.expires_in, 900 as unknown);
  const { connection, ...holder } = (await access.holder(issued.access_token!))!;
  assert.deepEqual(holder, { account: 'tenant.user', client: web, scopes: ['books.reports'] });
  assert.match(connection, /^[0-9a-f]{64}$/);
  const everything = JSON.stringify([...rows]);
  for (const secret of [form.code, issued.access_token!, issued.refresh_token!]) assert.ok(!everything.includes(secret));

  disabled = true;
  assert.equal(await access.holder(issued.access_token!), undefined);
  disabled = false;

  const refresh = { grant_type: 'refresh_token', client_id: web, refresh_token: issued.refresh_token! };
  const second = (await (await post('/oauth/token', refresh)).json()) as Record<string, string>;
  assert.notEqual(second.refresh_token, issued.refresh_token);
  assert.equal((await access.holder(second.access_token!))!.connection, connection);
  ended.length = 0;
  const again = await post('/oauth/token', refresh);
  assert.equal(((await again.json()) as { error: string }).error, 'invalid_grant');
  assert.equal(await access.holder(second.access_token!), undefined);
  assert.deepEqual(heard(), ['reused']);
});

test('what was left unticked is refused, not asked for again', async () => {
  for (const scope of ['books.reports books.bank offline_access', 'books.reports books.bank']) {
    const visit = browser();
    const { verifier, path } = ask(web, 'https://assistant.example/callback', { scope });
    const consent = (await visit(path)).headers.get('location')!;
    const resume = (await visit(`${consent}?reports`, 'POST')).headers.get('location')!;
    const back = new URL((await visit(resume)).headers.get('location')!, issuer);
    assert.equal(back.host, 'assistant.example');
    const form = { grant_type: 'authorization_code', client_id: web, redirect_uri: 'https://assistant.example/callback', code: back.searchParams.get('code')!, code_verifier: verifier };
    const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
    assert.deepEqual((await access.holder(issued.access_token!))?.scopes, ['books.reports'], `${scope} ${JSON.stringify(issued)}`);
  }
});

test('an identity asked for is left out, and no identity token is issued', async () => {
  const visit = browser();
  const { verifier, path } = ask(web, 'https://assistant.example/callback', { scope: 'openid books.reports books.bank offline_access' });
  const consent = (await visit(path)).headers.get('location')!;
  const resume = (await visit(consent, 'POST')).headers.get('location')!;
  const back = new URL((await visit(resume)).headers.get('location')!, issuer);
  assert.equal(back.host, 'assistant.example');
  const form = { grant_type: 'authorization_code', client_id: web, redirect_uri: 'https://assistant.example/callback', code: back.searchParams.get('code')!, code_verifier: verifier };
  const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
  assert.equal(issued.id_token, undefined);
  assert.equal(issued.scope, 'books.reports books.bank');
});

test('a local program may use any port, gets the one resource unasked, and can revoke', async () => {
  const connections = new Set<string>();
  for (const redirect of ['http://localhost:49152/callback', 'http://127.0.0.1:50000/callback']) {
    const { form } = await code(local, redirect);
    const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
    connections.add((await access.holder(issued.access_token!))!.connection);
    ended.length = 0;
    assert.equal((await post('/oauth/revoke', { client_id: local, token: issued.refresh_token! })).status, 200);
    assert.equal(await access.holder(issued.access_token!), undefined);
    assert.deepEqual(heard(), ['revoked']);
  }
  assert.equal(connections.size, 2);
});

test('a code works once, and only with its verifier', async () => {
  const first = await code(web, 'https://assistant.example/callback');
  ended.length = 0;
  assert.equal((await post('/oauth/token', { ...first.form, code_verifier: 'x'.repeat(43) })).status, 400);
  assert.deepEqual(heard(), []);
  const second = await code(web, 'https://assistant.example/callback');
  const issued = (await (await post('/oauth/token', second.form)).json()) as Record<string, string>;
  ended.length = 0;
  assert.equal((await post('/oauth/token', second.form)).status, 400);
  assert.deepEqual(heard(), ['reused']);
  assert.equal(await access.holder(issued.access_token!), undefined);
  const third = await code(web, 'https://assistant.example/callback');
  await post('/oauth/token', third.form);
  ended.length = 0;
  assert.equal(await absolute('/oauth/token', third.form), 400);
  assert.deepEqual(heard(), ['reused']);
});

test('a code and a refresh token belong to one client and redirect', async () => {
  const refused = async (form: Record<string, string>) => ((await (await post('/oauth/token', form)).json()) as { error: string }).error;
  const first = await code(web, 'https://assistant.example/callback');
  assert.equal(await refused({ ...first.form, client_id: local }), 'invalid_grant');
  const second = await code(web, 'https://assistant.example/callback');
  assert.equal(await refused({ ...second.form, redirect_uri: 'http://localhost/callback' }), 'invalid_grant');
  const third = await code(web, 'https://assistant.example/callback');
  const issued = (await (await post('/oauth/token', third.form)).json()) as Record<string, string>;
  assert.equal(await refused({ grant_type: 'refresh_token', client_id: local, refresh_token: issued.refresh_token! }), 'invalid_grant');
});

test('a user switched off before allowing gets no code', async (t) => {
  t.after(() => void (disabled = false));
  const visit = browser();
  const consent = (await visit(ask(web, 'https://assistant.example/callback').path)).headers.get('location')!;
  const resume = (await visit(consent, 'POST')).headers.get('location')!;
  disabled = true;
  failures.length = 0;
  const back = new URL((await visit(resume)).headers.get('location')!);
  assert.deepEqual([back.searchParams.get('error'), back.searchParams.get('code'), failures], ['access_denied', null, []]);
});

test('what is asked is told only to the browser that asked, by its own id', async () => {
  const visit = browser();
  const { path } = ask(web, 'https://assistant.example/callback', { scope: 'books.reports offline_access unknown' });
  const consent = (await visit(path)).headers.get('location')!;
  assert.deepEqual(await (await visit(consent)).json(), {
    client: web,
    name: 'An assistant',
    redirectHost: 'assistant.example',
    local: false,
    scopes: ['books.reports'],
  });
  assert.equal((await visit('/assistant/consent/other')).status, 404);
  assert.equal((await visit('/assistant/consent/other', 'POST')).status, 404);
  assert.equal((await browser()(consent)).status, 404);
  assert.equal((await browser()(consent, 'POST')).status, 404);
});

test('an allow that is not admitted leaves no grant and the request still open', async () => {
  const visit = browser();
  const consent = (await visit(ask(web, 'https://assistant.example/callback').path)).headers.get('location')!;
  const held = rows.size;
  ended.length = 0;
  assert.equal((await visit(`${consent}?refuse`, 'POST')).status, 409);
  assert.equal(rows.size, held);
  assert.equal((await visit(`${consent}?fail`, 'POST')).status, 500);
  assert.equal(rows.size, held);
  assert.deepEqual(heard(), [undefined]);
  assert.equal((await visit(consent)).status, 200);
});

test('a cancelled request goes back without a code', async () => {
  const visit = browser();
  const consent = (await visit(ask(web, 'https://assistant.example/callback').path)).headers.get('location')!;
  const { redirectHost } = (await (await visit(consent)).json()) as { redirectHost: string };
  assert.equal(redirectHost, 'assistant.example');
  const resume = (await (await visit(consent, 'PUT')).json()) as string;
  const back = new URL((await visit(resume)).headers.get('location')!);
  assert.deepEqual([back.searchParams.get('error'), back.searchParams.get('code'), back.searchParams.get('state')], ['access_denied', null, 's1']);
});

test('an environment proxy stops the start', (t) => {
  const before = process.env.NODE_USE_ENV_PROXY;
  t.after(() => void (before === undefined ? delete process.env.NODE_USE_ENV_PROXY : (process.env.NODE_USE_ENV_PROXY = before)));
  process.env.NODE_USE_ENV_PROXY = '1';
  assert.throws(() => assistantAccess({ issuer, resourcePath: '/api/mcp', consentPath: '/c', scopes: [], clientHosts: [], store, active: async () => true }), /environment proxy/);
});

test('consent is asked again for the same browser and assistant', async () => {
  const { visit } = await code(web, 'https://assistant.example/callback');
  const next = await visit(ask(web, 'https://assistant.example/callback').path);
  assert.match(next.headers.get('location')!, /^\/assistant\/consent\//);
});

test('a wrong client or redirect stays on our page', async () => {
  for (const [client, redirect] of [
    ['https://other.example/client.json', 'https://other.example/callback'],
    [web, 'https://assistant.example/elsewhere'],
    [local, 'http://localhost:1/other'],
    [signing, 'https://assistant.example/callback'],
    ...lookalikes,
  ] as const) {
    const refused = await browser()(ask(client, redirect).path);
    assert.deepEqual([refused.status, refused.headers.get('location')], [400, null], client + redirect);
  }
  assert.ok(!fetched.some((url) => url.startsWith('https://other.example')));
});

test('no challenge, a plain one and another resource are refused', async () => {
  const cases: [string, Record<string, string>, string[]][] = [
    ['invalid_request', {}, ['code_challenge', 'code_challenge_method']],
    ['invalid_request', { code_challenge_method: 'plain' }, []],
    ['invalid_target', { resource: 'https://else.example/api' }, []],
  ];
  for (const [error, extra, without] of cases) {
    const url = new URL(ask(web, 'https://assistant.example/callback', extra).path, issuer);
    for (const name of without) url.searchParams.delete(name);
    const answer = await browser()(url.pathname + url.search);
    assert.equal(new URL(answer.headers.get('location')!).searchParams.get('error'), error);
  }
});

test('a refresh token lasts 30 days unused and its connection 90 days', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const connect = async () => {
    const { form } = await code(web, 'https://assistant.example/callback');
    return ((await (await post('/oauth/token', form)).json()) as { refresh_token: string }).refresh_token;
  };
  const refresh = async (days: number, token: string) => {
    t.mock.timers.tick(days * 24 * 60 * 60 * 1000);
    const answer = await post('/oauth/token', { grant_type: 'refresh_token', client_id: web, refresh_token: token });
    return (await answer.json()) as { refresh_token?: string; error?: string };
  };
  assert.equal((await refresh(31, await connect())).error, 'invalid_grant');
  let token = await connect();
  for (let month = 0; month < 3; month += 1) token = (await refresh(29, token)).refresh_token!;
  assert.ok(token);
  assert.equal((await refresh(4, token)).error, 'invalid_grant');
});

test('a disabled user gets no new tokens', async (t) => {
  t.after(() => void (disabled = false));
  const { form } = await code(web, 'https://assistant.example/callback');
  const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
  disabled = true;
  const refused = await post('/oauth/token', { grant_type: 'refresh_token', client_id: web, refresh_token: issued.refresh_token! });
  disabled = false;
  assert.equal(((await refused.json()) as { error: string }).error, 'invalid_grant');
});

test('a refresh that another request overtook ends the connection', async (t) => {
  t.after(() => void (overtaken = false));
  const { form } = await code(web, 'https://assistant.example/callback');
  const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
  overtaken = true;
  ended.length = 0;
  const lost = await post('/oauth/token', { grant_type: 'refresh_token', client_id: web, refresh_token: issued.refresh_token! });
  overtaken = false;
  assert.equal(((await lost.json()) as { error: string }).error, 'invalid_grant');
  assert.equal(await access.holder(issued.access_token!), undefined);
  assert.deepEqual(heard(), ['reused']);
});

test('one client cannot revoke the tokens of another', async () => {
  const { form } = await code(web, 'https://assistant.example/callback');
  const issued = (await (await post('/oauth/token', form)).json()) as Record<string, string>;
  const refused = await post('/oauth/revoke', { client_id: local, token: issued.refresh_token! });
  assert.equal(refused.status, 200);
  assert.ok(await access.holder(issued.access_token!));
});

test('a failing store is told to the host', async (t) => {
  t.after(() => void (broken = false));
  broken = true;
  failures.length = 0;
  const answer = await post('/oauth/token', { grant_type: 'refresh_token', client_id: web, refresh_token: 'x'.repeat(43) });
  assert.equal(answer.status, 500);
  assert.deepEqual(failures, ['TypeError']);
});
