import { addBankAccount, bankAccounts, changeMapping, setCanOwe, type BankAccount } from './bank/accounts.ts';
import { bindFeed } from './bank/feed-import.ts';
import { decideHeld } from './bank/held.ts';
import { importStatement, markLine, removeUpload, storedLines, type Sorted } from './bank/lines.ts';
import { judgeMapping, mappingBytes } from './bank/mapping.ts';
import { feedNotes, feedState } from './bank/shown.ts';
import { readStatement, type Statement } from './bank/statement.ts';
import { exit, refuse, type Command, type Output } from './command.ts';
import type { Database } from './database/database.ts';
import { today } from './dates.ts';
import { formatAmount } from './money.ts';
import { refused, type Refused } from './refusal.ts';
import { bankFileBytes } from './settings.ts';

async function named(database: Database, tenant: string, code: string): Promise<BankAccount | Refused> {
  const [account] = await bankAccounts(database, tenant, code);
  return account ?? refused({ code: 'no_bank_account', message: 'no bank account has this account code' });
}

const add: Command = {
  required: ['tenant', 'account', 'label'],
  optional: ['currency', 'first-date', 'kind'],
  flags: ['can-owe'],
  writes: true,
  act: async ({ database }, values, output, host) => {
    const mapping = judgeMapping(await host.input(mappingBytes));
    if ('refused' in mapping) return refuse(mapping, output);
    const result = await addBankAccount(database, values.tenant!, {
      code: values.account!,
      label: values.label!,
      currency: values.currency,
      firstDate: values['first-date'],
      kind: values.kind,
      mapping,
      canOwe: values['can-owe'] === 'true',
    }, { operator: values.by ?? 'operator' });
    if ('refused' in result) return refuse(result, output);
    output.say(`the bank account is added: lines from ${result.firstDate}`);
    return exit.done;
  },
};

const mapping: Command = {
  required: ['tenant', 'account'],
  writes: true,
  act: async ({ database }, { tenant, account, by }, output, host) => {
    const given = judgeMapping(await host.input(mappingBytes));
    if ('refused' in given) return refuse(given, output);
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    await changeMapping(database, tenant!, found.id, given, { operator: by ?? 'operator' });
    output.say('the mapping is changed');
    return exit.done;
  },
};

const owing: Command = {
  required: ['tenant', 'account'],
  flags: ['off'],
  writes: true,
  act: async ({ database }, { tenant, account, off, by }, output) => {
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    const problem = await setCanOwe(database, tenant!, found.id, off === undefined, { operator: by ?? 'operator' });
    if (problem) return refuse(problem, output);
    output.say(off === undefined ? 'the account can owe money' : 'the account is no longer marked as one that can owe money');
    return exit.done;
  },
};

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const accounts = await bankAccounts(database, tenant!);
    for (const { code, currency, firstDate, kind, label, canOwe } of accounts) {
      say([code, currency, `from ${firstDate}`, kind ?? '-', label, ...(canOwe ? ['(can owe money)'] : [])].join(' '));
    }
    if (!accounts.length) say('there are no bank accounts');
    return exit.done;
  },
};

const feed: Command = {
  required: ['tenant', 'account'],
  optional: ['sub'],
  flags: ['unbind'],
  writes: true,
  act: async ({ database }, { tenant, account, sub, unbind, by }, output) => {
    if ((sub === undefined) === (unbind === undefined) || (sub !== undefined && !/^[\x21-\x7e]{1,128}$/.test(sub))) {
      return refuse(refused({ code: 'bad_feed', message: 'give --sub with the name of the feed at the core, or --unbind' }), output);
    }
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    const problem = await bindFeed(database, tenant!, found.id, sub ?? null, by ?? 'operator');
    if (problem) return refuse(problem, output);
    output.say(sub === undefined ? 'no feed is bound to the bank account' : `the feed is bound to bank account ${found.id}`);
    return exit.done;
  },
};

const shown = { new: 'new', known: 'known', possible: 'possible duplicate', stored: 'stored from this file' };

function show({ zero, early }: Statement, lines: Sorted[], currency: string, output: Output) {
  for (const { row, date, amount, description, verdict } of lines) {
    output.say(`row ${row}: ${shown[verdict]}: ${date} ${formatAmount(amount, currency)} ${currency} ${description}`);
  }
  output.say(`lines: ${lines.length}; left out: ${zero} of zero, ${early} before the first date`);
}

const importFile: Command = {
  required: ['tenant', 'account'],
  optional: ['add'],
  flags: ['save'],
  writes: true,
  act: async ({ database }, { tenant, account, add, save, by }, output, host, env) => {
    if (add !== undefined && !/^\d+(,\d+)*$/.test(add)) {
      return refuse(refused({ code: 'bad_add', message: '--add takes row numbers separated by commas' }), output);
    }
    const maxBytes = bankFileBytes(env);
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    const { currency, firstDate, timeZone, mapping } = found;
    const options = { currency, firstDate, maxBytes, today: today(timeZone, new Date()) };
    const file = await host.input(maxBytes);
    const statement = readStatement(file, mapping, options);
    if ('refused' in statement) return refuse(statement, output);
    const result = await importStatement(database, tenant!, found, {
      file,
      lines: statement.lines,
      add: add?.split(',').map(Number) ?? [],
      save: save !== undefined,
      by: { operator: by ?? 'operator' },
    });
    if ('refused' in result) return refuse(result, output);
    show(statement, result.lines, currency, output);
    const count = result.lines.filter((line) => line.chosen).length;
    if (result.upload) output.say(`stored: ${count} lines, as upload ${result.upload}`);
    else output.say(save ? 'there is nothing to store' : `nothing is written; --save stores ${count} lines`);
    return exit.done;
  },
};

const lines: Command = {
  required: ['tenant', 'account'],
  act: async ({ database }, { tenant, account }, output) => {
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    const stored = await storedLines(database, tenant!, found.id);
    for (const line of stored) {
      const { id, upload, date, amount, description, excluded, coded } = line;
      const mark = [
        line.held && 'held',
        line.gone && 'gone at the bank',
        excluded !== null && `excluded: ${excluded}`,
        coded !== null && `coded: ${coded}`,
        line.changed && 'changed at the bank',
        line.late && 'dated before money already taken out',
      ].flatMap((text) => (text ? [` [${text}]`] : [])).join('');
      output.say(`${id} upload ${upload}: ${date} ${formatAmount(amount, found.currency)} ${description}${mark}`);
    }
    if (!stored.length) output.say('there are no lines');
    const state = await feedState(database, tenant!, found.id);
    for (const note of feedNotes(state, stored, found.currency, new Date())) output.say(note);
    return exit.done;
  },
};

const remove: Command = {
  required: ['tenant', 'upload'],
  writes: true,
  act: async ({ database }, { tenant, upload, by }, output) => {
    const removed = await removeUpload(database, tenant!, upload!, { operator: by ?? 'operator' });
    if (typeof removed !== 'number') return refuse(removed, output);
    output.say(`the upload is removed, with its ${removed} lines`);
    return exit.done;
  },
};

function mark(required: string[], done: string): Command {
  return {
    required,
    writes: true,
    act: async ({ database }, { tenant, line, reason, by }, output) => {
      const problem = await markLine(database, tenant!, line!, reason ?? null, { operator: by ?? 'operator' });
      if (problem) return refuse(problem, output);
      output.say(done);
      return exit.done;
    },
  };
}

function decide(required: string[], done: string): Command {
  return {
    required,
    writes: true,
    act: async ({ database }, { tenant, line, as, by }, output) => {
      const problem = await decideHeld(database, tenant!, line!, as ?? null, { operator: by ?? 'operator' });
      if (problem) return refuse(problem, output);
      output.say(done);
      return exit.done;
    },
  };
}

export const bankCommands: Record<string, Command> = {
  'bank add': add,
  'bank mapping': mapping,
  'bank owing': owing,
  'bank feed': feed,
  'bank list': list,
  'bank import': importFile,
  'bank lines': lines,
  'bank remove-upload': remove,
  'bank exclude': mark(['tenant', 'line', 'reason'], 'the line is excluded'),
  'bank include': mark(['tenant', 'line'], 'the line is included'),
  'bank same': decide(['tenant', 'line', 'as'], 'the two are one line'),
  'bank different': decide(['tenant', 'line'], 'the line counts'),
};
