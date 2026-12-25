import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import { connectLedger } from '../../../libs/ledger/src/index.ts';
import {
  connectTargetCore,
  createVerifier,
  parseKeySet,
  startTarget,
} from '../../../libs/platform-target/src/index.ts';
import {
  channelCredentials,
  connectCore,
  loadService,
  tokenSource,
  unary,
} from '../../../libs/platform/src/index.ts';
import { probe, probeDefinition, probeMethod } from './probe.ts';
import { untilAvailable } from './retry.ts';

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

const secret = () => pki('core.secret').toString();
const keyClient = connectTargetCore({ address: 'core:8443', ca: pki('core-ca.pem'), secret });
const held = { keys: parseKeySet(await keyClient.fetchKeys()), fetchStartedAt: 0 };
const verifier = createVerifier({
  issuer: 'core.example',
  audience: 'ledger',
  enforced: {},
  keys: { held: () => held, refetch: async () => {} },
  wallClock: Date.now,
  monotonicClock: () => 0,
});
const verified = (token: string) =>
  verifier.verify({ authorization: [`Bearer ${token}`], method: createLedger });
const accepted = await verified(minted.token);
assert.ok('claims' in accepted);
assert.equal(accepted.claims.tenant, tenant);
const [header, payload, signature] = minted.token.split('.');
const altered = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
const rejected = await verified(`${header}.${payload}.${altered}`);
assert.equal('reason' in rejected && rejected.reason, 'BAD_SIGNATURE');
console.log('  its token passes the verifier, an altered one does not');

console.log('accounting');
const after = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};
const target = await startTarget({
  name: 'accounting',
  issuer: 'core.example',
  port: 9443,
  identity: { cert: pki('accounting.pem'), key: pki('accounting.key') },
  callerCa: pki('caller-ca.pem'),
  core: connectTargetCore({ address: 'core:8443', ca: pki('core-ca.pem'), secret }),
  table: { [probeMethod]: { scopes: ['accounting.probe'] } },
  services: [{ definition: probeDefinition, handlers: { Probe: async (_, claims) => ({ tenant: claims.tenant }) } }],
  wallClock: Date.now,
  monotonicClock: () => performance.now(),
  after,
  random: Math.random,
  log: (event, fields) => console.log(`  log: ${event} ${JSON.stringify(fields)}`),
});
const forAccounting = await untilAvailable(() =>
  core.mint({ target: 'accounting', tenant, methods: [probeMethod] }),
);
assert.equal((await probe('localhost:9443', pki('server-ca.pem'), forAccounting.token)).tenant, tenant);
console.log('  registered, and a call with a minted token reached it with its tenant');
await assert.rejects(
  probe('localhost:9443', pki('server-ca.pem'), minted.token),
  (error: grpc.ServiceError) => error.metadata.get('magntre-token-reason')[0] === 'WRONG_AUDIENCE',
);
console.log('  a token for the ledger is refused');
await target.stop();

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

for (const client of [core, withCertificate, keyClient, ledger, anonymous]) client.close();
console.log('the connection test passed');
