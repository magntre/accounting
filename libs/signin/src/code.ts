import { createHash, randomBytes } from 'node:crypto';

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newCode(random: Uint8Array = randomBytes(10)): string {
  const bits = BigInt(`0x${Buffer.from(random).toString('hex')}`);
  const letters = Array.from({ length: 16 }, (_, at) => alphabet[Number((bits >> BigInt(75 - at * 5)) & 31n)]);
  return letters.join('').match(/.{4}/g)!.join('-');
}

export function hashCode(typed: string): Buffer {
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return createHash('sha256').update(code).digest();
}
