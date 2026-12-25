import { exit, refuse, type Command } from './command.ts';
import { today } from './dates.ts';
import { setRole } from './tax/roles.ts';
import { registration, setTax, settingsOn } from './tax/settings.ts';

const set: Command = {
  required: ['tenant', 'from', 'basis', 'filing-months', 'cycle-end', 'balance-month'],
  writes: true,
  act: async ({ database }, values, output) => {
    const given = {
      from: values.from!,
      basis: values.basis!,
      filingMonths: values['filing-months']!,
      cycleEndMonth: values['cycle-end']!,
      balanceMonth: values['balance-month']!,
    };
    const result = await setTax(database, values.tenant!, given, { by: values.by ?? 'operator', now: new Date() });
    if (typeof result !== 'boolean') return refuse(result, output);
    output.say(result ? 'the tax setting is stored' : 'the tax setting was already stored like this');
    return exit.done;
  },
};

const show: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, output) => {
    const [found, zone] = await database.withTenant(tenant!, async (client) => {
      const books = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
      return [await registration(client, tenant!), books.rows[0]?.zone] as const;
    });
    if ('refused' in found) return refuse(found, output);
    for (const { startsOn, basis, filingMonths, cycleEndMonth, balanceMonth } of found.history) {
      output.say(
        `from ${startsOn}: ${basis} basis, ${filingMonths}-monthly periods, a cycle ending in month ${cycleEndMonth}, ` +
          `balance date in month ${balanceMonth}`,
      );
    }
    const day = today(zone, new Date());
    const current = settingsOn(found, day);
    if ('refused' in current) return refuse(current, output);
    const period = found.country.tax.periodOf(day, current.settings, current.registeredOn);
    if ('refused' in period) return refuse(period, output);
    output.say(`current period: ${period.start} to ${period.end}, due ${period.due}`);
    output.say(`tax codes: ${found.country.tax.codes(current.settings).map(({ code }) => code).join(', ')}`);
    return exit.done;
  },
};

const role: Command = {
  required: ['tenant', 'code', 'role'],
  writes: true,
  act: async ({ database }, { tenant, code, role: wanted, by }, output) => {
    const given = { code: code!, role: wanted! };
    const result = await setRole(database, tenant!, given, { by: by ?? 'operator', now: new Date() });
    if (typeof result !== 'boolean') return refuse(result, output);
    output.say(result ? `account ${code} has the role ${wanted}` : `account ${code} already had the role ${wanted}`);
    return exit.done;
  },
};

export const taxCommands: Record<string, Command> = { 'tax set': set, 'tax show': show, 'accounts role': role };
