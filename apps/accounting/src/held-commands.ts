import { exit, refuse, type Command } from './command.ts';
import { dismissHeld, listHeld, releaseHeld } from './invoices/held.ts';

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, output) => {
    const held = await listHeld(database, tenant!, new Date());
    for (const { invoiceId, number, date, total, currency, reason } of held) {
      output.say(JSON.stringify({ invoice: invoiceId, number, date, total, currency, reason }));
    }
    if (!held.length) output.say('nothing is held');
    return exit.done;
  },
};

const release: Command = {
  required: ['tenant', 'invoice', 'note'],
  writes: true,
  act: async ({ database }, { tenant, invoice, note, by }, output) => {
    const result = await releaseHeld(database, tenant!, invoice!, note!, { by: by ?? 'operator', now: new Date() });
    if ('refused' in result) return refuse(result, output);
    if (result.outcome === 'HELD') {
      output.warn(`still held: ${result.reason}`);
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
  required: ['tenant', 'invoice', 'note'],
  writes: true,
  act: async ({ database }, { tenant, invoice, note, by }, output) => {
    const result = await dismissHeld(database, tenant!, invoice!, note!, { by: by ?? 'operator', now: new Date() });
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
