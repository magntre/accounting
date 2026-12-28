import { setTimeout } from 'node:timers/promises';
import { judgeOpeningMapping, sayUnread } from './books/own-columns.ts';
import { planAddition, saveAddition } from './books/opening-add.ts';
import { openingFile, planOpening, saveOpening, type Opening } from './books/opening-balances.ts';
import { lateFor, lateLedger, previewUndo } from './books/late.ts';
import { judgeReversalByHand, planReversal, saveReversal } from './books/reversal.ts';
import { today } from './dates.ts';
import { exit, refuse, type Command, type Output, type Services } from './command.ts';
import { logged } from './ledger.ts';
import { formatAmount } from './money.ts';
import { draftRepeats } from './documents/repeats.ts';
import { patient } from './outbox/attempt.ts';
import { deliverPending, type Delivered, type Delivery } from './outbox/deliver.ts';
import { hourly, keepDelivering } from './outbox/run.ts';
import { overdueMinutes, overduePostings, postingStore } from './outbox/store.ts';
import { verifyBooked } from './outbox/verify.ts';
import { refused, type Refused } from './refusal.ts';
import { record } from './users/events.ts';
import { tooManyRows } from './reports/trial-balance.ts';
import { tenantIn } from './settings.ts';

export function delivery({ database, ledger }: Services, tenant: string, command: string, { warn }: Output): Delivery {
  return {
    tenant,
    store: postingStore(database, tenant),
    ledger: (posting) => logged(ledger!, `command=${command} posting=${posting}`, warn),
    clock: patient,
  };
}

async function noBooks({ database }: Services, tenant: string): Promise<Refused | undefined> {
  const found = await database.withTenant(tenant, async (client) => {
    return (await client.query('SELECT 1 FROM books WHERE tenant_id = $1', [tenant])).rows.length;
  });
  if (!found) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
}

function outcome({ key, date, state, entryId, refusal, why }: Delivered): string {
  const detail = {
    pending: why,
    booked: entryId,
    refused: refusal,
    conflicted: `the ledger has another entry under this key: ${entryId}`,
  }[state];
  return [key, date, state, detail].filter(Boolean).join(' ');
}

export function report(postings: Delivered[], { say }: Output): number {
  for (const posting of postings) say(outcome(posting));
  return postings.every(({ state }) => state === 'booked') ? exit.done : exit.failed;
}

function describeOpening(opening: Opening, { say }: Output): void {
  const { country, currency, timeZone, ledger, lines, debits, credits, difference } = opening;
  const money = (amount: bigint, held = currency) => `${formatAmount(amount, held)} ${held}`;
  say(`books: ${country}, ${currency}, ${timeZone}, ledger ${ledger}`);
  say(`opening balances as at the end of ${opening.date}: ${lines.length} lines`);
  for (const { amount, currency: held, held: value } of lines) {
    if (value) say(`${value.code}: ${money(amount, held)}, carried at ${money(value.home)}`);
  }
  say(`debits in the file ${money(debits)}, credits ${money(credits)}`);
  if (difference) {
    const amount = difference > 0n ? difference : -difference;
    say(`balancing line: ${difference > 0n ? 'credit' : 'debit'} ${money(amount)} to opening balances`);
  }
}

const onItsWay = 'saved, on its way to the books: do not book it again';

export async function send(context: Delivery, id: string, output: Output): Promise<number> {
  try {
    const done = await deliverPending(context);
    const own = done.find((posting) => posting.id === id) ?? (await context.store.postings()).find((posting) => posting.id === id)!;
    report(done.includes(own) ? done : [...done, own], output);
    if (own.state === 'pending') output.say(onItsWay);
    return own.state === 'refused' || own.state === 'conflicted' ? exit.failed : exit.done;
  } catch (error) {
    output.warn((error as Error).message);
    output.say(onItsWay);
    return exit.done;
  }
}


export function agreement({ difference, currency }: Pick<Opening, 'difference' | 'currency'>, given: string | undefined) {
  const agreed = difference ? formatAmount(difference, currency) : undefined;
  const flag = agreed ? ` --difference=${agreed}` : '';
  const message = agreed ? `--book needs${flag}` : 'there is no difference, so leave --difference out';
  return { flag, refusal: given === agreed ? undefined : refused({ code: 'difference', message }) };
}

const openingBalances: Command = {
  required: ['tenant', 'date'],
  optional: ['difference', 'mapping'],
  flags: ['book'],
  writes: true,
  ledger: ({ book }) => book !== undefined,
  act: async (services, { tenant, date, book, difference, mapping: written, by }, output, host) => {
    const mapping = written === undefined ? undefined : judgeOpeningMapping(written);
    if (mapping && 'refused' in mapping) return refuse(mapping, output);
    const bytes = await host.input(openingFile.maxBytes);
    const opening = await planOpening(services.database, tenant!, { date: date!, bytes, now: new Date(), mapping });
    if ('refused' in opening) return refuse(opening, output);
    sayUnread(opening, output);
    describeOpening(opening, output);
    const { flag, refusal } = agreement(opening, difference);
    if (!book) {
      const kept = written === undefined ? '' : ' and the same --mapping';
      output.say(`nothing is written; to book it, run this again with --book${flag}${kept}`);
      return exit.done;
    }
    if (refusal) return refuse(refusal, output);
    const id = await saveOpening(services.database, tenant!, opening, { operator: by ?? 'operator' });
    if (typeof id !== 'string') return refuse(id, output);
    return send(delivery(services, tenant!, 'opening-balances', output), id, output);
  },
};

const openingAddition: Command = {
  required: ['tenant'],
  optional: ['difference'],
  flags: ['book'],
  writes: true,
  ledger: ({ book }) => book !== undefined,
  act: async (services, { tenant, book, difference, by }, output, host) => {
    const bytes = await host.input(openingFile.maxBytes);
    const addition = await planAddition(services.database, tenant!, bytes);
    if ('refused' in addition) return refuse(addition, output);
    describeOpening(addition, output);
    const { flag, refusal } = agreement(addition, difference);
    if (!book) {
      output.say(`nothing is written; to book it, run this again with --book${flag}`);
      return exit.done;
    }
    if (refusal) return refuse(refusal, output);
    const id = await saveAddition(services.database, tenant!, addition, { operator: by ?? 'operator' });
    if (typeof id !== 'string') return refuse(id, output);
    return send(delivery(services, tenant!, 'opening add', output), id, output);
  },
};

const reverse: Command = {
  required: ['tenant', 'posting'],
  optional: ['book-on'],
  flags: ['book'],
  writes: true,
  ledger: lateLedger,
  act: async (services, { tenant, posting, book, by, 'book-on': bookOn }, output) => {
    const missing = await noBooks(services, tenant!);
    if (missing) return refuse(missing, output);
    const original = await planReversal(services.database, tenant!, posting!);
    if ('refused' in original) return refuse(original, output);
    const unfit = judgeReversalByHand(original);
    if (unfit) return refuse(unfit, output);
    const { key, date, lines } = original;
    output.say(`reversal of ${key}, dated ${date}: ${lines} lines with debit and credit swapped`);
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    if (!book) return previewUndo(services, tenant!, original, late, output);
    const event = { tenant: tenant!, at: new Date(), by: { operator: by ?? 'operator' }, action: 'undone' as const, subject: original.id };
    const id = await saveReversal(services.database, tenant!, original, (client) => record(client, event), late);
    if (typeof id !== 'string') return refuse(id, output);
    return send(delivery(services, tenant!, 'reverse', output), id, output);
  },
};

const list: Command = {
  required: ['tenant'],
  act: async (services, { tenant }, output) => {
    const missing = await noBooks(services, tenant!);
    if (missing) return refuse(missing, output);
    const postings = await postingStore(services.database, tenant!).postings();
    for (const posting of postings) output.say(outcome(posting));
    if (!postings.length) output.say('there are no postings');
    return exit.done;
  },
};

const deliver: Command = {
  required: ['tenant'],
  writes: true,
  ledger: () => true,
  act: async (services, { tenant }, output) => {
    const missing = await noBooks(services, tenant!);
    if (missing) return refuse(missing, output);
    const context = delivery(services, tenant!, 'outbox-deliver', output);
    const done = await deliverPending(context);
    if (!done.length) output.say('nothing is pending');
    return report(done, output);
  },
};

const verify: Command = {
  required: ['tenant'],
  ledger: () => true,
  act: async (services, { tenant }, output) => {
    const missing = await noBooks(services, tenant!);
    if (missing) return refuse(missing, output);
    const words = { same: 'is in the ledger', missing: 'is missing from the ledger', different: 'differs in the ledger' };
    const results: boolean[] = [];
    for await (const { key, entryId, found } of verifyBooked(delivery(services, tenant!, 'outbox-verify', output))) {
      output.say(`${key} ${entryId} ${words[found]}`);
      results.push(found === 'same');
    }
    if (!results.length) output.say('nothing is booked');
    return results.every(Boolean) ? exit.done : exit.failed;
  },
};

const ledgerCheck: Command = {
  required: ['tenant'],
  ledger: () => true,
  act: async ({ database, ledger }, { tenant }, { say }) => {
    const [books] = await database.withTenant(tenant!, async (client) => {
      const text = 'SELECT ledger_id AS "ledgerId", time_zone AS "timeZone" FROM books WHERE tenant_id = $1';
      return (await client.query<{ ledgerId: string; timeZone: string }>(text, [tenant])).rows;
    });
    if (!books) {
      say('the books are not set up yet, so nothing was read from the ledger');
      return exit.done;
    }
    try {
      await ledger!.getTrialBalance(tenant!, books.ledgerId, today(books.timeZone, new Date()));
    } catch (error) {
      if (!tooManyRows(error)) throw error;
    }
    say('the ledger was read');
    return exit.done;
  },
};

const runDelivery: Command = {
  required: ['tenant-file'],
  ledger: () => true,
  act: async (services, values, output, host) => {
    const tenant = tenantIn(values['tenant-file']!);
    const context = delivery(services, tenant, 'outbox-run', output);
    output.say(`delivering what is pending for tenant ${tenant}`);
    const draftDue = hourly(
      async () => {
        const made = await draftRepeats(services.database, tenant, { by: { operator: 'repeating bill' }, now: new Date() });
        if (made) output.say(`repeating bills made ${made} draft bills`);
      },
      () => performance.now(),
      output.warn,
    );
    await keepDelivering(
      {
        round: () => deliverPending(context).finally(draftDue),
        wait: (milliseconds, signal) => setTimeout(milliseconds, undefined, { signal }),
        settled: (posting) => output.say(outcome(posting)),
        warn: output.warn,
      },
      host.stopSignal(),
    );
    return exit.done;
  },
};

const overdue: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say, warn }) => {
    const count = await overduePostings(database, tenant!);
    if (!count) {
      say(`no posting has waited over ${overdueMinutes} minutes for the ledger`);
      return exit.done;
    }
    warn(`postings waiting over ${overdueMinutes} minutes for the ledger: ${count}; outbox list shows them`);
    return exit.failed;
  },
};

export const postingCommands: Record<string, Command> = {
  'books ledger-check': ledgerCheck,
  'opening-balances': openingBalances,
  'opening add': openingAddition,
  reverse,
  'outbox list': list,
  'outbox deliver': deliver,
  'outbox run': runDelivery,
  'outbox check': overdue,
  'outbox verify': verify,
};
