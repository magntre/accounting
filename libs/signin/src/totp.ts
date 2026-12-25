import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const stepSeconds = 30;
const digits = 6;

export const newSecret = (): Buffer => randomBytes(20);
export const stepAt = (now: Date) => Math.floor(now.getTime() / 1000 / stepSeconds);

export function totpCode(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const truncated = mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff;
  return String(truncated % 10 ** digits).padStart(digits, '0');
}

export function matchingStep(secret: Buffer, typed: string, now: Date, after?: number): number | undefined {
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return undefined;
  const current = stepAt(now);
  return [current - 1, current, current + 1].find(
    (step) => (after === undefined || step > after) && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code)),
  );
}
