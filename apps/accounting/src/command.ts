import type { Database } from './database/database.ts';
import type { Ledger } from './ledger.ts';
import { describe, type Refused } from './refusal.ts';
import type { Env } from './settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3, differs: 4 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };
export type Services = { database: Database; ledger?: Ledger };
export type Host = {
  open: (needs: { ledger: boolean }) => Promise<Services>;
  input: (maxBytes: number) => Promise<Uint8Array>;
  serve: (database: Database) => Promise<void>;
  listen: (database: Database) => Promise<void>;
  stopSignal: () => AbortSignal;
};

export type Values = Record<string, string | undefined>;
export type Command = {
  required: string[];
  optional?: string[];
  flags?: string[];
  writes?: boolean;
  ledger?: (values: Values) => boolean;
  act: (services: Services, values: Values, output: Output, host: Host, env: Env) => Promise<number>;
};

export function refuse({ refused, more }: Refused, { warn }: Output): number {
  for (const problem of refused) warn(describe(problem));
  if (more) warn(`and ${more} more`);
  return exit.refusedInput;
}
