import { listBalanceDates, setBalanceDate } from './books/balance-date.ts';
import { booksName, setBooksName } from './books/name.ts';
import { exit, refuse, type Command } from './command.ts';
import { earliest } from './dates.ts';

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
    const result = await setBooksName(database, tenant!, name, { by: by ?? 'operator', now: new Date() });
    if ('refused' in result) return refuse(result, output);
    output.say(result.changed ? 'the name is stored' : 'the name was already stored like this');
    return exit.done;
  },
};

export const bookCommands: Record<string, Command> = { 'books balance-date': balanceDate, 'books name': businessName };
