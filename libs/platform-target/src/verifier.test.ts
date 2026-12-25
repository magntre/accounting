import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { createVerifier, parseKeySet, type HeldKeySet, type KeySource } from './index.ts';
import { claims, METHOD, NOW_SECONDS, testKey } from './test-tokens.ts';

const key = testKey();
const keySet = parseKeySet(JSON.stringify({ keys: [key.jwk] }));

function source(initial: HeldKeySet | undefined, refetched = initial) {
  let current = initial;
  const deadlines: (number | undefined)[] = [];
  const keys: KeySource = {
    held: () => current,
    refetch: async (deadline) => {
      deadlines.push(deadline);
      current = refetched;
    },
  };
  return { keys, deadlines };
}

function verifier(keys = source({ keys: keySet, fetchStartedAt: 0 }).keys, monotonic = 0) {
  return createVerifier({
    issuer: 'core',
    audience: 'target',
    enforced: {},
    keys,
    wallClock: () => NOW_SECONDS * 1000,
    monotonicClock: () => monotonic,
  });
}

async function verified(authorization: string, subject = verifier()) {
  return subject.verify({ authorization: [authorization], method: METHOD });
}

async function reason(authorization: string) {
  const result = await verified(authorization);
  return 'reason' in result ? result.reason : undefined;
}

const refusedPayloads: [string, string][] = [
  ['a byte order mark', `\ufeff${claims()}`],
  ['a lone surrogate in a claim', claims().replace('"caller"', '"caller","x":"\\ud800"')],
  ['a lone surrogate in a name', claims().replace('{', '{"\\udc00":1,')],
  ['a time beyond 64 bits', claims().replace(`"exp":${NOW_SECONDS + 60}`, '"exp":9223372036854775808')],
  ['a repeated prototype name', claims().replace('{', '{"__proto__":1,"__proto__":2,')],
  ['a repeated name in a nested object', claims().replace('{', '{"x":[{"a":1,"a":2}],')],
];

for (const [name, payload] of refusedPayloads) {
  test(`${name} makes the token malformed`, async () => {
    assert.equal(await reason(key.token(payload)), 'MALFORMED');
  });
}

test('prototype names, braces in strings and huge numbers in unknown claims are ordinary', async () => {
  const extra = '"__proto__":{"a":1},"constructor":"}","x":["{\\"a\\":",{"a":1},{"a":1}],"big":1' + '0'.repeat(400);
  const result = await verified(key.token(claims().replace('{', `{${extra},`)));
  assert.ok(!('reason' in result));
  assert.equal(result.claims.sub, 'caller');
});

test('cnf and only are never taken from the prototype', async () => {
  const result = await verified(key.token(claims({ ['__proto__']: null })));
  assert.ok(!('reason' in result));
  assert.equal(result.claims.cnf, undefined);
});

test('an unknown kid refetches within the deadline of the call and uses the new set', async () => {
  const other = testKey();
  const both = parseKeySet(JSON.stringify({ keys: [key.jwk, other.jwk] }));
  const { keys, deadlines } = source({ keys: keySet, fetchStartedAt: 0 }, { keys: both, fetchStartedAt: 0 });
  const result = await verifier(keys).verify({ authorization: [other.token(claims())], method: METHOD, deadline: 7 });
  assert.ok(!('reason' in result));
  assert.deepEqual(deadlines, [7]);
});

test('a refetch that fails is a refusal, not an error', async () => {
  const keys: KeySource = { held: () => ({ keys: keySet, fetchStartedAt: 0 }), refetch: () => Promise.reject(new Error('down')) };
  const result = await verified(testKey().token(claims()), verifier(keys));
  assert.equal('reason' in result && result.reason, 'UNKNOWN_KEY');
});

test('a known kid never refetches', async () => {
  const { keys, deadlines } = source({ keys: keySet, fetchStartedAt: 0 });
  await verified(key.token(claims()), verifier(keys));
  assert.deepEqual(deadlines, []);
});

test('a removed key stops verifying once the set without it is held', async () => {
  const replaced = parseKeySet(JSON.stringify({ keys: [testKey().jwk] }));
  const result = await verified(key.token(claims()), verifier(source({ keys: replaced, fetchStartedAt: 0 }).keys));
  assert.equal('reason' in result && result.reason, 'UNKNOWN_KEY');
});

test('a set is ready and usable for 10 minutes from the start of its fetch', () => {
  assert.equal(verifier(undefined, 600_000).ready(), true);
  assert.equal(verifier(undefined, 600_001).ready(), false);
  assert.equal(verifier(source(undefined).keys).ready(), false);
});

test('a refusal carries claims only after the signature verified, and never a value of only', async () => {
  const forged = await verified(testKey().token(claims(), JSON.stringify({ alg: 'ML-DSA-87', kid: key.kid, typ: 'magntre+jwt' })));
  assert.deepEqual(forged, { reason: 'BAD_SIGNATURE', logged: {} });

  const expired = await verified(key.token(claims({ iat: NOW_SECONDS - 100, exp: NOW_SECONDS - 40 })));
  assert.deepEqual(expired, {
    reason: 'EXPIRED',
    logged: { sub: 'caller', jti: 'once', iat: BigInt(NOW_SECONDS - 100), exp: BigInt(NOW_SECONDS - 40) },
  });

  const only = [{ 'example.name': { equals: ['secret value'] } }];
  const header = JSON.stringify({ alg: 'ML-DSA-87', kid: key.kid, typ: 'magntre-restricted+jwt' });
  const unenforced = await verified(key.token(claims({ only }), header));
  assert.deepEqual(unenforced, {
    reason: 'RESTRICTION_NOT_ENFORCED',
    logged: { sub: 'caller', jti: 'once', dimensions: ['example.name'] },
  });

  const who = { sub: 'caller', jti: 'once' };
  const unlisted = await verified(key.token(claims({ methods: ['/example.v1.Service/Other'] })));
  assert.deepEqual(unlisted, { reason: 'METHOD_NOT_LISTED', logged: who });
  const untenanted = await verified(key.token(claims({ tenant: 7 })));
  assert.deepEqual(untenanted, { reason: 'MALFORMED', logged: who });

  const restricted = await createVerifier({
    issuer: 'core',
    audience: 'target',
    enforced: { 'example.name': [METHOD] },
    keys: source({ keys: keySet, fetchStartedAt: 0 }).keys,
    wallClock: () => NOW_SECONDS * 1000,
    monotonicClock: () => 0,
  }).verify({ authorization: [key.token(claims({ only }), header)], method: METHOD });
  assert.ok(!('reason' in restricted));
  assert.deepEqual(restricted.permit({ 'example.name': 'another value' }), {
    reason: 'RESTRICTED',
    logged: { ...who, dimensions: ['example.name'] },
  });
});

test('a key set with a repeated name, or no list of keys, has failed', () => {
  const jwk = JSON.stringify(key.jwk);
  assert.throws(() => parseKeySet(`{"keys":[],"keys":[${jwk}]}`), /repeated name/);
  assert.throws(() => parseKeySet('{"keys":{}}'), /no keys/);
});

test('two good tokens in two entries are refused', async () => {
  const authorization = [key.token(claims()), key.token(claims())];
  const result = await verifier().verify({ authorization, method: METHOD });
  assert.equal('reason' in result && result.reason, 'MALFORMED');
});

function thumbprinted(jwk: { alg: string; kty: string; pub: string }) {
  const { alg, kty, pub } = jwk;
  return { ...jwk, kid: createHash('sha384').update(JSON.stringify({ alg, kty, pub })).digest('base64url') };
}

const ignoredKeys: [string, () => object][] = [
  ['a pub with a line break', () => thumbprinted({ ...key.jwk, pub: `${key.jwk.pub}\n` })],
  ['a pub cut short', () => thumbprinted({ ...key.jwk, pub: key.jwk.pub.slice(0, -4) })],
  [
    'another algorithm',
    () => {
      const { pub } = generateKeyPairSync('ml-dsa-65').publicKey.export({ format: 'jwk' }) as { pub: string };
      return thumbprinted({ alg: 'ML-DSA-65', kty: 'AKP', pub });
    },
  ],
];

for (const [name, jwk] of ignoredKeys) {
  test(`a key with ${name} is ignored even under its own thumbprint`, () => {
    assert.throws(() => parseKeySet(JSON.stringify({ keys: [jwk()] })), /no usable key/);
  });
}
