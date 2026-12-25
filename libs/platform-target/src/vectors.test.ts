import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createVerifier, parseKeySet, type HeldKeySet, type Refusal } from './index.ts';

const DIGEST = '1d2bc0d78ea33ebd95210ea7a68e24ef2ddb775b60193e7dc3edd109b02aff6d';
const CASES = 242;
const VERSION = 3;

type Case = {
  name: string;
  authorization: string[];
  method: string;
  object?: Record<string, string>;
  certificate?: string;
  keySet: string;
  keySetAge?: number;
  reason?: string;
  claims?: object;
};

type Vectors = {
  version: number;
  issuer: string;
  audience: string;
  now: number;
  dimensions: Record<string, string[]>;
  certificates: Record<string, string>;
  keySets: Record<string, object | null>;
  keySetTexts?: Record<string, string>;
  cases: Case[];
};

const files = ['token', 'openssl'].map((name) => readFileSync(new URL(`../test-vectors/${name}.json`, import.meta.url)));
const vectors: Vectors[] = files.map((file) => JSON.parse(file.toString()));

function documentOf({ keySets, keySetTexts = {} }: Vectors, name: string): string | undefined {
  const written = Object.hasOwn(keySetTexts, name);
  assert.notEqual(written, Object.hasOwn(keySets, name), `key set ${name} is not named once`);
  if (written) return keySetTexts[name];
  return keySets[name] === null ? undefined : JSON.stringify(keySets[name]);
}

function held(document: string | undefined, ageSeconds: number): HeldKeySet | undefined {
  try {
    return document === undefined ? undefined : { keys: parseKeySet(document), fetchStartedAt: -ageSeconds * 1000 };
  } catch {
    return undefined;
  }
}

async function run(file: Vectors, vector: Case): Promise<void> {
  const document = documentOf(file, vector.keySet);
  const verifier = createVerifier({
    issuer: file.issuer,
    audience: file.audience,
    enforced: file.dimensions,
    keys: { held: () => held(document, vector.keySetAge ?? 0), refetch: async () => {} },
    wallClock: () => file.now * 1000,
    monotonicClock: () => 0,
  });
  const result = await verifier.verify({
    authorization: vector.authorization,
    method: vector.method,
    leaf: vector.certificate ? Buffer.from(file.certificates[vector.certificate], 'base64url') : undefined,
  });
  const refused: Refusal | undefined =
    'reason' in result ? result : vector.object ? result.permit(vector.object) : undefined;
  assert.equal(refused?.reason, vector.reason);
  if (!('reason' in result) && vector.claims) {
    const returned = JSON.parse(JSON.stringify(result.claims, (_, value) => (typeof value === 'bigint' ? Number(value) : value)));
    assert.deepEqual(returned, vector.claims);
  }
}

test('the vectors are the copied ones, all of them', () => {
  assert.equal(createHash('sha256').update(Buffer.concat(files)).digest('hex'), DIGEST);
  assert.equal(vectors.flatMap((file) => file.cases).length, CASES);
  for (const file of vectors) assert.equal(file.version, VERSION);
});

for (const file of vectors) {
  for (const vector of file.cases) test(vector.name, () => run(file, vector));
}
