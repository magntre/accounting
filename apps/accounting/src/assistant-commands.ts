import { isConnectionId, held, withdraw } from './assistants/connections.ts';
import { exit, refuse, type Command } from './command.ts';
import { refused } from './refusal.ts';

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const connections = await database.withTenant(tenant!, (client) => held(client, tenant!, new Date()));
    for (const { id, client, user, scopes, ends } of connections) {
      say([id, ends.toISOString(), scopes.join(','), client, user].join(' '));
    }
    if (!connections.length) say('there are no connections');
    return exit.done;
  },
};

const end: Command = {
  required: ['tenant', 'connection'],
  writes: true,
  act: async ({ database }, { tenant, connection, by = 'operator' }, output) => {
    const withdrawal = { tenant: tenant!, by: { operator: by }, now: new Date(), why: 'by_operator' as const };
    const ended = isConnectionId(connection!)
      ? await database.withTenant(tenant!, (client) => withdraw(client, withdrawal, { id: connection }))
      : 0;
    if (!ended) return refuse(refused({ code: 'no_connection', message: 'there is no such connection' }), output);
    output.say('the connection is withdrawn');
    return exit.done;
  },
};

export const assistantCommands: Record<string, Command> = {
  'assistants list': list,
  'assistants withdraw': end,
};
