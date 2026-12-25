import { parseArgs } from 'node:util';
import pg from 'pg';
import { readFacts, type Facts } from '../../database/src/check.ts';
import { Database } from '../../database/src/database.ts';
import type { Migration } from '../../database/src/migrations.ts';
import { connectionTimeout, SettingsError, type Env } from '../../database/src/settings.ts';
import { userCommands } from './users.ts';
import { servePages, type Listed } from './web/serve.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };
export type Values = Record<string, string>;
export type Command = { options: string[]; act: (database: Database, values: Values, output: Output, env: Env) => Promise<number> };
export type Listen = (database: Database) => Promise<void>;

export type App = {
  name: string;
  prefix: string;
  insecure: string;
  migratorSettings: (env: Env) => pg.ClientConfig;
  serverSettings: (env: Env) => pg.ClientConfig;
  loadMigrations: () => Migration[];
  migrate: (client: pg.Client, files: Migration[], applied: (name: string) => void) => Promise<unknown>;
  judge: (facts: Facts, files: Migration[]) => string[];
  pages: Listed;
};

function usage(name: string, commands: Record<string, Command>): string {
  const lines = Object.entries(commands).map(([command, { options }]) =>
    [name, command, ...options.map((option) => `--${option} ${option.toUpperCase()}`)].join(' '),
  );
  return [`usage: ${name} migrate | check | listen | serve`, ...lines.map((line) => `       ${line}`)].join('\n');
}

function parse(
  [first = '', ...rest]: string[],
  commands: Record<string, Command>,
): { name: string; command?: Command; values: Values } | undefined {
  const two = `${first} ${rest[0]}`;
  const [name, args] = Object.hasOwn(commands, two) ? [two, rest.slice(1)] : [first, rest];
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command && !['migrate', 'check', 'listen', 'serve'].includes(name)) return undefined;
  const names = command?.options ?? [];
  try {
    const options = Object.fromEntries(names.map((option) => [option, { type: 'string' as const }]));
    const { values } = parseArgs({ args, options, strict: true, allowPositionals: false });
    return names.every((option) => values[option] !== undefined) ? { name, command, values: values as Values } : undefined;
  } catch {
    return undefined;
  }
}

async function runMigrate(app: App, env: Env, { say }: Output): Promise<number> {
  const client = new pg.Client({ ...app.migratorSettings(env), connectionTimeoutMillis: connectionTimeout });
  await client.connect();
  try {
    await app.migrate(client, app.loadMigrations(), (name) => say(`applied ${name}`));
    say('the database is up to date');
    return exit.done;
  } finally {
    await client.end();
  }
}

async function withChecked(app: App, env: Env, { warn }: Output, work: (database: Database) => Promise<number>) {
  const pool = new pg.Pool({ ...app.serverSettings(env), connectionTimeoutMillis: connectionTimeout });
  pool.on('error', (error) => warn(`database connection lost: ${error.message}`));
  const database = new Database(pool);
  try {
    const problems = app.judge(await database.read(readFacts), app.loadMigrations());
    for (const problem of problems) warn(`check: ${problem}`);
    return problems.length ? exit.refusedByCheck : await work(database);
  } finally {
    await database.close();
  }
}

export function runner(app: App) {
  const commands = userCommands(app.prefix);
  return async (argv: string[], env: Env, output: Output, listen: Listen): Promise<number> => {
    const parsed = parse(argv, commands);
    if (!parsed) {
      output.warn(usage(app.name, commands));
      return exit.refusedInput;
    }
    const { name, command, values } = parsed;
    try {
      if (env[app.insecure] === '1') output.warn(`warning: ${app.insecure}=1, the database connection is not protected`);
      if (name === 'migrate') return await runMigrate(app, env, output);
      return await withChecked(app, env, output, async (database) => {
        if (command) return command.act(database, values, output, env);
        if (name === 'listen') await listen(database);
        else if (name === 'serve') await servePages(app, database, env, output);
        else output.say('check passed');
        return exit.done;
      });
    } catch (error) {
      output.warn((error as Error).message);
      return error instanceof SettingsError ? exit.refusedInput : exit.failed;
    }
  };
}
