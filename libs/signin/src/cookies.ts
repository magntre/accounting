import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Asked } from './confirm.ts';

export type CookieNames = { signIn: string; session: string };

export const signInSeconds = 600;

export type Pending = {
  provider: string;
  state: string;
  nonce: string;
  verifier: string;
  link?: string;
  page?: string;
  confirm?: Asked;
  expires: number;
};

export function sealer(name: string) {
  const key = randomBytes(32);
  return {
    seal(pending: Pending): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(name));
      const sealed = Buffer.concat([cipher.update(JSON.stringify(pending)), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url');
    },
    open(text: string | undefined, now: number): Pending | undefined {
      const bytes = Buffer.from(text ?? '', 'base64url');
      if (bytes.length <= 28) return undefined;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(name)).setAuthTag(bytes.subarray(12, 28));
        const opened = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        const pending = JSON.parse(opened.toString()) as Pending;
        return now < pending.expires ? pending : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  const found = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return found?.slice(name.length + 1);
}

export function setCookie(name: string, value: string, sameSite: 'Lax' | 'Strict', seconds?: number): string {
  const age = seconds === undefined ? '' : `; Max-Age=${seconds}`;
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${sameSite}${age}`;
}
