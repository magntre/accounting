import { addBankAccount, bankAccounts, changeMapping, type BankAccount } from './bank/accounts.ts';
import { judgeMapping, mappingBytes } from './bank/mapping.ts';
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
  optional: ['first-date', 'kind'],
  writes: true,
  act: async ({ database }, values, output, host) => {
    const mapping = judgeMapping(await host.input(mappingBytes));
    if ('refused' in mapping) return refuse(mapping, output);
    const result = await addBankAccount(database, values.tenant!, {
      code: values.account!,
      label: values.label!,
      firstDate: values['first-date'],
      kind: values.kind,
      mapping,
    });
    if ('refused' in result) return refuse(result, output);
    output.say(`the bank account is added: lines from ${result.firstDate}`);
    return exit.done;
  },
};

const mapping: Command = {
  required: ['tenant', 'account'],
  writes: true,
  act: async ({ database }, { tenant, account }, output, host) => {
    const given = judgeMapping(await host.input(mappingBytes));
    if ('refused' in given) return refuse(given, output);
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    await changeMapping(database, tenant!, found.id, given);
    output.say('the mapping is changed');
    return exit.done;
  },
};

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const accounts = await bankAccounts(database, tenant!);
    for (const { code, currency, firstDate, kind, label } of accounts) {
      say([code, currency, `from ${firstDate}`, kind ?? '-', label].join(' '));
    }
    if (!accounts.length) say('there are no bank accounts');
    return exit.done;
  },
};

function show({ lines, zero, early }: Statement, currency: string, output: Output) {
  for (const { row, date, amount, description } of lines) {
    output.say(`row ${row}: ${date} ${formatAmount(amount, currency)} ${currency} ${description}`);
  }
  output.say(`lines: ${lines.length}; left out: ${zero} of zero, ${early} before the first date`);
}

const importStatement: Command = {
  required: ['tenant', 'account'],
  act: async ({ database }, { tenant, account }, output, host, env) => {
    const maxBytes = bankFileBytes(env);
    const found = await named(database, tenant!, account!);
    if ('refused' in found) return refuse(found, output);
    const { currency, firstDate, timeZone, mapping } = found;
    const options = { currency, firstDate, maxBytes, today: today(timeZone, new Date()) };
    const statement = readStatement(await host.input(maxBytes), mapping, options);
    if ('refused' in statement) return refuse(statement, output);
    show(statement, currency, output);
    output.say('nothing is written');
    return exit.done;
  },
};

export const bankCommands: Record<string, Command> = {
  'bank add': add,
  'bank mapping': mapping,
  'bank list': list,
  'bank import': importStatement,
};
