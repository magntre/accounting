import { exit, refuse, type Command } from './command.ts';
import { gatewayList, setGateway } from './invoices/gateways.ts';

const set: Command = {
  required: ['tenant', 'gateway', 'currency', 'code'],
  writes: true,
  act: async ({ database }, { tenant, gateway, currency, code, by }, output) => {
    const mapping = { gateway: gateway!, currency: currency!, code: code! };
    const result = await setGateway(database, tenant!, mapping, { by: by ?? 'operator', now: new Date() });
    if (typeof result !== 'boolean') return refuse(result, output);
    const state = result ? 'now clears' : 'already cleared';
    output.say(`${gateway} ${currency} ${state} into account ${code}`);
    return exit.done;
  },
};

const list: Command = {
  required: ['tenant'],
  flags: ['history'],
  act: async ({ database }, { tenant, history }, output) => {
    const settings = await gatewayList(database, tenant!, history !== undefined);
    for (const { gateway, currency, code, at, by } of settings) {
      const since = history === undefined ? '' : ` set ${at.toISOString()} by ${by}`;
      output.say(`${gateway} ${currency} ${code}${since}`);
    }
    if (!settings.length) output.say('there are no gateways');
    return exit.done;
  },
};

export const gatewayCommands: Record<string, Command> = { 'gateways set': set, 'gateways list': list };
