import pg from 'pg';
import { readFacts } from '../../../libs/database/src/check.ts';
import { Database } from '../../../libs/database/src/database.ts';
import { connectionTimeout, SettingsError, type Env } from '../../../libs/database/src/settings.ts';
import { judge } from './database/check.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { insecure, migratorSettings, serverSettings } from './settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };

const usage = 'usage: payments migrate | check';

async function runMigrate(env: Env, { say }: Output): Promise<number> {
  const client = new pg.Client({ ...migratorSettings(env), connectionTimeoutMillis: connectionTimeout });
  await client.connect();
  try {
    await migrate(client, loadMigrations(), (name) => say(`applied ${name}`));
    say('the database is up to date');
    return exit.done;
  } finally {
    await client.end();
  }
}

async function runCheck(env: Env, { say, warn }: Output): Promise<number> {
  const database = new Database(new pg.Pool({ ...serverSettings(env), connectionTimeoutMillis: connectionTimeout }));
  try {
    const problems = judge(await database.read(readFacts), loadMigrations());
    for (const problem of problems) warn(`check: ${problem}`);
    if (problems.length) return exit.refusedByCheck;
    say('check passed');
    return exit.done;
  } finally {
    await database.close();
  }
}

export async function run(argv: string[], env: Env, output: Output): Promise<number> {
  const [command, ...rest] = argv;
  if (rest.length > 0 || (command !== 'migrate' && command !== 'check')) {
    output.warn(usage);
    return exit.refusedInput;
  }
  try {
    if (env[insecure] === '1') output.warn(`warning: ${insecure}=1, the database connection is not protected`);
    return await (command === 'migrate' ? runMigrate : runCheck)(env, output);
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError ? exit.refusedInput : exit.failed;
  }
}
