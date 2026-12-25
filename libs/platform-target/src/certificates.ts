import { X509Certificate } from 'node:crypto';
import type { PeerCertificate, TLSSocket } from 'node:tls';
import { checkChain } from '../../platform/src/index.ts';

const SERVER_AUTHENTICATION = '1.3.6.1.5.5.7.3.1';
const CLIENT_AUTHENTICATION = '1.3.6.1.5.5.7.3.2';
const BASIC_CONSTRAINTS = Buffer.from('551d13', 'hex');

function elements(der: Buffer): { tag: number; content: Buffer }[] {
  const found = [];
  for (let at = 0; at < der.length; ) {
    const first = der[at + 1]!;
    const size = first < 0x80 ? 0 : first & 0x7f;
    const start = at + 2 + size;
    if (first === 0x80 || start > der.length) throw new Error('a certificate is not in DER');
    const end = start + (size ? der.readUIntBE(at + 2, size) : first);
    if (end > der.length) throw new Error('a certificate is not in DER');
    found.push({ tag: der[at]!, content: der.subarray(start, end) });
    at = end;
  }
  return found;
}

function markedAsAuthority({ raw }: X509Certificate): boolean {
  const [signed] = elements(elements(raw)[0]!.content);
  const listed = elements(signed!.content).find(({ tag }) => tag === 0xa3);
  if (!listed) return false;
  return elements(elements(listed.content)[0]!.content).some((extension) => {
    const [id, ...rest] = elements(extension.content);
    if (!id!.content.equals(BASIC_CONSTRAINTS)) return false;
    const [constraints] = elements(rest.at(-1)!.content);
    return elements(constraints!.content).some(({ tag, content }) => tag === 1 && content[0] !== 0);
  });
}

function endEntityError(certificate: X509Certificate, usage: string): string | undefined {
  try {
    if (certificate.ca || markedAsAuthority(certificate)) return 'it is a certificate authority';
  } catch {
    return 'its basic constraints cannot be read';
  }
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
