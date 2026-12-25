import { createHash, generateKeyPairSync, sign } from 'node:crypto';

export const METHOD = '/example.v1.Service/Method';
export const NOW_SECONDS = 1_800_000_000;

export function testKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-87');
  const { pub } = publicKey.export({ format: 'jwk' }) as { pub: string };
  const jwk = { alg: 'ML-DSA-87', kty: 'AKP', pub };
  const kid = createHash('sha384').update(JSON.stringify(jwk)).digest('base64url');

  function token(payload: string, header = JSON.stringify({ alg: 'ML-DSA-87', kid, typ: 'magntre+jwt' })): string {
    const signed = [header, payload].map((part) => Buffer.from(part).toString('base64url')).join('.');
    return `Bearer ${signed}.${sign(null, Buffer.from(signed), privateKey).toString('base64url')}`;
  }

  return { kid, jwk: { ...jwk, kid }, token };
}

export function claims(more: object = {}): string {
  return JSON.stringify({
    iss: 'core',
    aud: 'target',
    sub: 'caller',
    tenant: 'tenant',
    methods: [METHOD],
    iat: NOW_SECONDS,
    exp: NOW_SECONDS + 60,
    jti: 'once',
    ...more,
  });
}
