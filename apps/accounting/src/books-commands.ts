import { dirname } from 'node:path';
import { writeNewFile } from '../../../libs/database/src/export/new-file.ts';
import { listBalanceDates, setBalanceDate } from './books/balance-date.ts';
import { booksName, setBooksName } from './books/name.ts';
import { exit, refuse, type Command } from './command.ts';
import { earliest } from './dates.ts';
import { logged } from './ledger.ts';
import { refused, type Refused } from './refusal.ts';
import { noteExport, snapshot } from './reports/everything.ts';
import { ledgerJournal } from './reports/journal-walk.ts';
import { settledCheck } from './reports/settled.ts';

const balanceDate: Command = {
  required: ['tenant'],
  optional: ['from', 'month'],
  writes: true,
  act: async ({ database }, { tenant, from, month, by }, output) => {
    if (from === undefined && month === undefined) {
      for (const { startsOn, balanceMonth } of await listBalanceDates(database, tenant!)) {
        output.say(`${startsOn === earliest ? 'from the start' : `from ${startsOn}`}: balance date in month ${balanceMonth}`);
      }
      return exit.done;
    }
    const given = { from: from ?? '', month: month ?? '' };
    const result = await setBalanceDate(database, tenant!, given, { by: by ?? 'operator', now: new Date() });
    if ('refused' in result) return refuse(result, output);
    output.say(result.changed ? 'the balance date is stored' : 'the balance date was already stored like this');
    if (result.unfit) {
      const { from: since, settingFrom, why } = result.unfit;
      output.say(`the tax setting from ${settingFrom} no longer fits: ${why}`);
      output.say(`tax is refused from ${since} until tax set gives a setting that fits`);
    }
    return exit.done;
  },
};

const businessName: Command = {
  required: ['tenant'],
  optional: ['name'],
  writes: true,
  act: async ({ database }, { tenant, name, by }, output) => {
    if (name === undefined) {
      const found = await booksName(database, tenant!);
      if ('refused' in found) return refuse(found, output);
      output.say(found.name ?? 'the books have no name yet');
      return exit.done;
    }
    const result = await setBooksName(database, tenant!, name, { by: { operator: by ?? 'operator' }, now: new Date() });
    if ('refused' in result) return refuse(result, output);
    output.say(result.changed ? 'the name is stored' : 'the name was already stored like this');
    return exit.done;
  },
};

const settled: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say, warn }) => {
    const found = await settledCheck(database, tenant!);
    for (const { id, marked, day } of found) warn(`document ${id} is marked ${marked ?? 'open'} and adds up to ${day ?? 'open'}`);
    if (found.length) return exit.failed;
    say('every document is marked as its payments add up');
    return exit.done;
  },
};

export function mayNotWrite(error: unknown, out: string, user: number): Refused {
  if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code!)) throw error;
  const folder = dirname(out);
  const message =
    `user ${user} may not write in the folder ${folder}. To give that user the folder: chown ${user} ${folder}\n` +
    `in a container, ${folder} is a folder of the server mounted there: run chown ${user} on that one, on the server`;
  return refused({ code: 'folder_not_writable', message });
}

const exportAll: Command = {
  required: ['tenant', 'out'],
  flags: ['without-ledger'],
  writes: true,
  ledger: (values) => !values['without-ledger'],
  act: async ({ database, ledger }, { tenant, out, by }, output, host, env) => {
    const found = await booksName(database, tenant!);
    if ('refused' in found) return refuse(found, output);
    const unread = (error: Error): never => {
      throw new Error(`the journal cannot be read: ${error.message}. --without-ledger writes the export without it`, { cause: error });
    };
    const read =
      ledger && (await ledgerJournal(database, logged(ledger, 'command=books-export', output.warn), tenant!).catch(unread));
    const journal = read && { lines: read.lines, unchanged: () => read.unchanged().catch(unread) };
    const began = new Date();
    const stop = host.stopSignal();
    const written = await snapshot(database, tenant!, began, (chunks) => {
      async function* noted() {
        await noteExport(database, tenant!, by ?? 'operator', began);
        yield* chunks;
      }
      return writeNewFile(out!, noted(), stop).catch((error) => mayNotWrite(error, out!, process.geteuid!()));
    }, { journal, commit: env.ACCOUNTING_COMMIT });
    if (typeof written === 'object') return refuse(written, output);
    if (written === 'exists') {
      return refuse(refused({ code: 'file_exists', message: `${out} already exists, and is not overwritten` }), output);
    }
    output.say(`written to ${out}: it holds everything the business owns, unencrypted`);
    return exit.done;
  },
};

export const bookCommands: Record<string, Command> = {
  'books balance-date': balanceDate,
  'books name': businessName,
  'books settled-check': settled,
  'books export': exportAll,
};
