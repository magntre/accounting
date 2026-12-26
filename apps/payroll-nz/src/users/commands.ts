import type { Database } from '../../../../libs/database/src/database.ts';
import { SettingsError, type Env } from '../../../../libs/database/src/settings.ts';
import type { Refused } from '../../../../libs/signin/src/refused.ts';
import { providerNames } from '../../../../libs/signin/src/settings.ts';
import { isRole, roles } from '../access/permissions.ts';
import { exit, type Command, type Output, type Values } from '../command.ts';
import { addUser, disableUser, issueCode, listUsers, unlinkUser, type Issued, type Operator } from './users.ts';

export function codeMinutes(env: Env): number {
  const text = env.PAYROLL_NZ_LINK_CODE_MINUTES || '30';
  if (!/^[1-9]\d{0,3}$/.test(text) || Number(text) > 1440) {
    throw new SettingsError('PAYROLL_NZ_LINK_CODE_MINUTES must be a number of minutes from 1 to 1440');
  }
  return Number(text);
}

function operator(database: Database, { tenant, by }: Values): Operator {
  return { database, tenant: tenant!, by: by!, now: new Date() };
}

function refuse({ refused }: Refused, { warn }: Output): number {
  for (const { message } of refused) warn(message);
  return exit.refusedInput;
}

function hand({ user, code, expires }: Issued, { say }: Output): number {
  say(`user: ${user}`);
  say(`code: ${code} (works once, until ${expires.toISOString()})`);
  return exit.done;
}

export function named(by: string, { warn }: Output): boolean {
  if (/^[^\p{Cc}]{1,100}$/u.test(by)) return true;
  warn('say who is doing this, in at most 100 characters');
  return false;
}

const add: Command = {
  options: ['tenant', 'by', 'provider', 'name', 'role'],
  act: async (database, values, output, env) => {
    const { name, provider, role } = values as { name: string; provider: string; role: string };
    if (!named(values.by!, output)) return exit.refusedInput;
    if (!isRole(role)) {
      output.warn(`the role is one of ${roles.join(', ')}`);
      return exit.refusedInput;
    }
    const names = providerNames(env, 'PAYROLL_NZ');
    if (names.length && !names.includes(provider)) {
      output.warn(`the provider must be one of ${names.join(', ')}`);
      return exit.refusedInput;
    }
    const result = await addUser(operator(database, values), { name, provider, role, minutes: codeMinutes(env) });
    return 'refused' in result ? refuse(result, output) : hand(result, output);
  },
};

const code: Command = {
  options: ['tenant', 'by', 'user'],
  act: async (database, values, output, env) => {
    if (!named(values.by!, output)) return exit.refusedInput;
    const result = await issueCode(operator(database, values), values.user!, codeMinutes(env));
    return 'refused' in result ? refuse(result, output) : hand(result, output);
  },
};

function change(work: typeof unlinkUser, done: string): Command {
  return {
    options: ['tenant', 'by', 'user'],
    act: async (database, values, output) => {
      if (!named(values.by!, output)) return exit.refusedInput;
      const result = await work(operator(database, values), values.user!);
      if (result) return refuse(result, output);
      output.say(done);
      return exit.done;
    },
  };
}

const list: Command = {
  options: ['tenant'],
  act: async (database, { tenant }, { say }) => {
    const users = await listUsers(database, tenant!);
    for (const { id, name, role, state, provider, email } of users) {
      say([id, state, role, provider, email ?? '-', name].join(' '));
    }
    if (!users.length) say('there are no users');
    return exit.done;
  },
};

export const userCommands: Record<string, Command> = {
  'users add': add,
  'users code': code,
  'users list': list,
  'users unlink': change(unlinkUser, 'the user is unlinked and signed out'),
  'users disable': change(disableUser, 'the user is disabled and signed out'),
};
