import { createHash } from 'node:crypto';

export const kinds = ['Grant', 'AuthorizationCode', 'AccessToken', 'RefreshToken'] as const;

export type Kind = (typeof kinds)[number];

export type Held = { data: Record<string, unknown>; used: boolean };

export type Kept = { account: string; grant: Buffer; data: Record<string, unknown>; expiresIn: number };

export type Ended = 'reused' | 'revoked';

export type Store = {
  keep(kind: Kind, digest: Buffer, kept: Kept): Promise<void>;
  find(kind: Kind, digest: Buffer): Promise<Held | undefined>;
  use(kind: Kind, digest: Buffer): Promise<boolean>;
  remove(kind: Kind, digest: Buffer): Promise<void>;
  end(grant: Buffer, why?: Ended): Promise<void>;
};

export const digestOf = (value: string) => createHash('sha256').update(value).digest();
