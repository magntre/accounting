import pg from 'pg';
import { judge, readFacts } from './database/check.ts';
import type { Database } from './database/database.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { connectionTimeout, databaseSettings, insecure, SettingsError, type Env } from './settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };

export async function runMigrate(env: Env, { say }: Output): Promise<number> {
  const settings = databaseSettings(env, 'ACCOUNTING_MIGRATOR_DATABASE');
  const client = new pg.Client({ ...settings, connectionTimeoutMillis: connectionTimeout });
  await client.connect();
  try {
    await migrate(client, loadMigrations(), (name) => say(`applied ${name}`));
    say('the database is up to date');
    return exit.done;
  } finally {
    await client.end();
  }
}

export async function runCheck(database: Database, { warn }: Output): Promise<number> {
  const problems = judge(await database.read(readFacts), loadMigrations());
  for (const problem of problems) warn(`check: ${problem}`);
  return problems.length ? exit.refusedByCheck : exit.done;
}

export async function run(argv: string[], env: Env, output: Output, server: () => Promise<Database>): Promise<number> {
  const [command, ...rest] = argv;
  if (rest.length || !['migrate', 'check'].includes(command)) {
    output.warn('usage: accounting migrate | check');
    return exit.refusedInput;
  }
  try {
    if (env[insecure] === '1') output.warn(`warning: ${insecure}=1, the database connection is not protected`);
    if (command === 'migrate') return await runMigrate(env, output);
    const database = await server();
    try {
      const checked = await runCheck(database, output);
      if (checked === exit.done) output.say('check passed');
      return checked;
    } finally {
      await database.close();
    }
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError ? exit.refusedInput : exit.failed;
  }
}
