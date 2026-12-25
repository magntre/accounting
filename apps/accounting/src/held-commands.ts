import { exit, refuse, type Command, type Output } from './command.ts';
import { acceptHeld, dismissHeld, listHeld, releaseHeld } from './invoices/held.ts';
import type { Verdict } from './invoices/intake.ts';
import { formatAmount } from './money.ts';
import type { Refused } from './refusal.ts';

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

function taken(result: Verdict | Refused, done: string, output: Output): number {
  if ('refused' in result) return refuse(result, output);
  if (result.outcome === 'HELD') {
    output.warn(`still held: ${result.reason}`);
    return exit.refusedByCheck;
  }
  if (result.outcome === 'STALE') {
    output.warn('not taken: a newer delivery of this invoice has arrived; dismiss this one');
    return exit.refusedByCheck;
  }
  output.say(done);
  return exit.done;
}

const release: Command = {
  required: ['tenant', 'invoice', 'content', 'note'],
  writes: true,
  act: async ({ database }, { tenant, invoice, content, note, by }, output) => {
    const result = await releaseHeld(database, tenant!, invoice!, content!, note!, { by: by ?? 'operator', now: new Date() });
    return taken(result, 'released', output);
  },
};

const accept: Command = {
  required: ['tenant', 'invoice', 'content', 'note'],
  optional: ['codes'],
  writes: true,
  act: async ({ database }, { tenant, invoice, content, codes, note, by }, output) => {
    const given = { by: by ?? 'operator', now: new Date() };
    return taken(await acceptHeld(database, tenant!, invoice!, content!, codes, note!, given), 'accepted', output);
  },
};

const dismiss: Command = {
  required: ['tenant', 'invoice', 'content', 'note'],
  flags: ['adopt'],
  writes: true,
  act: async ({ database }, { tenant, invoice, content, note, by, adopt }, output) => {
    const given = { by: by ?? 'operator', now: new Date() };
    const result = await dismissHeld(database, tenant!, invoice!, content!, note!, given, { adopt: adopt !== undefined });
    if (result !== true) return refuse(result, output);
    output.say(adopt === undefined ? 'dismissed' : 'adopted');
    return exit.done;
  },
};

export const heldCommands: Record<string, Command> = {
  'held list': list,
  'held release': release,
  'held accept': accept,
  'held dismiss': dismiss,
};
