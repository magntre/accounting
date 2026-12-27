import { lateFor } from './books/late.ts';
import { exit, refuse, type Command } from './command.ts';
import { dayAfter } from './dates.ts';
import { rateSettings } from './fx/settings.ts';
import { dismissHeld, listHeld, releaseHeld } from './invoices/held.ts';
import { formatAmount } from './money.ts';

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, output) => {
    let after: string | undefined;
    do {
      const { invoices, next } = await listHeld(database, tenant!, { after });
      for (const { invoiceId, content, number, date, total, currency, reason } of invoices) {
        const amount = total === null ? '' : formatAmount(BigInt(total), currency);
        output.say(JSON.stringify({ invoice: invoiceId, content, number, date, total: amount, currency, reason }));
      }
      if (!invoices.length && !after) output.say('nothing is held');
      after = next ?? undefined;
    } while (after);
    return exit.done;
  },
};

const release: Command = {
  required: ['tenant', 'invoice', 'content', 'note'],
  optional: ['book-on'],
  writes: true,
  ledger: () => true,
  act: async (services, { tenant, invoice, content, note, by, 'book-on': bookOn }, output, _host, env) => {
    const { maxAgeDays } = rateSettings(env);
    const who = { by: by ?? 'operator', now: new Date() };
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    const result = await releaseHeld(services.database, tenant!, invoice!, content!, note!, who, maxAgeDays, late);
    if ('refused' in result) return refuse(result, output);
    if (result.outcome === 'HELD') {
      const open = result.reason === 'PERIOD_CLOSED' && late.lockedThrough ? `; name the first open day with --book-on=${dayAfter(late.lockedThrough)}` : '';
      output.warn(`still held: ${result.reason}${open}`);
      return exit.refusedByCheck;
    }
    if (result.outcome === 'STALE') {
      output.warn('not taken: a newer delivery of this invoice has arrived; dismiss this one');
      return exit.refusedByCheck;
    }
    output.say('released');
    return exit.done;
  },
};

const dismiss: Command = {
  required: ['tenant', 'invoice', 'content', 'note'],
  writes: true,
  act: async ({ database }, { tenant, invoice, content, note, by }, output) => {
    const result = await dismissHeld(database, tenant!, invoice!, content!, note!, { by: by ?? 'operator', now: new Date() });
    if (result !== true) return refuse(result, output);
    output.say('dismissed');
    return exit.done;
  },
};

export const heldCommands: Record<string, Command> = {
  'held list': list,
  'held release': release,
  'held dismiss': dismiss,
};
