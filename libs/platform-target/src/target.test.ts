import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:tls';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import { loadService, strictOptions } from '../../platform/src/index.ts';
import { certificate } from '../../platform/src/test-certificates.ts';
import { connectTargetCore } from './core-client.ts';
import { startTarget } from './target.ts';
import { testKey } from './test-tokens.ts';

const coreCa = certificate('core authority', 'ml-dsa-87');
const coreServer = certificate('core', 'ml-dsa-87', coreCa, false, ['server']);
const serverCa = certificate('server authority', 'ml-dsa-87');
const server = certificate('server', 'ml-dsa-87', serverCa, false, ['server']);
const secret = 'a'.repeat(43);
const proto = (name: string, service: string) =>
  loadService(new URL(`../proto/${name}.proto`, import.meta.url), `magntre.platform.v1.${service}`).service;

async function fakeCore() {
  const seen: { authorization: unknown[]; request: any }[] = [];
  let registered = () => {};
  const firstRegistration = new Promise<void>((resolve) => (registered = resolve));
  const inner = new grpc.Server();
  inner.addService(proto('keys', 'KeyService'), {
    GetKeys: (_: unknown, done: grpc.sendUnaryData<object>) =>
      done(null, { jwks: JSON.stringify({ keys: [testKey().jwk] }) }),
  });
  inner.addService(proto('registry', 'RegistryService'), {
    Register: (call: grpc.ServerUnaryCall<object, object>, done: grpc.sendUnaryData<object>) => {
      seen.push({ authorization: call.metadata.get('authorization'), request: call.request });
      done(null, { ignored_scopes: [] });
      registered();
    },
  });
  const injector = inner.createConnectionInjector(grpc.ServerCredentials.createInsecure());
  const tls = createServer(
    { ...strictOptions, cert: coreServer.cert, key: coreServer.key, ALPNProtocols: ['h2'] },
    (socket) => injector.injectConnection(socket),
  );
  await once(tls.listen(0, '127.0.0.1'), 'listening');
  return {
    address: `localhost:${(tls.address() as { port: number }).port}`,
    seen,
    firstRegistration,
    close() {
      tls.close();
      injector.destroy();
      inner.forceShutdown();
    },
  };
}

const after = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

test('a target fetches the keys, registers with its secret and plans nothing after a stop', { timeout: 10_000 }, async (t) => {
  const core = await fakeCore();
  t.after(core.close);
  const lines: string[] = [];
  let fetched = () => {};
  const keysFetched = new Promise<void>((resolve) => (fetched = resolve));
  const planned = new Set<() => void>();
  const tracked = (ms: number, run: () => void) => {
    const cancel = after(ms, () => {
      planned.delete(cancel);
      run();
    });
    planned.add(cancel);
    return () => {
      planned.delete(cancel);
      cancel();
    };
  };
  const target = await startTarget({
    name: 'target',
    issuer: 'core',
    port: 0,
    host: '127.0.0.1',
    identity: server,
    callerCa: serverCa.cert,
    core: connectTargetCore({ address: core.address, ca: coreCa.cert, secret: () => `${secret}\n` }),
    table: {},
    services: [],
    wallClock: Date.now,
    monotonicClock: () => performance.now(),
    after: tracked,
    random: Math.random,
    log: (event, fields) => {
      lines.push(JSON.stringify([event, fields]));
      if (fields.state === 'fetched') fetched();
    },
  });
  await Promise.all([keysFetched, core.firstRegistration]);
  assert.equal(target.ready(), true);
  assert.deepEqual(core.seen[0].authorization, [`Secret ${secret}`]);
  assert.equal(core.seen[0].request.target, 'target');
  assert.ok(!lines.join().includes(secret));
  while (planned.size < 2) await sleep(5);
  await target.stop();
  assert.equal(planned.size, 0);
});

test('a registration reaches the core with its scopes and dimensions', async (t) => {
  const core = await fakeCore();
  t.after(core.close);
  const client = connectTargetCore({ address: core.address, ca: coreCa.cert, secret: () => secret });
  t.after(client.close);
  const registration = {
    target: 'target',
    scopes: [{ name: 'target.read', methods: ['/a.S/Read'] }],
    dimensions: [{ name: 'account', methods: ['/a.S/Read'] }],
  };
  assert.deepEqual((await client.register(registration)).ignored_scopes, []);
  assert.deepEqual(JSON.parse(JSON.stringify(core.seen[0].request)), registration);
});

test('a secret file with something else in it sends nothing and its text reaches no message', async (t) => {
  const core = await fakeCore();
  t.after(core.close);
  for (const text of ['two\nlines', 'a'.repeat(42), 'a'.repeat(44), `${secret} ${secret}`]) {
    const client = connectTargetCore({ address: core.address, ca: coreCa.cert, secret: () => text });
    t.after(client.close);
    await assert.rejects(client.register({ target: 'target', scopes: [], dimensions: [] }), (error: Error) => {
      return /does not hold a secret/.test(error.message) && !error.message.includes(text);
    });
  }
  assert.deepEqual(core.seen, []);
});
