import { exit, refuse, type Command } from './command.ts';
import { payAccounts, setPayAccount } from './pay-runs/accounts.ts';

const set: Command = {
  required: ['tenant', 'role', 'code'],
  writes: true,
  act: async ({ database }, { tenant, role, code, by }, output) => {
    const who = { by: { operator: by ?? 'operator' }, now: new Date() };
    const result = await setPayAccount(database, tenant!, { role: role!, code: code! }, who);
    if ('refused' in result) return refuse(result, output);
    output.say(`${role} ${result.changed ? 'is now' : 'was already'} booked to account ${code}`);
    return exit.done;
  },
};

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, output) => {
    for (const { role, code } of await payAccounts(database, tenant!)) output.say(`${role} ${code ?? 'not set'}`);
    return exit.done;
  },
};

export const payRunCommands: Record<string, Command> = { 'payroll-accounts set': set, 'payroll-accounts list': list };
