import assert from 'node:assert/strict';
import { once } from 'node:events';
import { checkServerIdentity, connect, createServer, type ConnectionOptions, type TlsOptions } from 'node:tls';
import { test } from 'node:test';
import * as grpc from '@grpc/grpc-js';
import { connectCore } from './core.ts';
import { channelCredentials, loadService, unary } from './rpc.ts';
import { certificate, type Identity } from './test-certificates.ts';
import { checkWholeChain, strictContext, strictOptions } from './tls.ts';

const authority = certificate('authority', 'ml-dsa-87');
const classicalAuthority = certificate('classical authority', 'ec');
const good = certificate('good', 'ml-dsa-87', authority);
const mixedChain = certificate('mixed chain', 'ml-dsa-87', classicalAuthority);
const intermediate = certificate('intermediate', 'ml-dsa-87', classicalAuthority, true);
const below = certificate('below', 'ml-dsa-87', intermediate);
const mixedAbove = { cert: Buffer.concat([below.cert, intermediate.cert]), key: below.key };
const trusted = Buffer.concat([authority.cert, classicalAuthority.cert]);
const alerted = 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE';
const identity = ({ cert, key }: Identity) => ({ cert, key });

async function listening(server: TlsOptions, onConnection: Parameters<typeof createServer>[1]) {
  const listener = createServer({ ecdhCurve: 'MLKEM1024', minVersion: 'TLSv1.3', ...server }, onConnection);
  listener.on('tlsClientError', () => {});
  await once(listener.listen(0), 'listening');
  return { listener, port: (listener.address() as { port: number }).port };
}

async function handshake(server: TlsOptions, client: ConnectionOptions = {}): Promise<string> {
  const { listener, port } = await listening(server, (socket) => socket.end());
  const socket = connect({
    host: 'localhost',
    port,
    secureContext: strictContext(trusted),
    checkServerIdentity: checkWholeChain,
    ...client,
  });
  try {
    await once(socket, 'secureConnect', { signal: AbortSignal.timeout(5000) });
    return 'accepted';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? (error as Error).message;
  } finally {
    socket.destroy();
    listener.close();
  }
}

const cases: [string, string, TlsOptions, ConnectionOptions?][] = [
  ['accepts an ML-DSA-87 chain', 'accepted', identity(good)],
  ['refuses a classical group', alerted, { ...identity(good), ecdhCurve: 'X25519:P-384' }],
  ['refuses a smaller post-quantum group', alerted, { ...identity(good), ecdhCurve: 'MLKEM768' }],
  ['refuses a hybrid group', alerted, { ...identity(good), ecdhCurve: 'X25519MLKEM768' }],
  ['refuses another cipher suite', alerted, { ...identity(good), ciphers: 'TLS_CHACHA20_POLY1305_SHA256' }],
  ['refuses a classical server key', alerted, identity(certificate('classical', 'ec', authority))],
  ['refuses an ML-DSA-65 server key', alerted, identity(certificate('weaker', 'ml-dsa-65', authority))],
  ['refuses a classical authority', 'chain: a certificate is signed with ecdsa-with-SHA384', identity(mixedChain)],
  ['walks past the server certificate', 'chain: a certificate is signed with ecdsa-with-SHA384', mixedAbove],
  ['needs the chain walk for that', 'accepted', identity(mixedChain), { checkServerIdentity }],
];

for (const [name, expected, server, client] of cases) {
  test(`the TLS rules: ${name}`, async () => assert.equal(await handshake(server, client), expected));
}

async function mintServer(server: Identity, options: TlsOptions = {}) {
  const Tokens = loadService(new URL('../proto/token.proto', import.meta.url), 'magntre.platform.v1.TokenService');
  const inner = new grpc.Server();
  inner.addService(Tokens.service, {
    Mint: (call: grpc.ServerUnaryCall<object, object>, done: grpc.sendUnaryData<object>) =>
      done(null, { token: call.metadata.get('authorization')[0], expires_in: 60 }),
  });
  const injector = inner.createConnectionInjector(grpc.ServerCredentials.createInsecure());
  const tls = { ...strictOptions, ...identity(server), ALPNProtocols: ['h2'], ...options };
  const { listener, port } = await listening(tls, (socket) => injector.injectConnection(socket));
  const close = () => {
    listener.close();
    injector.destroy();
    inner.forceShutdown();
  };
  return { Tokens, address: `localhost:${port}`, close };
}

async function overGrpc(server: Identity, options?: TlsOptions) {
  const { Tokens, address, close } = await mintServer(server, options);
  const client = new Tokens(address, channelCredentials(trusted));
  try {
    return await unary<{ token: string; expires_in: string }>(client, 'Mint', {}, 'sent');
  } finally {
    client.close();
    close();
  }
}

test('a gRPC call goes through the channel credentials with its authorization', async () => {
  assert.deepEqual(await overGrpc(good), { token: 'sent', expires_in: '60' });
});

test('the channel credentials check the whole chain', async () => {
  await assert.rejects(overGrpc(mixedChain), /chain: a certificate is signed with ecdsa-with-SHA384/);
});

test('the channel credentials refuse a classical group', async () => {
  await assert.rejects(overGrpc(good, { ecdhCurve: 'X25519' }), { code: grpc.status.UNAVAILABLE });
});

test('a mint sends the secret as it reads at the time, without its line end', async () => {
  const { address, close } = await mintServer(good);
  let secret = 'first\n';
  const core = connectCore({ address, ca: trusted, secret: () => secret });
  const mint = () => core.mint({ target: 'ledger', tenant: 'tenant', methods: [] });
  try {
    assert.equal((await mint()).token, 'Secret first');
    secret = 'second\n';
    assert.equal((await mint()).token, 'Secret second');
  } finally {
    core.close();
    close();
  }
});
