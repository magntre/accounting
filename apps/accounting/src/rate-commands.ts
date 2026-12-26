import { exit, refuse, type Command, type Output } from './command.ts';
import type { Database } from './database/database.ts';
import { judgeRate, rateFile, readRateFile } from './fx/rate-file.ts';
import type { Stored } from './fx/guard.ts';
import { importRates, rateOn, storedRates, type Given } from './fx/rates.ts';
import { rateSettings } from './fx/settings.ts';
import { isDate } from './dates.ts';
import { foreignCurrencies } from './money.ts';
import { refused } from './refusal.ts';
import { fxPositionCsv } from './reports/export.ts';
import { fxCheck, fxCheckLines } from './reports/fx-check.ts';
import { fxPosition } from './reports/fx-position.ts';
import type { Env } from './settings.ts';

type Run = { database: Database; tenant: string; by?: string; confirmed: boolean; env: Env };

async function store({ database, tenant, by, confirmed, env }: Run, given: Given, output: Output): Promise<number> {
  const done = await importRates(database, tenant, given, {
    settings: rateSettings(env),
    by: { operator: by ?? 'operator' },
    now: new Date(),
    confirmed,
  });
  if ('refused' in done) return refuse(done, output);
  output.say(`rates: ${done.added.length} added, ${done.corrected} of them corrections, ${done.unchanged} unchanged`);
  return exit.done;
}

const importFile: Command = {
  required: ['tenant'],
  flags: ['confirm'],
  writes: true,
  act: async ({ database }, { tenant, by, confirm }, output, host, env) => {
    const bytes = await host.input(rateFile.maxBytes);
    const run = { database, tenant: tenant!, by, confirmed: confirm !== undefined, env };
    return store(run, (today) => readRateFile(bytes, today), output);
  },
};

const add: Command = {
  required: ['tenant', 'currency', 'date', 'quote', 'rate', 'source'],
  flags: ['confirm'],
  writes: true,
  act: async ({ database }, { tenant, by, confirm, ...fields }, output, _host, env) => {
    const run = { database, tenant: tenant!, by, confirmed: confirm !== undefined, env };
    return store(
      run,
      (today) => {
        const judged = judgeRate(fields as Record<string, string>, 1, today);
        if (!Array.isArray(judged)) return { rates: [judged] };
        return refused(...judged.map(({ code, message, column }) => ({ code, message, column })));
      },
      output,
    );
  },
};

const shown = ({ date, currency, quote, quoted, source }: Stored) => [date, currency, quote, quoted, source].join(' ');

const list: Command = {
  required: ['tenant'],
  optional: ['currency', 'date'],
  act: async ({ database }, { tenant, currency, date }, output, _host, env) => {
    if (currency !== undefined && !foreignCurrencies.includes(currency)) {
      const message = `--currency is ${foreignCurrencies.join(' or ')}`;
      return refuse(refused({ code: 'currency', message }), output);
    }
    if (date !== undefined && currency === undefined) {
      return refuse(refused({ code: 'no_currency', message: '--date needs --currency' }), output);
    }
    if (date !== undefined && !isDate(date)) {
      return refuse(refused({ code: 'bad_date', message: '--date is a day as YYYY-MM-DD' }), output);
    }
    return database.withTenant(tenant!, async (client) => {
      if (date !== undefined) {
        const used = await rateOn(client, tenant!, currency!, date, rateSettings(env).maxAgeDays);
        if ('refused' in used) return refuse(used, output);
        output.say(shown(used));
        return exit.done;
      }
      const rates = await storedRates(client, tenant!, currency);
      for (const rate of rates) output.say(shown(rate));
      if (!rates.length) output.say('there are no rates');
      return exit.done;
    });
  },
};

const position: Command = {
  required: ['tenant', 'date'],
  act: async ({ database }, { tenant, date }, output, _host, env) => {
    if (!isDate(date!)) return refuse(refused({ code: 'bad_date', message: '--date is a day as YYYY-MM-DD' }), output);
    const found = await fxPosition(database, tenant!, date!, rateSettings(env).maxAgeDays);
    if ('refused' in found) return refuse(found, output);
    output.say(fxPositionCsv(found).trimEnd());
    return exit.done;
  },
};

const check: Command = {
  required: ['tenant', 'date'],
  ledger: () => true,
  act: async ({ database, ledger }, { tenant, date }, output) => {
    if (!isDate(date!)) return refuse(refused({ code: 'bad_date', message: '--date is a day as YYYY-MM-DD' }), output);
    const found = await fxCheck(database, ledger!, tenant!, date!);
    if ('refused' in found) return refuse(found, output);
    for (const line of fxCheckLines(found)) output.say(line);
    return found.mismatches.length ? exit.differs : exit.done;
  },
};

export const rateCommands: Record<string, Command> = {
  'rates import': importFile,
  'rates add': add,
  'rates list': list,
  'fx position': position,
  'fx check': check,
};
