import { exit, refuse, type Command, type Output, type Values } from './command.ts';
import type { Database } from './database/database.ts';
import { refused } from './refusal.ts';
import { SettingsError, type Env } from './settings.ts';
import { authenticatorKeys } from './web/settings.ts';
import { providerNames } from '../../../libs/signin/src/settings.ts';
import { addUser, disableUser, issueCode, issueEnrolmentCode, listUsers, resealAuthenticators, unlinkUser, type Issued, type Operator } from './users/users.ts';

export function codeMinutes(env: Env): number {
  const text = env.ACCOUNTING_LINK_CODE_MINUTES || '30';
  if (!/^[1-9]\d{0,3}$/.test(text) || Number(text) > 1440) {
    throw new SettingsError('ACCOUNTING_LINK_CODE_MINUTES must be a number of minutes from 1 to 1440');
  }
  return Number(text);
}

function operator(database: Database, { tenant, by }: Values): Operator {
  return { database, tenant: tenant!, by: by ?? 'operator', now: new Date() };
}

function hand({ user, code, expires }: Issued, { say }: Output): number {
  say(`user: ${user}`);
  say(`code: ${code} (works once, until ${expires.toISOString()})`);
  return exit.done;
}

const add: Command = {
  required: ['tenant', 'provider', 'name'],
  writes: true,
  act: async ({ database }, values, output, _host, env) => {
    const input = { name: values.name!, provider: values.provider!, minutes: codeMinutes(env) };
    const names = providerNames(env, 'ACCOUNTING');
    if (names.length && !names.includes(input.provider)) {
      return refuse(refused({ code: 'bad_provider', message: `the provider must be one of ${names.join(', ')}` }), output);
    }
    const result = await addUser(operator(database, values), input);
    return 'refused' in result ? refuse(result, output) : hand(result, output);
  },
};

const code: Command = {
  required: ['tenant', 'user'],
  writes: true,
  act: async ({ database }, values, output, _host, env) => {
    const result = await issueCode(operator(database, values), values.user!, codeMinutes(env));
    return 'refused' in result ? refuse(result, output) : hand(result, output);
  },
};

const authenticator: Command = {
  required: ['tenant', 'user'],
  writes: true,
  act: async ({ database }, values, output) => {
    const result = await issueEnrolmentCode(operator(database, values), values.user!);
    return 'refused' in result ? refuse(result, output) : hand(result, output);
  },
};

const reseal: Command = {
  required: ['tenant'],
  writes: true,
  act: async ({ database }, values, { say }, _host, env) => {
    const keys = authenticatorKeys(env);
    if (!keys) throw new SettingsError('ACCOUNTING_AUTHENTICATOR_KEY_FILE is needed to reseal');
    const count = await resealAuthenticators(keys, operator(database, values));
    say(`resealed ${count}; every authenticator secret of this tenant is under the key ${keys[0].id}`);
    return exit.done;
  },
};

function change(work: typeof unlinkUser, done: string): Command {
  return {
    required: ['tenant', 'user'],
    writes: true,
    act: async ({ database }, values, output) => {
      const result = await work(operator(database, values), values.user!);
      if (result) return refuse(result, output);
      output.say(done);
      return exit.done;
    },
  };
}

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const users = await listUsers(database, tenant!);
    for (const { id, name, state, provider, email } of users) {
      say([id, state, provider, email ?? '-', name].join(' '));
    }
    if (!users.length) say('there are no users');
    return exit.done;
  },
};

export const userCommands: Record<string, Command> = {
  'users add': add,
  'users code': code,
  'users list': list,
  'users authenticator': authenticator,
  'users reseal': reseal,
  'users unlink': change(unlinkUser, 'the user is unlinked and signed out'),
  'users disable': change(disableUser, 'the user is disabled and signed out'),
};
