import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { connect, listen, type Library } from './assistant.ts';
import { app, person } from './person.ts';

const trace: string[] = [];
const say = (line: string) => void trace.push(line);
const step = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
  trace.push(`## ${what}`);
  console.log(`rehearsal: ${what}`);
  return work();
};

const entry = (value: unknown, code: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  if ((value as { code?: unknown }).code === code) return value;
  return Object.values(value).map((child) => entry(child, code)).find(Boolean);
};

const bank = 'Bank lines and the text on invoices and bills';
const prepare = 'Prepare bookings for you to confirm';

const stop = listen(say);
const robin = await person();

const post = async (path: string, body: string | object, headers: Record<string, string> = {}) => {
  const form = typeof body === 'string';
  const response = await fetch(`${app}${path}`, {
    method: 'POST',
    headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
    body: form ? body : JSON.stringify(body),
  });
  const text = await response.text();
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, type, headers: response.headers, body: type.includes('json') ? JSON.parse(text) : text };
};

const rpc = (token: string, method: string, params: object = {}) => post(
  '/api/mcp',
  { jsonrpc: '2.0', id: 1, method, params },
  { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
);

const exchange = (form: Record<string, string>) => post('/oauth/token', new URLSearchParams(form).toString());
const refresh = (client: string, token: string) => exchange({ grant_type: 'refresh_token', refresh_token: token, client_id: client });

const looked = async (path: string) => {
  const response = await fetch(`${app}${path}`);
  const text = await response.text();
  say(`look: GET ${path} -> ${response.status} ${response.headers.get('content-type')} ${text.startsWith('<') ? 'a web page' : text}`);
  return { status: response.status, type: response.headers.get('content-type') ?? '', text };
};

let signedIn = false;
const approve = (labels: string[]) => async (address: URL, back: string) => {
  if (!signedIn) {
    await robin.page.goto(address.href);
    await robin.signIn(process.env.SIGNIN_CODE!);
    await robin.page.getByRole('heading', { name: 'Allow an assistant?' }).waitFor();
    await robin.enrol();
    signedIn = true;
  }
  return robin.allow(address, back, labels);
};

const assistant = (library: Library, who: string, redirect: string, labels: string[]) =>
  connect(library, who, redirect, approve(labels), say);

const refusedEverywhere = async (token: string, names: string[]) => {
  const requests = [
    rpc(token, 'initialize'),
    rpc(token, 'tools/list'),
    rpc(token, 'ping'),
    ...names.map((name) => rpc(token, 'tools/call', { name, arguments: {} })),
  ];
  for (const answer of await Promise.all(requests)) assert.equal(answer.status, 401);
};

try {
  await step('what a stranger is told', async () => {
    const stranger = await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(stranger.status, 401);
    assert.match(stranger.type, /^application\/json/);
    const challenge = stranger.headers.get('www-authenticate')!;
    say(`look: challenge ${challenge} body ${JSON.stringify(stranger.body)}`);
    const metadata = new URL(/resource_metadata="([^"]+)"/.exec(challenge)![1]!);
    const resource = JSON.parse((await looked(metadata.pathname)).text);
    assert.equal(resource.resource, `${app}/api/mcp`);
    assert.deepEqual(resource.authorization_servers, [app]);
    assert.equal(JSON.parse((await looked('/.well-known/oauth-protected-resource')).text).resource, resource.resource);
    const server = await looked('/.well-known/oauth-authorization-server');
    assert.match(server.type, /^application\/json/);
    const described = JSON.parse(server.text);
    assert.equal(described.issuer, app);
    assert.equal(described.client_id_metadata_document_supported, true);
    assert.ok(described.code_challenge_methods_supported.includes('S256'));
    assert.ok(described.token_endpoint_auth_methods_supported.includes('none'));
    for (const path of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server/api/mcp']) {
      assert.equal((await looked(path)).status, 404, path);
    }
    assert.equal(described.pushed_authorization_request_endpoint, undefined);
    assert.equal(described.dpop_signing_alg_values_supported, undefined);
    for (const name of ['authorization_endpoint', 'token_endpoint', 'revocation_endpoint', 'jwks_uri']) {
      assert.ok(described[name].startsWith(`${app}/oauth/`), name);
    }
    const keys = await looked(new URL(described.jwks_uri).pathname);
    assert.equal(keys.status, 200);
    assert.ok(JSON.parse(keys.text).keys.length > 0);
    for (const [name, answer] of [
      ['an unknown grant', await refresh('https://assistant.test/client.json', 'made-up')],
      ['a JSON token request', await post('/oauth/token', { grant_type: 'refresh_token' })],
      ['an empty token request', await post('/oauth/token', '')],
    ] as const) {
      say(`look: ${name} -> ${answer.status} ${answer.type} ${JSON.stringify(answer.body)}`);
      assert.ok(answer.status >= 400 && answer.status < 500, name);
      assert.equal(typeof answer.body.error, 'string', name);
    }
    for (const query of ['', '?client_id=https%3A%2F%2Felsewhere.test%2Fclient.json&response_type=code']) {
      assert.equal((await looked(`/oauth/authorize${query}`)).status, 400, query);
    }
  });

  const first = await step('a connection with the prepare tick, current library', () =>
    assistant('current', 'first', 'https://assistant.test/callback', [bank, prepare]));
  const second = await step('a second connection without it, earlier library, loopback answer', () =>
    assistant('earlier', 'second', 'http://127.0.0.1:8765/callback', [bank]));

  const names = await step('the tools each is offered', async () => {
    const [one, two] = [await first.tools(), await second.tools()];
    say(`first: ${one.join(', ')}`);
    say(`second: ${two.join(', ')}`);
    assert.ok(one.includes('prepare_coding') && one.includes('coding_choices'));
    assert.ok(!two.includes('prepare_coding') && !two.includes('coding_choices'));
    const forbidden = await second.call('prepare_coding', { line: randomUUID(), parts: [] });
    say(`second calls prepare_coding: ${JSON.stringify(forbidden)}`);
    assert.equal(forbidden.isError, true);
    assert.match(forbidden.content[0].text, /"forbidden"/);
    return one;
  });

  await step('methods, versions and sessions', async () => {
    const token = first.held.saved.access_token;
    const bearer = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' };
    for (const method of ['GET', 'DELETE']) {
      const answer = await fetch(`${app}/api/mcp`, { method, headers: bearer });
      say(`look: ${method} /api/mcp -> ${answer.status} allow=${answer.headers.get('allow')}`);
      assert.equal(answer.status, 405);
    }
    const initialize = { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '1' } };
    assert.equal((await rpc(token, 'initialize', initialize)).body.result.protocolVersion, '2025-11-25');
    for (const [name, status, answer] of [
      ['initialize with an old version', 200, await rpc(token, 'initialize', initialize)],
      ['an unknown method', 200, await rpc(token, 'resources/list')],
      ['an old version header', 400, await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { ...bearer, 'mcp-protocol-version': '2025-03-26' })],
      ['a batch', 400, await post('/api/mcp', [{ jsonrpc: '2.0', id: 1, method: 'ping' }], bearer)],
    ] as const) {
      say(`look: ${name} -> ${answer.status} session=${answer.headers.get('mcp-session-id')} ${JSON.stringify(answer.body)}`);
      assert.equal(answer.status, status, name);
      assert.equal(answer.headers.get('mcp-session-id'), null);
    }
  });

  const lineOf = async (account: string, description: string) => {
    const listed = await first.call('list_bank_lines', { id: account });
    return listed.structuredContent.lines.find((line: { description: string }) => line.description === description);
  };

  const { account, line } = await step('reading a report and the bank lines', async () => {
    const accounts = await first.call('list_bank_accounts');
    const id = accounts.structuredContent.accounts[0].id as string;
    const line = await lineOf(id, 'Monthly account fee');
    say(`line: ${JSON.stringify(line)}`);
    for (const { call } of [first, second]) {
      const report = await call('profit_and_loss');
      assert.ok(!report.isError, JSON.stringify(report));
      const choices = await call('list_accounts');
      assert.ok(!choices.isError, JSON.stringify(choices));
    }
    return { account: id, line };
  });

  await step('preparing a coding and confirming it in the browser', async () => {
    const choices = await first.call('coding_choices', { line: line.id });
    assert.ok(!choices.isError, JSON.stringify(choices));
    const prepared = await first.call('prepare_coding', {
      line: line.id,
      parts: [{ account: '440', amount: '-8.50' }],
      note: 'Prepared in the rehearsal',
    });
    say(`prepared: ${JSON.stringify(prepared.structuredContent ?? prepared)}`);
    assert.ok(!prepared.isError, JSON.stringify(prepared));
    await robin.page.goto('/bank/waiting');
    await robin.page.getByRole('button', { name: 'Confirm and book' }).click();
    await robin.page.getByText('Nothing is waiting for you.').waitFor();
    let state: unknown;
    let fees = '';
    for (let tries = 0; tries < 60 && !(state === 'booked' && fees.includes('"850"')); tries += 1) {
      await pause(1000);
      state = (await lineOf(account, 'Monthly account fee')).coding?.state;
      fees = JSON.stringify(entry((await second.call('profit_and_loss')).structuredContent, '440') ?? null);
    }
    say(`line after: ${state}; bank fees in the report: ${fees}`);
    assert.equal(state, 'booked');
    assert.match(fees, /"850"/, 'the booking did not reach bank fees in the report');
  });

  await step('a refresh token used twice ends that connection only', async () => {
    const third = await assistant('current', 'third', 'https://assistant.test/callback', []);
    const { client_id: client } = third.held.information;
    const used = third.held.saved.refresh_token;
    const renewed = await refresh(client, used);
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    const again = await refresh(client, used);
    say(`look: refresh token used twice -> ${again.status} ${again.body.error}`);
    assert.equal(again.body.error, 'invalid_grant');
    await refusedEverywhere(renewed.body.access_token, names);
    assert.equal((await refresh(client, renewed.body.refresh_token)).body.error, 'invalid_grant');
    assert.equal((await rpc(first.held.saved.access_token, 'tools/list')).status, 200);
  });

  await step('a code used twice ends that connection only', async () => {
    const fourth = await assistant('earlier', 'fourth', 'https://assistant.test/callback', []);
    const again = await exchange({
      grant_type: 'authorization_code',
      code: fourth.code,
      client_id: fourth.held.information.client_id,
      redirect_uri: 'https://assistant.test/callback',
      code_verifier: fourth.held.verifier,
    });
    say(`look: code used twice -> ${again.status} ${again.body.error}`);
    assert.equal(again.body.error, 'invalid_grant');
    await refusedEverywhere(fourth.held.saved.access_token, names);
    assert.equal((await rpc(first.held.saved.access_token, 'tools/list')).status, 200);
  });

  await step('ending a connection in the browser', async () => {
    await robin.page.goto('/settings/assistants');
    const rows = robin.page.getByRole('row').filter({ hasText: 'May read' });
    await rows.first().waitFor();
    assert.equal(await rows.count(), 2);
    await rows.filter({ hasText: 'May prepare bookings' }).getByRole('button').click();
    await robin.page.waitForFunction(() => !document.body.textContent!.includes('May prepare bookings'));
    const { access_token: access, refresh_token: renewal } = first.held.saved;
    await refusedEverywhere(access, names);
    const renewed = await refresh(first.held.information.client_id, renewal);
    say(`look: refresh after ending -> ${renewed.status} ${renewed.body.error}`);
    assert.equal(renewed.body.error, 'invalid_grant');
    const failed = await first.call('list_accounts').then(() => undefined, (error: unknown) => error);
    say(`first calls after ending: ${failed}`);
    assert.match(String(failed), /grant request is invalid|Unauthorized/);
    assert.ok(!(await second.call('list_accounts')).isError);
  });

  await step('an assistant revoking its own token', async () => {
    const { access_token: access, refresh_token: renewal } = second.held.saved;
    const form = { token: renewal, client_id: second.held.information.client_id };
    const revoked = await post('/oauth/revoke', new URLSearchParams(form).toString());
    say(`look: revoke -> ${revoked.status} ${revoked.type} ${JSON.stringify(revoked.body)}`);
    assert.equal(revoked.status, 200);
    await refusedEverywhere(access, names);
    await robin.page.goto('/settings/assistants');
    await robin.page.getByText('No assistant is connected.').waitFor();
  });
  console.log('rehearsal: everything held');
} catch (error) {
  process.exitCode = 1;
  console.log(`rehearsal: FAILED at ${robin.page.url()}`);
  console.log(await robin.page.locator('body').innerText().catch(() => ''));
  console.log(error);
} finally {
  console.log(trace.join('\n'));
  await robin.close();
  stop();
  process.exit();
}
