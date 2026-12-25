import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { checkServerIdentity, connect, createServer, type ConnectionOptions, type TlsOptions } from 'node:tls';
import * as grpc from '@grpc/grpc-js';
import { call, services } from './rpc.ts';
import { checkWholeChain, strictContext, strictOptions } from './tls.ts';

const pki = (name: string) => readFileSync(`/pki/${name}`);
const identity = (name: string) => ({ cert: pki(`${name}.pem`), key: pki(`${name}.key`) });
const alerted = 'ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE';
const trusted = () => Buffer.concat([pki('server-ca.pem'), pki('classical-ca.pem')]);

async function handshake(server: TlsOptions, client: ConnectionOptions = {}): Promise<string> {
  const listener = createServer({ ecdhCurve: 'MLKEM1024', minVersion: 'TLSv1.3', ...server }, (socket) => socket.end());
  listener.on('tlsClientError', () => {});
  await once(listener.listen(0), 'listening');
  const { port } = listener.address() as { port: number };
  const socket = connect({
    host: 'localhost',
    port,
    secureContext: strictContext(trusted()),
    checkServerIdentity: checkWholeChain,
    ...client,
  });
  try {
    await once(socket, 'secureConnect', { signal: AbortSignal.timeout(5000) });
    return 'accepted';
  } catch (error) {
    return `refused: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`;
  } finally {
    socket.destroy();
    listener.close();
  }
}

export async function refusals(): Promise<void> {
  const cases: [string, string, TlsOptions, ConnectionOptions?][] = [
    ['an ML-DSA-87 chain', 'accepted', identity('good')],
    ['a classical group only', `refused: ${alerted}`, { ...identity('good'), ecdhCurve: 'X25519:P-384' }],
    ['a smaller post-quantum group', `refused: ${alerted}`, { ...identity('good'), ecdhCurve: 'MLKEM768' }],
    ['a hybrid group', `refused: ${alerted}`, { ...identity('good'), ecdhCurve: 'X25519MLKEM768' }],
    ['another cipher suite', `refused: ${alerted}`, { ...identity('good'), ciphers: 'TLS_CHACHA20_POLY1305_SHA256' }],
    ['a classical server key', `refused: ${alerted}`, identity('classical-leaf')],
    ['an ML-DSA-65 server key', `refused: ${alerted}`, identity('weaker-leaf')],
    ['a classical authority above an ML-DSA-87 leaf', 'refused: chain: a certificate is signed with ecdsa-with-SHA256', identity('mixed-chain')],
  ];
  for (const [name, expected, server, client] of cases) {
    const outcome = await handshake(server, client);
    console.log(`  ${name}: ${outcome}`);
    assert.equal(outcome, expected, name);
  }
  const alone = await handshake(identity('mixed-chain'), { checkServerIdentity });
  console.log(`  the classical authority without our chain check: ${alone}`);
  assert.equal(alone, 'accepted');
}

export async function ownServer(): Promise<void> {
  const inner = new grpc.Server();
  inner.addService(services.keys.service, {
    GetKeys: (_call: unknown, done: grpc.sendUnaryData<object>) => done(null, { jwks: 'own' }),
  });
  const injector = inner.createConnectionInjector(grpc.ServerCredentials.createInsecure());
  const listener = createServer({ ...strictOptions, ...identity('good'), ALPNProtocols: ['h2'] }, (socket) =>
    injector.injectConnection(socket),
  );
  listener.on('tlsClientError', () => {});
  await once(listener.listen(0), 'listening');
  const { port } = listener.address() as { port: number };
  const credentials = grpc.credentials.createFromSecureContext(strictContext(pki('server-ca.pem')), {
    checkServerIdentity: checkWholeChain,
  });
  const client = new services.keys(`localhost:${port}`, credentials);
  try {
    assert.equal((await call<{ jwks: string }>(client, 'GetKeys', {})).jwks, 'own');
    const classical = connect({ port, host: 'localhost', ca: pki('server-ca.pem'), ecdhCurve: 'X25519' });
    await assert.rejects(once(classical, 'secureConnect', { signal: AbortSignal.timeout(5000) }), { code: alerted });
    classical.destroy();
    console.log('  a gRPC server behind our own TLS listener: serves, refuses a classical group');
  } finally {
    client.close();
    listener.close();
    injector.destroy();
    inner.forceShutdown();
  }
}
