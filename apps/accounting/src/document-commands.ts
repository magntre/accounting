import { sayUnread } from './books/own-columns.ts';
import { exit, refuse, type Command, type Output } from './command.ts';
import { openItemsFile } from './documents/items.ts';
import { planOpeningGst, saveOpeningGst, shutOut, type Move } from './documents/opening-gst.ts';
import { listItems, planItems, removeItem, saveItems, type Planned } from './documents/open-items.ts';
import { judgeItemsMapping } from './documents/own-items.ts';
import { recordSupplyInfo } from './documents/supply-info.ts';
import { formatAmount } from './money.ts';
import { agreement, delivery, send } from './posting-commands.ts';

function describe({ added, known, contacts, totals, opening, currency }: Planned, { say }: Output): void {
  const money = (minor: bigint) => formatAmount(minor, currency);
  say(`documents: ${added.length} new, ${known} stored already`);
  say(`contacts: ${contacts} new`);
  for (const [name, key] of [
    ['receivable', 'receivable'],
    ['payable', 'payable'],
    ['tax pending', 'taxPending'],
  ] as const) {
    const [total, balance] = [totals[key], opening[key]];
    say(`${name}: with this file ${money(total)}, opening balances ${money(balance)}, difference ${money(total - balance)}`);
  }
  describeForeign({ totals, opening, currency }, say);
  if (totals.taxPending !== opening.taxPending) {
    say('the GST on unpaid items differs: once they are stored, open-items gst offers to move the difference');
  }
}

function describeForeign({ totals, opening, currency: home }: Pick<Planned, 'totals' | 'opening' | 'currency'>, say: Output['say']): void {
  const currencies = new Set([...totals.foreign, ...opening.foreign].map(({ currency }) => currency));
  for (const currency of [...currencies].sort()) {
    const none = { receivable: 0n, payable: 0n, receivableHome: 0n, payableHome: 0n };
    const [file, books] = [totals, opening].map(({ foreign }) => foreign.find((total) => total.currency === currency) ?? none);
    for (const side of ['receivable', 'payable'] as const) {
      if (!file![side] && !books![side]) continue;
      const figures = (total: typeof none) =>
        `${formatAmount(total[side], currency)} ${currency} carried at ${formatAmount(total[`${side}Home`], home)} ${home}`;
      const difference = formatAmount(file![side] - books![side], currency);
      const carried = formatAmount(file![`${side}Home`] - books![`${side}Home`], home);
      say(`${side}: with this file ${figures(file!)}, opening balances ${figures(books!)}, difference ${difference} ${currency}, ${carried} ${home}`);
    }
  }
}

const importItems: Command = {
  required: ['tenant'],
  optional: ['mapping'],
  flags: ['book'],
  writes: true,
  act: async ({ database }, { tenant, mapping: written, book, by }, output, host) => {
    const mapping = written === undefined ? undefined : judgeItemsMapping(written);
    if (mapping && 'refused' in mapping) return refuse(mapping, output);
    const bytes = await host.input(openItemsFile.maxBytes);
    const planned = book
      ? await saveItems(database, tenant!, bytes, { by: { operator: by ?? 'operator' }, now: new Date(), mapping })
      : await planItems(database, tenant!, bytes, mapping);
    if ('refused' in planned) return refuse(planned, output);
    sayUnread(planned, output);
    describe(planned, output);
    output.say(book ? 'stored; nothing is posted to the ledger' : 'nothing is written; to store them, run this again with --book');
    if (book && (await planOpeningGst(database, tenant!))) {
      output.say(`the GST on unpaid items is not settled: run open-items gst --tenant ${tenant}`);
    }
    return exit.done;
  },
};

function describeMove({ date, currency, carried, held, difference, from, to }: Move, { say }: Output): void {
  const money = (minor: bigint) => `${formatAmount(minor, currency)} ${currency}`;
  say(`GST on unpaid items: they carry ${money(carried)}, the opening balances hold ${money(held)} of it`);
  say(`to move: debit ${from}, credit ${to}, ${money(difference < 0n ? -difference : difference)}, dated ${date}`);
  say('the two accounts together stay the same; enter every unpaid invoice and bill first');
}

const openingGst: Command = {
  required: ['tenant'],
  optional: ['difference'],
  flags: ['book'],
  writes: true,
  ledger: ({ book }) => book !== undefined,
  act: async (services, { tenant, book, difference, by }, output) => {
    const move = await planOpeningGst(services.database, tenant!);
    if (!move) {
      output.say('there is nothing to move');
      return exit.done;
    }
    if ('refused' in move) return refuse(move, output);
    describeMove(move, output);
    const shut = shutOut(move);
    if (shut) return refuse(shut, output);
    const { flag, refusal } = agreement(move, difference);
    if (!book) {
      output.say(`nothing is written; to book it, run this again with --book${flag}`);
      return exit.done;
    }
    if (refusal) return refuse(refusal, output);
    const id = await saveOpeningGst(services.database, tenant!, move.difference, { operator: by ?? 'operator' });
    if (typeof id !== 'string') return refuse(id, output);
    return send(delivery(services, tenant!, 'open-items gst', output), id, output);
  },
};

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const items = await listItems(database, tenant!);
    for (const { id, kind, number, party, date, dueDate, gross, credited, paid, unbooked, currency } of items) {
      const money = (minor: bigint) => formatAmount(minor, currency);
      const outstanding = money(BigInt(gross) - BigInt(credited) - BigInt(paid));
      const line = `${id} ${kind} ${number} of ${date}, due ${dueDate ?? 'unknown'}: ${money(BigInt(gross))} ${currency}, outstanding ${outstanding}, ${party}`;
      const warning = `; a payment of ${money(BigInt(unbooked))} is not booked, outbox list shows why`;
      say(unbooked === '0' ? line : line + warning);
    }
    if (!items.length) say('there are no open items');
    return exit.done;
  },
};

const remove: Command = {
  required: ['tenant', 'document'],
  writes: true,
  act: async ({ database }, { tenant, document, by }, output) => {
    const removed = await removeItem(database, tenant!, document!, { by: { operator: by ?? 'operator' }, now: new Date() });
    if ('refused' in removed) return refuse(removed, output);
    output.say('the open item is removed');
    return exit.done;
  },
};

const supplyInfo: Command = {
  required: ['tenant', 'document', 'held-on'],
  writes: true,
  act: async ({ database }, { tenant, document, 'held-on': heldOn, by }, output) => {
    const asked = { document: document!, heldOn: heldOn!, by: { operator: by ?? 'operator' }, now: new Date() };
    const done = await recordSupplyInfo(database, tenant!, asked);
    if (!done) {
      output.say('there is no bill with this id, or it is removed');
      return exit.refusedInput;
    }
    if ('refused' in done) return refuse(done, output);
    output.say(`the supply information is recorded as held on ${done.heldOn}`);
    return exit.done;
  },
};

export const documentCommands: Record<string, Command> = {
  'open-items import': importItems,
  'open-items gst': openingGst,
  'open-items list': list,
  'open-items remove': remove,
  'open-items supply-info': supplyInfo,
};
