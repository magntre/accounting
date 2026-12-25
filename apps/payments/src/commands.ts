import pg from 'pg';
import { readFacts } from '../../../libs/database/src/check.ts';
import { Database } from '../../../libs/database/src/database.ts';
import { connectionTimeout, SettingsError, type Env } from '../../../libs/database/src/settings.ts';
import { judge } from './database/check.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { insecure, migratorSettings, serverSettings } from './settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };

const usage = 'usage: payments migrate | check | listen';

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

async function withChecked(env: Env, { warn }: Output, work: (database: Database) => Promise<void>): Promise<number> {
  const pool = new pg.Pool({ ...serverSettings(env), connectionTimeoutMillis: connectionTimeout });
  pool.on('error', (error) => warn(`database connection lost: ${error.message}`));
  const database = new Database(pool);
  try {
    const problems = judge(await database.read(readFacts), loadMigrations());
    for (const problem of problems) warn(`check: ${problem}`);
    if (problems.length) return exit.refusedByCheck;
    await work(database);
    return exit.done;
  } finally {
    await database.close();
  }
}

export type Listen = (database: Database) => Promise<void>;

export async function run(argv: string[], env: Env, output: Output, listen: Listen): Promise<number> {
  const [command, ...rest] = argv;
  if (rest.length > 0 || (command !== 'migrate' && command !== 'check' && command !== 'listen')) {
    output.warn(usage);
    return exit.refusedInput;
  }
  try {
    if (env[insecure] === '1') output.warn(`warning: ${insecure}=1, the database connection is not protected`);
    if (command === 'migrate') return await runMigrate(env, output);
    return await withChecked(env, output, command === 'listen' ? listen : async () => output.say('check passed'));
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError ? exit.refusedInput : exit.failed;
  }
}
