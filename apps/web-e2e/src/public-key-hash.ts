import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function publicKeyHash(certificate: string): string {
  const key = new X509Certificate(readFileSync(certificate)).publicKey.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(key).digest('base64');
}
