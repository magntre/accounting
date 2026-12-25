import type { Database } from '../../database/src/database.ts';
import { SettingsError, type Env } from '../../database/src/settings.ts';
import type { Refused } from '../../signin/src/refused.ts';
import { providerNames } from '../../signin/src/settings.ts';
import { addUser, disableUser, issueCode, listUsers, unlinkUser, type Issued, type Operator } from '../../signin/src/users.ts';
import { exit, type Command, type Output, type Values } from './commands.ts';

export function codeMinutes(env: Env, prefix: string): number {
  const setting = `${prefix}_LINK_CODE_MINUTES`;
  const text = env[setting] || '30';
  if (!/^[1-9]\d{0,3}$/.test(text) || Number(text) > 1440) {
    throw new SettingsError(`${setting} must be a number of minutes from 1 to 1440`);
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

function named(act: Command['act']): Command['act'] {
  return async (database, values, output, env) => {
    if (/^[^\p{Cc}]{1,100}$/u.test(values.by!)) return act(database, values, output, env);
    output.warn('say who is doing this, in at most 100 characters');
    return exit.refusedInput;
  };
}

function change(work: typeof unlinkUser, done: string): Command {
  return {
    options: ['tenant', 'by', 'user'],
    act: named(async (database, values, output) => {
      const result = await work(operator(database, values), values.user!);
      if (result) return refuse(result, output);
      output.say(done);
      return exit.done;
    }),
  };
}

export function userCommands(prefix: string): Record<string, Command> {
  return {
    'users add': {
      options: ['tenant', 'by', 'provider', 'name'],
      act: named(async (database, values, output, env) => {
        const [name, provider] = [values.name!, values.provider!];
        const names = providerNames(env, prefix);
        if (names.length && !names.includes(provider)) {
          output.warn(`the provider must be one of ${names.join(', ')}`);
          return exit.refusedInput;
        }
        const minutes = codeMinutes(env, prefix);
        const result = await addUser(operator(database, values), { name, provider, role: 'owner', minutes });
        return 'refused' in result ? refuse(result, output) : hand(result, output);
      }),
    },
    'users code': {
      options: ['tenant', 'by', 'user'],
      act: named(async (database, values, output, env) => {
        const result = await issueCode(operator(database, values), values.user!, codeMinutes(env, prefix));
        return 'refused' in result ? refuse(result, output) : hand(result, output);
      }),
    },
    'users unlink': change(unlinkUser, 'the user is unlinked and signed out'),
    'users disable': change(disableUser, 'the user is disabled and signed out'),
    'users list': {
      options: ['tenant'],
      act: async (database, { tenant }, { say }) => {
        const users = await listUsers(database, tenant!);
        for (const { id, name, state, provider, email } of users) say([id, state, provider, email ?? '-', name].join(' '));
        if (!users.length) say('there are no users');
        return exit.done;
      },
    },
  };
}
