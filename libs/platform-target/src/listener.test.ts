import { connect as tcpConnect } from 'node:net';
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { connect as http2Connect } from 'node:http2';
import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import { test } from 'node:test';
import * as grpc from '@grpc/grpc-js';
import { channelCredentials, strictOptions } from '../../platform/src/index.ts';
import { certificate, type Identity } from '../../platform/src/test-certificates.ts';
import { checkOwnCertificate } from './certificates.ts';
import { parseKeySet, type KeySource } from './key-set.ts';
import { CallError, sizeOptions, startListener, type ListenerOptions } from './listener.ts';
import type { Handler } from './method-table.ts';
import { claims, METHOD, NOW_SECONDS, testKey } from './test-tokens.ts';

const serverCa = certificate('server authority', 'ml-dsa-87');
const callerCa = certificate('caller authority', 'ml-dsa-87');
const classicalCa = certificate('classical authority', 'ec');
const otherCa = certificate('other authority', 'ml-dsa-87');
const server = certificate('server', 'ml-dsa-87', serverCa, false, ['server']);
const caller = certificate('caller', 'ml-dsa-87', callerCa, false, ['client']);
const key = testKey();
const held = { keys: parseKeySet(JSON.stringify({ keys: [key.jwk] })), fetchStartedAt: 0 };
const source = (set: typeof held | undefined): KeySource => ({ held: () => set, refetch: async () => {} });

const serialize = (value: object) => Buffer.from(JSON.stringify(value));
const deserialize = (bytes: Buffer) => JSON.parse(bytes.toString());
const definition = {
  Method: {
    path: METHOD,
    requestStream: false,
    responseStream: false,
    requestSerialize: serialize,
    requestDeserialize: deserialize,
    responseSerialize: serialize,
    responseDeserialize: deserialize,
  },
};
const Client = grpc.makeGenericClientConstructor(definition, 'Service');

const handler: Handler = async (request, { tenant }, permit) => {
  if (request.account) permit({ account: request.account });
  if (request.fail === 'known') throw new CallError(grpc.status.NOT_FOUND, 'no such thing');
  if (request.fail === 'named') {
    throw new CallError(grpc.status.FAILED_PRECONDITION, 'not now', { 'magntre-refusal': 'NOT_NOW' });
  }
  if (request.fail === 'unsendable') {
    throw new CallError(grpc.status.NOT_FOUND, 'a detail', { 'magntre-refusal': 'two\nlines' });
  }
  if (request.fail === 'locked') throw Object.assign(new Error('a detail'), { code: '55P03' });
  if (request.fail === 'statement') throw Object.assign(new Error('a detail'), { code: '57014' });
  if (request.fail) throw new Error('a detail');
  return { tenant };
};

async function listener(more: Partial<ListenerOptions> = {}, handle: Handler = handler) {
  const lines: [string, Record<string, unknown>][] = [];
  const started = await startListener({
    port: 0,
    host: '127.0.0.1',
    identity: server,
    callerCa: Buffer.concat([callerCa.cert, classicalCa.cert]),
    tokens: {
      issuer: 'core',
      audience: 'target',
      keys: source(held),
      wallClock: () => NOW_SECONDS * 1000,
      monotonicClock: () => 0,
    },
    table: { [METHOD]: { scopes: ['use'], dimensions: ['account'] } },
    services: [{ definition, handlers: { Method: handle } }],
    log: (event, fields) => lines.push([event, fields]),
    ...more,
  });
  return { ...started, lines };
}

type Outcome = { tenant?: string; code?: grpc.status; reason?: string; details?: string; refusal?: string };

async function call(
  port: number,
  authorization: string[],
  { request = {}, identity }: { request?: object; identity?: Identity } = {},
): Promise<Outcome> {
  const credentials = channelCredentials(serverCa.cert, identity && { cert: identity.cert, key: identity.key });
  const client = new Client(`localhost:${port}`, credentials) as any;
  const metadata = new grpc.Metadata();
  for (const value of authorization) metadata.add('authorization', value);
  try {
    return await new Promise((resolve) => {
      client.Method(request, metadata, { deadline: Date.now() + 5000 }, (error: grpc.ServiceError, response: Outcome) =>
        resolve(error ? refusalOf(error) : response),
      );
    });
  } finally {
    client.close();
  }
}

function refusalOf({ code, details, metadata }: grpc.ServiceError): Outcome {
  const [refusal] = metadata.get('magntre-refusal') as string[];
  const reason = metadata.get('magntre-token-reason')[0] as string;
  return { code, reason, details, ...(refusal && { refusal }) };
}

async function overHttp2(port: number, authorization: string[]) {
  const options = { ...strictOptions, ca: serverCa.cert, strictSingleValueFields: false };
  const session = http2Connect(`https://localhost:${port}`, options);
  const headers = [':method', 'POST', ':path', METHOD, ':scheme', 'https', ':authority', 'localhost'];
  headers.push('content-type', 'application/grpc', 'te', 'trailers');
  for (const value of authorization) headers.push('authorization', value);
  try {
    const stream = session.request(headers as never);
    stream.end(Buffer.from([0, 0, 0, 0, 2, 0x7b, 0x7d]));
    const [response] = await once(stream, 'response', { signal: AbortSignal.timeout(5000) });
    return [response['grpc-status'], response['magntre-token-reason']];
  } finally {
    session.close();
  }
}

const token = (more: object = {}) => key.token(claims(more));
const thumbprint = ({ cert }: Identity) =>
  createHash('sha384').update(new X509Certificate(cert).raw).digest('base64url');
const bound = token({ cnf: { 'x5t#S384': thumbprint(caller) } });
const restricted = key.token(
  claims({ only: [{ account: { equals: ['allowed'] } }] }),
  JSON.stringify({ alg: 'ML-DSA-87', kid: key.kid, typ: 'magntre-restricted+jwt' }),
);
const refused = (code: grpc.status, reason: string) => ({ code, reason, details: 'the token is refused' });

test('calls are accepted or refused over the wire', async (t) => {
  let reached = 0;
  const running = await listener({}, async (...args) => {
    reached += 1;
    return handler(...args);
  });
  const ask = (authorization: string[], more?: Parameters<typeof call>[2]) => call(running.port, authorization, more);
  t.after(running.stop);

  await t.test('a token reaches the handler with its tenant', async () => {
    assert.deepEqual(await ask([token()]), { tenant: 'tenant' });
  });
  await t.test('a bound token passes on the connection of its certificate', async () => {
    assert.deepEqual(await ask([bound], { identity: caller }), { tenant: 'tenant' });
  });
  await t.test('a restricted token passes the objects its rules allow', async () => {
    assert.deepEqual(await ask([restricted], { request: { account: 'allowed' } }), { tenant: 'tenant' });
  });
  await t.test('two authorization headers are both seen and refused', async () => {
    reached = 0;
    const malformed = [String(grpc.status.UNAUTHENTICATED), 'MALFORMED'];
    assert.deepEqual(await overHttp2(running.port, [token(), token()]), malformed);
    assert.deepEqual(await overHttp2(running.port, [token(), 'Bearer other']), malformed);
    assert.equal(reached, 0);
  });
  await t.test('each refusal has its status and reason, and counts', async () => {
    reached = 0;
    const unauthenticated = grpc.status.UNAUTHENTICATED;
    assert.deepEqual(await ask([]), refused(unauthenticated, 'MISSING_TOKEN'));
    assert.deepEqual(await ask([bound]), refused(unauthenticated, 'BINDING_MISMATCH'));
    assert.deepEqual(
      await ask([token({ methods: ['/example.v1.Service/Other'] })]),
      refused(grpc.status.PERMISSION_DENIED, 'METHOD_NOT_LISTED'),
    );
    const past = { iat: NOW_SECONDS - 200, exp: NOW_SECONDS - 140 };
    assert.deepEqual(await ask([token(past)]), refused(unauthenticated, 'EXPIRED'));
    const unenforced = key.token(
      claims({ only: [{ region: { equals: ['north'] } }] }),
      JSON.stringify({ alg: 'ML-DSA-87', kid: key.kid, typ: 'magntre-restricted+jwt' }),
    );
    assert.deepEqual(await ask([unenforced]), refused(grpc.status.PERMISSION_DENIED, 'RESTRICTION_NOT_ENFORCED'));
    assert.equal(reached, 0);
    assert.deepEqual(
      await ask([restricted], { request: { account: 'another' } }),
      refused(grpc.status.PERMISSION_DENIED, 'RESTRICTED'),
    );
    assert.equal(running.refused().MALFORMED, 2);
    assert.equal(running.refused().RESTRICTED, 1);
  });
  await t.test('a handler error says no more than the handler chose to', async () => {
    assert.deepEqual(await ask([token()], { request: { fail: 'known' } }), {
      code: grpc.status.NOT_FOUND,
      reason: undefined,
      details: 'no such thing',
    });
    assert.deepEqual(await ask([token()], { request: { fail: 'named' } }), {
      code: grpc.status.FAILED_PRECONDITION,
      reason: undefined,
      details: 'not now',
      refusal: 'NOT_NOW',
    });
    assert.equal((await ask([token()], { request: { fail: 'unsendable' } })).code, grpc.status.INTERNAL);
    assert.deepEqual(await ask([token()], { request: { fail: 'locked' } }), {
      code: grpc.status.UNAVAILABLE,
      reason: undefined,
      details: 'try again in a moment',
    });
    assert.equal(running.lines.findLast(([event]) => event === 'call failed')![1].reason, 'lock');
    for (const fail of ['unknown', 'statement']) {
      assert.deepEqual(await ask([token()], { request: { fail } }), {
        code: grpc.status.INTERNAL,
        reason: undefined,
        details: 'the call failed',
      });
    }
  });
  await t.test('a request above 16 KiB is refused', async () => {
    const outcome = await ask([token()], { request: { filler: 'x'.repeat(17_000) } });
    assert.equal(outcome.code, grpc.status.RESOURCE_EXHAUSTED);
  });
  await t.test('no line holds a token or an error message', () => {
    const logged = JSON.stringify(running.lines);
    assert.ok(!logged.includes(token().slice(7, 40)));
    assert.ok(!logged.includes('a detail'));
  });
});

test('a listener may take larger requests', async (t) => {
  const running = await listener({ requestBytes: 32 * 1024 });
  t.after(running.stop);
  const sized = (length: number) => call(running.port, [token()], { identity: caller, request: { filler: 'x'.repeat(length) } });
  assert.equal((await sized(17_000)).code, undefined);
  assert.equal((await sized(33_000)).code, grpc.status.RESOURCE_EXHAUSTED);
  for (const requestBytes of [0, -1, 1.5, 4 * 1024 * 1024 + 1]) {
    await assert.rejects(listener({ requestBytes }), /requestBytes/);
  }
});

test('a connection carries fewer calls at once as they grow', () => {
  const streams = [16 * 1024, 64 * 1024, 4 * 1024 * 1024].map(
    (bytes) => sizeOptions(bytes)['grpc.max_concurrent_streams'],
  );
  assert.deepEqual(streams, [100, 25, 4]);
});

test('without a usable key set a call is unavailable', async (t) => {
  const running = await listener({
    tokens: {
      issuer: 'core',
      audience: 'target',
      keys: source(undefined),
      wallClock: () => NOW_SECONDS * 1000,
      monotonicClock: () => 0,
    },
  });
  t.after(running.stop);
  assert.equal(running.ready(), false);
  assert.deepEqual(await call(running.port, [token()]), refused(grpc.status.UNAVAILABLE, 'KEY_SET_UNAVAILABLE'));
});

const mixedCaller = certificate('mixed chain', 'ml-dsa-87', classicalCa, false, ['client']);
const bad: [string, Identity][] = [
  ['of another authority', certificate('stranger', 'ml-dsa-87', otherCa, false, ['client'])],
  ['under a classical authority', mixedCaller],
  ['that is an authority', certificate('second authority', 'ml-dsa-87', callerCa, true, ['client'])],
  ['that is an authority which only signs', certificate('third authority', 'ml-dsa-87', callerCa, true, ['client'], { signsOnly: true })],
  ['with no extended key usage', certificate('unmarked', 'ml-dsa-87', callerCa)],
  ['for servers', certificate('a server', 'ml-dsa-87', callerCa, false, ['server'])],
  ['for both sides', certificate('both', 'ml-dsa-87', callerCa, false, ['client', 'server'])],
];

const total = (counts: Partial<Record<string, number>>) => Object.values(counts).reduce<number>((sum, n) => sum + n!, 0);

async function sentAtOnce(port: number, identity: Identity) {
  const options = { ...strictOptions, ca: serverCa.cert, cert: identity.cert, key: identity.key };
  const session = http2Connect(`https://localhost:${port}`, options);
  let answered = false;
  session.on('error', () => {});
  const headers = { ':method': 'POST', ':path': METHOD, 'content-type': 'application/grpc', te: 'trailers' };
  const stream = session.request({ ...headers, authorization: token() });
  stream.on('error', () => {});
  stream.on('response', () => {
    answered = true;
    session.destroy();
  });
  stream.end(Buffer.from([0, 0, 0, 0, 2, 0x7b, 0x7d]));
  await once(session, 'close', { signal: AbortSignal.timeout(5000) }).catch(() => session.destroy());
  return answered;
}

async function refusedTicket(port: number, identity: Identity) {
  const credentials = { cert: identity.cert, key: identity.key };
  const socket = connect({ port, host: '127.0.0.1', servername: 'localhost', ca: serverCa.cert, ...strictOptions, ...credentials });
  let ticket: Buffer | undefined;
  socket.on('session', (sent) => (ticket = sent));
  socket.on('error', () => {});
  socket.resume();
  await once(socket, 'close', { signal: AbortSignal.timeout(5000) });
  return ticket;
}

test('a connection with a bad caller certificate is closed before any call', async (t) => {
  let reached = 0;
  const running = await listener({}, async (...args) => {
    reached += 1;
    return handler(...args);
  });
  t.after(running.stop);
  assert.deepEqual(await call(running.port, [token()], { identity: caller }), { tenant: 'tenant' });
  for (const [name, identity] of bad) {
    await t.test(`a certificate ${name}`, async () => {
      reached = 0;
      const before = total(running.refusedConnections());
      assert.equal(await sentAtOnce(running.port, identity), false);
      assert.equal((await call(running.port, [token()], { identity })).code, grpc.status.UNAVAILABLE);
      assert.equal(reached, 0);
      assert.ok(total(running.refusedConnections()) >= before + 2);
    });
  }
  await t.test('each cause is logged', () => {
    const logged = running.lines.filter(([event]) => event === 'connection refused').map(([, { why }]) => why);
    assert.deepEqual([...new Set(logged)].sort(), Object.keys(running.refusedConnections()).sort());
    assert.ok(logged.length > 1);
  });
  await t.test('a refused connection gets no ticket to resume it with', async () => {
    for (const [, identity] of bad) assert.equal(await refusedTicket(running.port, identity), undefined);
  });
});

async function handshake(port: number, options: ConnectionOptions = {}): Promise<string> {
  const socket = connect({ port, host: '127.0.0.1', servername: 'localhost', ca: serverCa.cert, ...options });
  try {
    await once(socket, 'secureConnect', { signal: AbortSignal.timeout(5000) });
    return 'accepted';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? (error as Error).message;
  } finally {
    socket.destroy();
  }
}

test('the handshake keeps to the TLS rules and resumes no session', async (t) => {
  const running = await listener();
  t.after(running.stop);
  const strict = { ...strictOptions, ALPNProtocols: ['h2'] };
  assert.equal(await handshake(running.port, strict), 'accepted');
  for (const other of [
    { ecdhCurve: 'MLKEM768' },
    { ecdhCurve: 'X25519MLKEM768' },
    { ciphers: 'TLS_CHACHA20_POLY1305_SHA256' },
    { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' },
    { ALPNProtocols: ['http/1.1'] },
  ] as ConnectionOptions[]) {
    assert.notEqual(await handshake(running.port, { ...strict, ...other }), 'accepted', JSON.stringify(other));
  }

  const first = await reconnect(running.port);
  assert.equal(first.settings.maxConcurrentStreams, 100);
  assert.equal((await reconnect(running.port, first.ticket)).reused, false);
});

async function reconnect(port: number, ticket?: Buffer) {
  let received = ticket;
  const session = http2Connect(`https://localhost:${port}`, { ...strictOptions, ca: serverCa.cert, session: ticket });
  session.socket.on('session', (sent: Buffer) => (received = sent));
  const [settings] = await once(session, 'remoteSettings', { signal: AbortSignal.timeout(5000) });
  await new Promise((resolve) => session.ping(resolve));
  const reused = (session.socket as TLSSocket).isSessionReused();
  session.close();
  return { settings, ticket: received, reused };
}

test('a stop closes open connections and takes no more', async () => {
  const running = await listener();
  const session = http2Connect(`https://localhost:${running.port}`, { ...strictOptions, ca: serverCa.cert });
  await once(session, 'remoteSettings', { signal: AbortSignal.timeout(5000) });
  const closed = once(session, 'close');
  await running.stop();
  await closed;
  assert.notEqual(await handshake(running.port, strictOptions), 'accepted');
});

test('a connection over the limit is closed and counted', async (t) => {
  for (const [options, limit] of [[{}, 256], [{ connections: 2 }, 2]] as const) {
    const running = await listener(options);
    const sockets = Array.from({ length: limit + 1 }, () => tcpConnect(running.port, '127.0.0.1').on('error', () => {}));
    t.after(async () => {
      sockets.forEach((socket) => socket.destroy());
      await running.stop();
    });
    await Promise.race(sockets.map((socket) => once(socket, 'close', { signal: AbortSignal.timeout(5000) })));
    assert.equal(running.refusedConnections().TOO_MANY_CONNECTIONS, 1);
  }
});

const leafWith = (constraints: Buffer) => certificate('s', 'ml-dsa-87', serverCa, false, ['server'], { constraints });

test('a leaf that its basic constraints mark as no authority is accepted', () => {
  for (const constraints of [[0x30, 0], [0x30, 3, 1, 1, 0]]) checkOwnCertificate(leafWith(Buffer.from(constraints)).cert);
});

const unfit: [string, RegExp, Identity][] = [
  ['a classical authority', /signed with ecdsa/, certificate('s', 'ml-dsa-87', classicalCa, false, ['server'])],
  ['an ML-DSA-65 key', /ml-dsa-65 key/, certificate('s', 'ml-dsa-65', serverCa, false, ['server'])],
  ['no extended key usage', /extended key usage/, certificate('s', 'ml-dsa-87', serverCa)],
  ['client authentication', /extended key usage/, caller],
  ['an authority as the leaf', /certificate authority/, certificate('s', 'ml-dsa-87', serverCa, true, ['server'])],
  ['an authority which only signs as the leaf', /certificate authority/, certificate('s', 'ml-dsa-87', serverCa, true, ['server'], { signsOnly: true })],
  ['a leaf with unreadable basic constraints', /cannot be read/, leafWith(Buffer.from([0x30, 0x80]))],
  ['no certificate', /holds no certificate/, { cert: Buffer.from(''), key: server.key }],
];

for (const [name, expected, identity] of unfit) {
  test(`the start fails on a server certificate with ${name}`, async () => {
    await assert.rejects(listener({ identity }), expected);
  });
}
