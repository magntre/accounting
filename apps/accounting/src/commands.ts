import { parseArgs } from 'node:util';
import pg from 'pg';
import { chartFile, importAccounts } from './books/import-accounts.ts';
import { setupBooks } from './books/setup.ts';
import { judge, readFacts } from './database/check.ts';
import type { Database } from './database/database.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { logged, type Ledger } from './ledger.ts';
import { describe, type Refused } from './refusal.ts';
import { connectionTimeout, databaseSettings, insecure, SettingsError, type Env } from './settings.ts';

export const exit = { done: 0, failed: 1, refusedInput: 2, refusedByCheck: 3 } as const;

export type Output = { say: (line: string) => void; warn: (line: string) => void };
export type Services = { database: Database; ledger?: Ledger };
export type Host = {
  open: (needs: { ledger: boolean }) => Promise<Services>;
  input: (maxBytes: number) => Promise<Uint8Array>;
};

type Values = Record<string, string | undefined>;
type Command = {
  options: string[];
  ledger?: boolean;
  act: (services: Services, values: Values, output: Output, host: Host) => Promise<number>;
};

const commands: Record<string, Command> = {
  check: {
    options: [],
    act: async (_services, _values, { say }) => {
      say('check passed');
      return exit.done;
    },
  },
  setup: {
    options: ['tenant', 'country', 'currency', 'time-zone'],
    ledger: true,
    act: async ({ database, ledger }, values, output) => {
      const input = { country: values.country!, currency: values.currency!, timeZone: values['time-zone']! };
      const { createLedger } = logged(ledger!, 'command=setup', output.warn);
      const result = await setupBooks({ database, createLedger }, values.tenant!, input);
      if ('refused' in result) return refuse(result, output);
      output.say(result.created ? 'the books are set up' : 'the books were already set up like this');
      return exit.done;
    },
  },
  'accounts import': {
    options: ['tenant'],
    act: async ({ database }, values, output, host) => {
      const result = await importAccounts(database, values.tenant!, await host.input(chartFile.maxBytes));
      if ('refused' in result) return refuse(result, output);
      output.say(`accounts: ${result.added} added, ${result.renamed} renamed, ${result.unchanged} unchanged`);
      return exit.done;
    },
  },
};

const usage = `usage: accounting migrate | check
       accounting setup --tenant T --country NZ --currency NZD --time-zone Pacific/Auckland [--by NAME]
       accounting accounts import --tenant T [--by NAME] < chart.csv`;

function refuse({ refused, more }: Refused, { warn }: Output): number {
  for (const problem of refused) warn(describe(problem));
  if (more) warn(`and ${more} more`);
  return exit.refusedInput;
}

function parse(argv: string[]): { name: string; values: Values } | undefined {
  const words = argv[0] === 'accounts' ? 2 : 1;
  const name = argv.slice(0, words).join(' ');
  const wanted = name === 'migrate' ? [] : commands[name]?.options;
  if (!wanted) return undefined;
  const writes = wanted.length ? ['by'] : [];
  try {
    const options = Object.fromEntries([...wanted, ...writes].map((option) => [option, { type: 'string' as const }]));
    const { values } = parseArgs({ args: argv.slice(words), options, strict: true, allowPositionals: false });
    const by = values.by as string | undefined;
    if (by !== undefined && !/^\P{Cc}{1,100}$/u.test(by)) return undefined;
    return wanted.every((option) => values[option] !== undefined) ? { name, values: values as Values } : undefined;
  } catch {
    return undefined;
  }
}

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

export async function run(argv: string[], env: Env, output: Output, host: Host): Promise<number> {
  const parsed = parse(argv);
  if (!parsed) {
    output.warn(usage);
    return exit.refusedInput;
  }
  try {
    if (env[insecure] === '1') output.warn(`warning: ${insecure}=1, the database connection is not protected`);
    if (parsed.name === 'migrate') return await runMigrate(env, output);
    const command = commands[parsed.name];
    const services = await host.open({ ledger: command.ledger === true });
    try {
      const checked = await runCheck(services.database, output);
      return checked === exit.done ? await command.act(services, parsed.values, output, host) : checked;
    } finally {
      services.ledger?.close();
      await services.database.close();
    }
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError ? exit.refusedInput : exit.failed;
  }
}
