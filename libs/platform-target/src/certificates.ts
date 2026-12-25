import { X509Certificate } from 'node:crypto';
import type { PeerCertificate, TLSSocket } from 'node:tls';
import { checkChain } from '../../platform/src/index.ts';

const SERVER_AUTHENTICATION = '1.3.6.1.5.5.7.3.1';
const CLIENT_AUTHENTICATION = '1.3.6.1.5.5.7.3.2';

function endEntityError(certificate: X509Certificate, usage: string): string | undefined {
  if (certificate.ca) return 'it is a certificate authority';
  if (certificate.keyUsage?.join() !== usage) return 'its extended key usage is not the one for its side';
  return undefined;
}

export function callerError(peer: PeerCertificate, { authorized, authorizationError }: TLSSocket): string | undefined {
  if (!authorized) return String(authorizationError);
  return checkChain(peer)?.message ?? endEntityError(new X509Certificate(peer.raw), CLIENT_AUTHENTICATION);
}

export function checkOwnCertificate(pem: Buffer): X509Certificate {
  const blocks = pem.toString().match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [];
  const chain = blocks.map((block) => new X509Certificate(block));
  const [leaf] = chain;
  if (!leaf) throw new Error('the server certificate file holds no certificate');
  for (const certificate of chain) {
    const key = certificate.publicKey.asymmetricKeyType;
    if (key !== 'ml-dsa-87') throw new Error(`server certificate chain: a certificate has a ${key} key`);
    const signature = certificate.signatureAlgorithm;
    if (signature !== 'ML-DSA-87') throw new Error(`server certificate chain: signed with ${signature}`);
  }
  const error = endEntityError(leaf, SERVER_AUTHENTICATION);
  if (error) throw new Error(`server certificate: ${error}`);
  return leaf;
}
