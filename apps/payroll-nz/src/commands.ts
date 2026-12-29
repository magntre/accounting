import { parseArgs } from 'node:util';
import pg from 'pg';
import { readFacts } from '../../../libs/database/src/check.ts';
import { Database } from '../../../libs/database/src/database.ts';
import { connectionTimeout, SettingsError, type Env } from '../../../libs/database/src/settings.ts';
import { exit, type Command, type Output, type Values } from './command.ts';
import { judge } from './database/check.ts';
import { importDeclarations, listDeclarations } from './declarations/store.ts';
import { importEmployees, listEmployees } from './employees/store.ts';
import { importEmployments, listEmployments } from './employments/store.ts';
import { exportCommand, restoreCommand } from './export/command.ts';
import { history } from './history/store.ts';
import { importOpeningDays, listOpeningDays } from './opening-days/store.ts';
import { importOpeningLeave, listOpeningLeave } from './opening-leave/store.ts';
import { importOpeningPay, listOpeningPay } from './opening-pay/store.ts';
import { importTerms, listTerms } from './terms/store.ts';
import { UnreadableInput } from './input.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { journalCommands } from './journal/commands.ts';
import { userCommands } from './users/commands.ts';
import { serveWeb } from './web/serve.ts';
import { insecure, migratorSettings, serverSettings } from './settings.ts';
import { setup } from './setup.ts';


const commands: Record<string, Command> = {
  ...userCommands,
  ...journalCommands,
  export: exportCommand,
  restore: restoreCommand,
  check: {
    options: [],
    act: async (_database, _values, { say }) => {
      say('check passed');
      return exit.done;
    },
  },
  serve: {
    options: [],
    act: async (database, _values, output, env) => {
      await serveWeb(database, env, output);
      return exit.done;
    },
  },
  setup: {
    options: ['tenant', 'time-zone'],
    optional: ['name'],
    act: async (database, values, { say, warn }) => {
      const result = await setup(database, values.tenant!, values['time-zone']!, values.name);
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      if (result.created) say('the employer is set up');
      else say(result.renamed ? 'the employer’s name is changed' : 'the employer was already set up like this');
      return exit.done;
    },
  },
  'employees import': {
    options: ['tenant', 'by'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importEmployees(database, values.tenant!, values.by!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, changed ${result.changed}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'employments import': {
    options: ['tenant', 'by'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importEmployments(database, values.tenant!, values.by!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, ended ${result.ended}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'employments list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listEmployments(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'declarations import': {
    options: ['tenant', 'by'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importDeclarations(database, values.tenant!, values.by!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'declarations list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listDeclarations(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'terms import': {
    options: ['tenant', 'by'],
    optional: ['not-hourly', 'corrections'],
    act: async (database, values, { say, warn, read }) => {
      const asked = values['not-hourly'];
      if (asked !== undefined && asked !== 'include') {
        warn('--not-hourly takes one value: include');
        return exit.refusedInput;
      }
      const corrections = values['corrections'];
      if (corrections !== undefined && corrections !== 'include') {
        warn('--corrections takes one value: include');
        return exit.refusedInput;
      }
      const result = await importTerms(database, values.tenant!, values.by!, await read(), { include: asked === 'include', correct: corrections === 'include', holding: warn });
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      if (result.held) {
        warn('A pay run stops at a person with no terms until you leave them out of it, which you do in each run, and pay them another way. To import these terms all the same, run this again with --not-hourly include.');
      }
      say(`added ${result.added}${result.corrected ? `, corrected ${result.corrected}` : ''}, unchanged ${result.unchanged}${result.held ? `, not imported ${result.held}` : ''}`);
      return exit.done;
    },
  },
  'terms list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listTerms(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'opening-pay import': {
    options: ['tenant', 'by', 'switch-date'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importOpeningPay(database, values.tenant!, values.by!, values['switch-date']!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'opening-pay list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listOpeningPay(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'opening-days import': {
    options: ['tenant', 'by'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importOpeningDays(database, values.tenant!, values.by!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'opening-days list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listOpeningDays(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'opening-leave import': {
    options: ['tenant', 'by'],
    act: async (database, values, { say, warn, read }) => {
      const result = await importOpeningLeave(database, values.tenant!, values.by!, await read());
      if ('refused' in result) {
        for (const problem of result.refused) warn(problem);
        return exit.refusedInput;
      }
      say(`added ${result.added}, unchanged ${result.unchanged}`);
      return exit.done;
    },
  },
  'opening-leave list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listOpeningLeave(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
  'history show': {
    options: ['tenant', 'employee'],
    act: async (database, values, { say, warn }) => {
      const lines = await history(database, values.tenant!, values.employee!);
      if (!lines) {
        warn('the employee has no employment on record');
        return exit.refusedInput;
      }
      for (const line of lines) say(line);
      return exit.done;
    },
  },
  'employees list': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      for (const line of await listEmployees(database, values.tenant!)) say(line);
      return exit.done;
    },
  },
};

const usage = `usage: payroll-nz migrate | check | serve
       payroll-nz setup --tenant T --time-zone Pacific/Auckland [--name NAME]
       payroll-nz employees import --tenant T --by NAME < employees.csv
       payroll-nz employees list --tenant T
       payroll-nz employments import --tenant T --by NAME < employments.csv
       payroll-nz employments list --tenant T
       payroll-nz declarations import --tenant T --by NAME < declarations.csv
       payroll-nz declarations list --tenant T
       payroll-nz terms import --tenant T --by NAME [--not-hourly include] [--corrections include] < terms.csv
       payroll-nz terms list --tenant T
       payroll-nz opening-pay import --tenant T --by NAME --switch-date YYYY-MM-DD < opening-pay.csv
       payroll-nz opening-pay list --tenant T
       payroll-nz opening-days import --tenant T --by NAME < opening-days.csv
       payroll-nz opening-days list --tenant T
       payroll-nz opening-leave import --tenant T --by NAME < opening-leave.csv
       payroll-nz opening-leave list --tenant T
       payroll-nz export --tenant T --by NAME --out FILE
       payroll-nz restore --tenant T --by NAME --in FILE
       payroll-nz history show --tenant T --employee CODE
       payroll-nz journal send --tenant T
       payroll-nz journal run --tenant T
       payroll-nz journal keep --tenant T
       payroll-nz journal again --tenant T --since YYYY-MM-DD
       payroll-nz journal lost --tenant T --run ID
       payroll-nz users add --tenant T --by NAME --provider P --name NAME --role owner|clerk
       payroll-nz users code --tenant T --by NAME --user ID
       payroll-nz users unlink --tenant T --by NAME --user ID
       payroll-nz users disable --tenant T --by NAME --user ID
       payroll-nz users list --tenant T`;

function parse([first = '', ...rest]: string[]): { name: string; values: Values } | undefined {
  const two = `${first} ${rest[0]}`;
  const [name, args] = Object.hasOwn(commands, two) ? [two, rest.slice(1)] : [first, rest];
  const names = name === 'migrate' ? [] : Object.hasOwn(commands, name) ? commands[name]!.options : undefined;
  if (!names) return undefined;
  try {
    const optional = commands[name]?.optional ?? [];
    const options = Object.fromEntries([...names, ...optional].map((option) => [option, { type: 'string' as const }]));
    const { values } = parseArgs({ args, options, strict: true, allowPositionals: false });
    return names.every((option) => values[option] !== undefined) ? { name, values: values as Values } : undefined;
  } catch {
    return undefined;
  }
}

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

async function runChecked(command: Command, values: Values, env: Env, output: Output): Promise<number> {
  const pool = new pg.Pool({ ...serverSettings(env), connectionTimeoutMillis: connectionTimeout });
  pool.on('error', (error) => output.warn(`database connection lost: ${error.message}`));
  const database = new Database(pool);
  try {
    const problems = judge(await database.read(readFacts), loadMigrations());
    for (const problem of problems) output.warn(`check: ${problem}`);
    return problems.length ? exit.refusedByCheck : await command.act(database, values, output, env);
  } finally {
    await database.close();
  }
}

export async function run(argv: string[], env: Env, output: Output): Promise<number> {
  const parsed = parse(argv);
  if (!parsed) {
    output.warn(usage);
    return exit.refusedInput;
  }
  try {
    if (env[insecure] === '1') output.warn(`warning: ${insecure}=1, the database connection is not protected`);
    if (parsed.name === 'migrate') return await runMigrate(env, output);
    return await runChecked(commands[parsed.name]!, parsed.values, env, output);
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError || error instanceof UnreadableInput ? exit.refusedInput : exit.failed;
  }
}
