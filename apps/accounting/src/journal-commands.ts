import { bookJournal, journalBytes, journalFrom, type BookedTax, type Journal } from './books/journal.ts';
import { lateFor, lateLedger, lateLines } from './books/late.ts';
import { exit, refuse, type Command, type Output } from './command.ts';
import { delivery, send } from './posting-commands.ts';
import { formatAmount } from './money.ts';
import { refused } from './refusal.ts';

function read(bytes: Uint8Array) {
  try {
    return journalFrom(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return refused({ code: 'bad_journal', message: 'the input is not JSON' });
  }
}

function describe({ date, reason, lines }: Journal, rows: BookedTax[], { say }: Output): void {
  say(`journal dated ${date}: ${reason}`);
  for (const [index, { account, side, amount }] of lines.entries()) {
    const row = rows.find(({ position }) => position === index + 1);
    const tax = row && `, ${row.code}, tax ${formatAmount(row.tax < 0n ? -row.tax : row.tax, 'NZD')} of it`;
    say(`${side} ${account} ${amount}${tax ?? ''}`);
  }
}

const book: Command = {
  required: ['tenant'],
  optional: ['book-on'],
  flags: ['book'],
  writes: true,
  ledger: lateLedger,
  act: async (services, { tenant, book, by, 'book-on': bookOn }, output, host) => {
    const journal = read(await host.input(journalBytes));
    if ('refused' in journal) return refuse(journal, output);
    const save = book !== undefined;
    const actor = { operator: by ?? 'operator' };
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    const done = await bookJournal(services.database, { tenant: tenant!, by: actor, journal, now: new Date(), save, late });
    if ('refused' in done) return refuse(done, output);
    describe(journal, done.rows ?? [], output);
    if (done.moved) {
      for (const line of await lateLines(services, tenant!, done.moved.booking, done.moved.result)) output.say(line);
    }
    if (!save) {
      const flag = done.moved ? ` and --book-on=${done.moved.booking.date}` : '';
      output.say(`nothing is written; to book it, run this again with --book${flag}`);
      return exit.done;
    }
    return send(delivery(services, tenant!, 'journal-book', output), done.posting!, output);
  },
};

export const journalCommands: Record<string, Command> = { 'journal book': book };
