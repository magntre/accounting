import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import { ownServer, refusals } from './refusals.ts';
import { call, services, untilAvailable } from './rpc.ts';
import { verifyWithKeys } from './token.ts';
import { checkWholeChain, strictContext } from './tls.ts';

const pki = (name: string) => readFileSync(`/pki/${name}`);
const tenant = process.env.TENANT!;
const secret = `Secret ${pki('core.secret').toString()}`;
const createLedger = '/magntre.ledger.v1.LedgerService/CreateLedger';
const mintRequest = { target: 'ledger', tenant, methods: [createLedger] };

const credentials = (ca: string, client?: { cert: Buffer; key: Buffer }) =>
  grpc.credentials.createFromSecureContext(strictContext(pki(ca), client), { checkServerIdentity: checkWholeChain });

console.log(`node ${process.versions.node}, OpenSSL ${process.versions.openssl}`);
console.log('refusals');
await refusals();
await ownServer();

console.log('core');
const core = new services.token('core:8443', credentials('core-ca.pem'));
const minted = await untilAvailable(() =>
  call<{ token: string; expires_in: string }>(core, 'Mint', mintRequest, secret),
);
assert.ok(Number(minted.expires_in) <= 60);
console.log(`  minted with a secret, valid ${minted.expires_in} s`);

const withCertificate = new services.token(
  'core:8443',
  credentials('core-ca.pem', { cert: pki('client.pem'), key: pki('client.key') }),
);
await assert.rejects(
  call(withCertificate, 'Mint', mintRequest),
  (error: grpc.ServiceError) => error.code === grpc.status.UNAUTHENTICATED,
);
console.log('  client certificate refused');

const keys = new services.keys('core:8443', credentials('core-ca.pem'));
const { jwks } = await call<{ jwks: string }>(keys, 'GetKeys', {});
const claims = verifyWithKeys(minted.token, jwks);
assert.equal(claims.tenant, tenant);
assert.equal(claims.aud, 'ledger');
const [header, payload, signature] = minted.token.split('.');
const altered = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
assert.throws(() => verifyWithKeys(`${header}.${payload}.${altered}`, jwks), /bad signature/);
console.log('  token signature verified with node:crypto, an altered one refused');

console.log('ledger');
const ledger = new services.ledger('ledger:8443', credentials('server-ca.pem'));
const create = () =>
  call<{ ledger_id: string }>(ledger, 'CreateLedger', { external_id: 'connection-test' }, `Bearer ${minted.token}`);
const first = await untilAvailable(create, 45);
const second = await create();
assert.ok(first.ledger_id);
assert.equal(second.ledger_id, first.ledger_id);
console.log('  CreateLedger twice gave the same ledger');
await assert.rejects(
  call(ledger, 'CreateLedger', { external_id: 'connection-test' }),
  (error: grpc.ServiceError) => error.code === grpc.status.UNAUTHENTICATED,
);
console.log('  refused without a token');

for (const client of [core, withCertificate, keys, ledger]) client.close();
console.log('the connection test passed');
