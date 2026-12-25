import { createPublicKey, verify } from 'node:crypto';

export function verifyWithKeys(token: string, jwks: string): Record<string, unknown> {
  const [header, payload, signature] = token.split('.');
  const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString());
  if (alg !== 'ML-DSA-87') throw new Error(`token signed with ${alg}`);
  const jwk = JSON.parse(jwks).keys.find((key: { kid: string }) => key.kid === kid);
  if (!jwk) throw new Error('no key for the token');
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  const signed = Buffer.from(`${header}.${payload}`);
  if (!verify(null, signed, key, Buffer.from(signature, 'base64url'))) throw new Error('bad signature');
  return JSON.parse(Buffer.from(payload, 'base64url').toString());
}
