import { X509Certificate } from 'node:crypto';
import { checkServerIdentity, createSecureContext, type PeerCertificate, type SecureContext } from 'node:tls';

export const strictOptions = {
  minVersion: 'TLSv1.3',
  maxVersion: 'TLSv1.3',
  ecdhCurve: 'MLKEM1024',
  ciphers: 'TLS_AES_256_GCM_SHA384',
  sigalgs: 'mldsa87',
} as const;

export function strictContext(ca: Buffer, client?: { cert: Buffer; key: Buffer }): SecureContext {
  return createSecureContext({ ...strictOptions, ca, ...client });
}

export function checkWholeChain(host: string, peer: PeerCertificate): Error | undefined {
  return checkServerIdentity(host, peer) ?? checkChain(peer);
}

export function checkChain(peer: PeerCertificate): Error | undefined {
  let current = peer as PeerCertificate & { issuerCertificate?: PeerCertificate };
  const seen = new Set<string>();
  while (current?.raw && !seen.has(current.fingerprint256)) {
    seen.add(current.fingerprint256);
    const certificate = new X509Certificate(current.raw);
    const key = certificate.publicKey.asymmetricKeyType;
    if (key !== 'ml-dsa-87') return new Error(`chain: a certificate has a ${key} key`);
    const signature = certificate.signatureAlgorithm;
    if (signature !== 'ML-DSA-87') return new Error(`chain: a certificate is signed with ${signature}`);
    current = current.issuerCertificate as typeof current;
  }
  return seen.size > 1 ? undefined : new Error('chain: no issuer to check');
}
