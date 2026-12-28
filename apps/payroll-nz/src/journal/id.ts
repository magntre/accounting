import { createHash } from 'node:crypto';

export type Period = { readonly frequency: string; readonly from: string; readonly to: string };

export function uuidV5(namespace: string, name: string): string {
  const bytes = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex')).update(name).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

export const journalId = (tenant: string, { frequency, from, to }: Period, number: number): string =>
  uuidV5(tenant, `pay-run/${frequency}/${from}/${to}/${number}`);
