import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import { connectLedger } from '../../../libs/ledger/src/index.ts';
import {
  channelCredentials,
  connectCore,
  loadService,
  tokenSource,
  unary,
} from '../../../libs/platform/src/index.ts';
import { keys } from './keys.ts';
import { untilAvailable } from './retry.ts';
import { verifyWithKeys } from './token.ts';

const pki = (name: string) => readFileSync(`/pki/${name}`);
const tenant = process.env.TENANT!;
const createLedger = '/magntre.ledger.v1.LedgerService/CreateLedger';
const mintRequest = { target: 'ledger', tenant, methods: [createLedger] };

console.log(`node ${process.versions.node}, OpenSSL ${process.versions.openssl}`);
console.log('core');
const core = connectCore({ address: 'core:8443', ca: pki('core-ca.pem'), secret: () => pki('core.secret').toString() });
const minted = await untilAvailable(() => core.mint(mintRequest));
assert.ok(Number(minted.expires_in) <= 60);
console.log(`  minted with a secret, valid ${minted.expires_in} s`);

const tokenProto = new URL('../../../libs/platform/proto/token.proto', import.meta.url);
const Tokens = loadService(tokenProto, 'magntre.platform.v1.TokenService');
const certificate = { cert: pki('client.pem'), key: pki('client.key') };
const withCertificate = new Tokens('core:8443', channelCredentials(pki('core-ca.pem'), certificate));
await assert.rejects(
  unary(withCertificate, 'Mint', mintRequest),
  (error: grpc.ServiceError) => error.code === grpc.status.UNAUTHENTICATED,
);
console.log('  client certificate refused');

const keyService = new keys('core:8443', channelCredentials(pki('core-ca.pem')));
const { jwks } = await unary<{ jwks: string }>(keyService, 'GetKeys', {});
const claims = verifyWithKeys(minted.token, jwks);
assert.equal(claims.tenant, tenant);
assert.equal(claims.aud, 'ledger');
const [header, payload, signature] = minted.token.split('.');
const altered = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
assert.throws(() => verifyWithKeys(`${header}.${payload}.${altered}`, jwks), /bad signature/);
console.log('  token signature verified with node:crypto, an altered one refused');

console.log('ledger');
const ledger = connectLedger({ address: 'ledger:8443', ca: pki('server-ca.pem') }, tokenSource(core.mint));
const create = () => ledger.createLedger(tenant, 'accounting:connection-test');
const first = await untilAvailable(create, 45);
assert.ok(first);
assert.equal(await create(), first);
console.log('  CreateLedger twice gave the same ledger');
const open = () => ledger.createAccount(tenant, first, 'accounting:connection-test', 'BALANCE_RULE_NONE');
const account = await open();
assert.ok(account);
assert.equal(await open(), account);
console.log('  CreateAccount twice gave the same account');

const ledgerProto = new URL('../../../libs/ledger/proto/ledger.proto', import.meta.url);
const Ledger = loadService(ledgerProto, 'magntre.ledger.v1.LedgerService');
const anonymous = new Ledger('ledger:8443', channelCredentials(pki('server-ca.pem')));
await assert.rejects(
  unary(anonymous, 'CreateLedger', { external_id: 'accounting:connection-test' }),
  (error: grpc.ServiceError) => error.code === grpc.status.UNAUTHENTICATED,
);
console.log('  refused without a token');

for (const client of [core, withCertificate, keyService, ledger, anonymous]) client.close();
console.log('the connection test passed');
