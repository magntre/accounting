import { createHash, createPublicKey, type JsonWebKeyInput, type KeyObject } from 'node:crypto';
import { decodeBase64url, isObject, parseObject } from './json.ts';

const USABLE_MS = 600_000;

export type KeySet = ReadonlyMap<string, KeyObject>;

export type HeldKeySet = { keys: KeySet; fetchStartedAt: number };

export type KeySource = {
  held(): HeldKeySet | undefined;
  refetch(deadline?: number): Promise<void>;
};

export function usableKeys(held: HeldKeySet | undefined, now: number): KeySet | undefined {
  return held && now - held.fetchStartedAt <= USABLE_MS ? held.keys : undefined;
}

function usableKey(key: unknown): [string, KeyObject] | undefined {
  if (!isObject(key)) return undefined;
  if (Object.hasOwn(key, 'priv')) throw new Error('the key set holds a private key');
  const { kty, alg, pub, kid } = key;
  if (kty !== 'AKP' || alg !== 'ML-DSA-87' || typeof pub !== 'string') return undefined;
  try {
    decodeBase64url(pub);
    const thumbprint = createHash('sha384').update(JSON.stringify({ alg, kty, pub })).digest('base64url');
    if (kid !== thumbprint) return undefined;
    return [thumbprint, createPublicKey({ key: { kty, alg, pub }, format: 'jwk' } as unknown as JsonWebKeyInput)];
  } catch {
    return undefined;
  }
}

export function parseKeySet(jwks: string): KeySet {
  const { keys } = parseObject(jwks);
  if (!Array.isArray(keys)) throw new Error('the key set has no keys');
  const usable = new Map(keys.map(usableKey).filter((entry) => entry !== undefined));
  if (usable.size === 0) throw new Error('the key set holds no usable key');
  return usable;
}
