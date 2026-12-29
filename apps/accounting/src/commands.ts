import { parseArgs } from 'node:util';
import pg from 'pg';
import { assistantCommands } from './assistant-commands.ts';
import { bankCommands } from './bank-commands.ts';
import { chartFile, importAccounts } from './books/import-accounts.ts';
import { judgeChartMapping, sayUnread } from './books/own-columns.ts';
import { bookCommands } from './books-commands.ts';
import { setupBooks } from './books/setup.ts';
import { compareCommands } from './compare-commands.ts';
import { codingCommands } from './coding-commands.ts';
import { exit, refuse, type Command, type Host, type Output, type Services, type Values } from './command.ts';
import { documentCommands } from './document-commands.ts';
import { gatewayCommands } from './gateway-commands.ts';
import { heldCommands } from './held-commands.ts';
import { historyCommands } from './history-commands.ts';
import { journalCommands } from './journal-commands.ts';
import { payRunCommands } from './pay-run-commands.ts';
import { judge, readFacts } from './database/check.ts';
import type { Database } from './database/database.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { logged } from './ledger.ts';
import { postingCommands } from './posting-commands.ts';
import { rateCommands } from './rate-commands.ts';
import { repeatCommands } from './repeat-commands.ts';
import { runRestore } from './restore/command.ts';
import { connectionTimeout, databaseSettings, insecure, SettingsError, type Env } from './settings.ts';
import { taxCommands } from './tax-commands.ts';
import { userCommands } from './user-commands.ts';

export { exit, type Host, type Output, type Services };

const commands: Record<string, Command> = {
  check: {
    required: [],
    act: async (_services, _values, { say }) => {
      say('check passed');
      return exit.done;
    },
  },
  serve: {
    required: [],
    act: async ({ database }, _values, _output, host) => {
      await host.serve(database);
      return exit.done;
    },
  },
  listen: {
    required: [],
    act: async ({ database }, _values, _output, host) => {
      await host.listen(database);
      return exit.done;
    },
  },
  setup: {
    required: ['tenant', 'country', 'currency', 'time-zone'],
    optional: ['balance-month', 'name'],
    writes: true,
    ledger: () => true,
    act: async ({ database, ledger }, values, output) => {
      const input = { country: values.country!, currency: values.currency!, timeZone: values['time-zone']!, balanceMonth: values['balance-month'], name: values.name };
      const { createLedger } = logged(ledger!, 'command=setup', output.warn);
      const result = await setupBooks({ database, createLedger }, values.tenant!, input, values.by);
      if ('refused' in result) return refuse(result, output);
      const set = result.created ? 'the books are set up' : 'the books were already set up like this';
      const balance = result.balanceMonth ? `balance date in month ${result.balanceMonth}` : 'no balance date yet';
      output.say(`${set}, with ${balance}`);
      return exit.done;
    },
  },
  'accounts import': {
    required: ['tenant'],
    optional: ['mapping'],
    writes: true,
    act: async ({ database }, values, output, host) => {
      const mapping = values.mapping === undefined ? undefined : judgeChartMapping(values.mapping);
      if (mapping && 'refused' in mapping) return refuse(mapping, output);
      const result = await importAccounts(database, values.tenant!, await host.input(chartFile.maxBytes), {
        by: { operator: values.by ?? 'operator' },
        mapping,
      });
      if ('refused' in result) return refuse(result, output);
      sayUnread(result, output);
      output.say(`accounts: ${result.added} added, ${result.renamed} renamed, ${result.unchanged} unchanged`);
      return exit.done;
    },
  },
  ...bookCommands,
  ...postingCommands,
  ...bankCommands,
  ...codingCommands,
  ...compareCommands,
  ...documentCommands,
  ...gatewayCommands,
  ...heldCommands,
  ...historyCommands,
  ...journalCommands,
  ...payRunCommands,
  ...rateCommands,
  ...repeatCommands,
  ...taxCommands,
  ...userCommands,
  ...assistantCommands,
};

const usage = `usage: accounting migrate | check | serve | listen
       accounting setup --tenant T --country NZ --currency NZD --time-zone Pacific/Auckland [--balance-month M] [--name NAME] [--by NAME]
       accounting books balance-date --tenant T [--from D --month M] [--by NAME]
       accounting books name --tenant T [--name NAME] [--by NAME]
       accounting books ledger-check --tenant T
       accounting books settled-check --tenant T
       accounting books export --tenant T --out FILE [--without-ledger] [--by NAME]
       accounting books restore --tenant T --from FILE [--dry-run] [--by NAME]
       accounting accounts import --tenant T [--mapping JSON] [--by NAME] < chart.csv
       accounting opening-balances --tenant T --date D [--mapping JSON] [--book [--difference=X]] [--by NAME] < balances.csv
       accounting opening add --tenant T [--book [--difference=X]] [--by NAME] < balances.csv
       accounting reverse --tenant T --posting KEY [--book] [--book-on DAY] [--by NAME]
       accounting journal book --tenant T [--book] [--book-on DAY] [--by NAME] < journal.json
       accounting bank add --tenant T --account CODE --label L [--currency C] [--first-date D] [--kind call|term] [--can-owe] [--by NAME] < mapping.json
       accounting bank mapping --tenant T --account CODE [--by NAME] < mapping.json
       accounting bank owing --tenant T --account CODE [--off] [--by NAME]
       accounting bank feed --tenant T --account CODE --sub S | --unbind [--by NAME]
       accounting bank list --tenant T
       accounting bank import --tenant T --account CODE [--save] [--add ROWS] [--by NAME] < statement.csv
       accounting bank lines --tenant T --account CODE
       accounting bank remove-upload --tenant T --upload ID [--by NAME]
       accounting bank exclude --tenant T --line ID --reason R [--by NAME]
       accounting bank include --tenant T --line ID [--by NAME]
       accounting bank code --tenant T --line ID [--contact NAME] [--book] [--book-on DAY] [--by NAME] < parts.json
       accounting bank convert --tenant T --line ID --with ID [--apart] [--book] [--book-on DAY] [--by NAME]
       accounting bank undo --tenant T --line ID [--book] [--book-on DAY] [--by NAME]
       accounting open-items import --tenant T [--mapping JSON] [--book] [--by NAME] < items.csv
       accounting open-items gst --tenant T [--book [--difference=X] --from CODE] [--by NAME]
       accounting open-items list --tenant T
       accounting open-items remove --tenant T --document ID [--by NAME]
       accounting open-items supply-info --tenant T --document ID --held-on D [--by NAME]
       accounting accounts role --tenant T --code CODE --role tax|tax_pending|tax_rounding|receivable|payable|gateway_clearing|sales|fx_clearing|fx_result|money_held [--by NAME]
       accounting gateways set --tenant T --gateway G --currency C --code CODE [--by NAME]
       accounting gateways list --tenant T [--history]
       accounting payroll-accounts set --tenant T --role R --code CODE [--by NAME]
       accounting payroll-accounts list --tenant T
       accounting pay-runs list --tenant T
       accounting held list --tenant T
       accounting held release --tenant T --invoice ID --content HASH --note TEXT [--book-on DAY] [--by NAME]
       accounting held dismiss --tenant T --invoice ID --content HASH --note TEXT [--by NAME]
       accounting tax set --tenant T --from D --basis payments --filing-months N --cycle-end M [--by NAME]
       accounting tax show --tenant T
       accounting tax mark-external --tenant T --period D [--by NAME]
       accounting tax post-rounding --tenant T --period D [--book-on DAY] [--by NAME]
       accounting rates import --tenant T [--confirm] [--by NAME] < rates.csv
       accounting rates add --tenant T --currency C --date D --quote Q --rate R --source S [--confirm] [--by NAME]
       accounting rates list --tenant T [--currency C [--date D]]
       accounting fx position --tenant T --date D
       accounting fx check --tenant T --date D
       accounting compare trial-balance --tenant T --date D --mapping JSON < file.csv
       accounting compare gst-return --tenant T --period-end D --boxes 5=N,11=N,15=N
       accounting history import --tenant T --kind tb|gl --year-end D --mapping JSON [--commit] [--by NAME] < file.csv
       accounting history list --tenant T
       accounting history withdraw --tenant T --import ID --reason R [--by NAME]
       accounting bills repeat --tenant T --id ID [--revision N] [--past] [--by NAME] < repeat.json
       accounting bills repeats --tenant T
       accounting bills due --tenant T [--by NAME]
       accounting bills stop --tenant T --repeat ID [--by NAME]
       accounting outbox deliver --tenant T [--by NAME]
       accounting outbox list | verify | check --tenant T
       accounting outbox run --tenant-file F
       accounting users add --tenant T --provider P --name N [--by NAME]
       accounting users code | authenticator | unlink | disable --tenant T --user U [--by NAME]
       accounting users list | reseal --tenant T
       accounting assistants list --tenant T
       accounting assistants withdraw --tenant T --connection ID [--by NAME]`;

type Arguments = Pick<Command, 'required' | 'optional' | 'flags' | 'writes'>;

const outside: Record<string, Arguments> = {
  migrate: { required: [] },
  'books restore': { required: ['tenant', 'from'], flags: ['dry-run'], writes: true },
};

function parse(argv: string[]): { name: string; values: Values } | undefined {
  const words = [commands, outside].some((table) => Object.keys(table).some((name) => name.startsWith(`${argv[0]} `))) ? 2 : 1;
  const name = argv.slice(0, words).join(' ');
  const command: Arguments | undefined =
    Object.hasOwn(outside, name) ? outside[name] : Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) return undefined;
  const { required, optional = [], flags = [], writes } = command;
  const texts = [...required, ...optional, ...(writes ? ['by'] : [])];
  try {
    const options = Object.fromEntries([
      ...texts.map((option) => [option, { type: 'string' as const }]),
      ...flags.map((flag) => [flag, { type: 'boolean' as const }]),
    ]);
    const { values } = parseArgs({ args: argv.slice(words), options, strict: true, allowPositionals: false });
    const { by } = values as { by?: string };
    if (by !== undefined && !/^\P{Cc}{1,100}$/u.test(by)) return undefined;
    const given = Object.fromEntries(Object.entries(values).map(([option, value]) => [option, String(value)]));
    return required.every((option) => given[option] !== undefined) ? { name, values: given } : undefined;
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
    if (parsed.name === 'books restore') return await runRestore(parsed.values, env, output);
    const command = commands[parsed.name];
    const services = await host.open({ ledger: command.ledger?.(parsed.values) === true });
    try {
      const checked = await runCheck(services.database, output);
      return checked === exit.done ? await command.act(services, parsed.values, output, host, env) : checked;
    } finally {
      services.ledger?.close();
      await services.database.close();
    }
  } catch (error) {
    output.warn((error as Error).message);
    return error instanceof SettingsError ? exit.refusedInput : exit.failed;
  }
}
