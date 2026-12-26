import type { Database } from '../../../libs/database/src/database.ts';
import type { Env } from '../../../libs/database/src/settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void; read: () => Promise<string> };

export type Values = Record<string, string>;
export type Command = { options: string[]; optional?: string[]; act: (database: Database, values: Values, output: Output, env: Env) => Promise<number> };
