import { bookJournal, journalBytes, journalFrom, type Journal } from './books/journal.ts';
import { exit, refuse, type Command, type Output } from './command.ts';
import { delivery, send } from './posting-commands.ts';
import { refused } from './refusal.ts';

function read(bytes: Uint8Array) {
  try {
    return journalFrom(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return refused({ code: 'bad_journal', message: 'the input is not JSON' });
  }
}

function describe({ date, reason, lines }: Journal, { say }: Output): void {
  say(`journal dated ${date}: ${reason}`);
  for (const { account, side, amount } of lines) say(`${side} ${account} ${amount}`);
}

const book: Command = {
  required: ['tenant'],
  flags: ['book'],
  writes: true,
  ledger: ({ book }) => book !== undefined,
  act: async (services, { tenant, book, by }, output, host) => {
    const journal = read(await host.input(journalBytes));
    if ('refused' in journal) return refuse(journal, output);
    const save = book !== undefined;
    const actor = { operator: by ?? 'operator' };
    const done = await bookJournal(services.database, { tenant: tenant!, by: actor, journal, now: new Date(), save });
    if ('refused' in done) return refuse(done, output);
    describe(journal, output);
    if (!save) {
      output.say('nothing is written; to book it, run this again with --book');
      return exit.done;
    }
    return send(delivery(services, tenant!, 'journal-book', output), done.posting!, output);
  },
};

export const journalCommands: Record<string, Command> = { 'journal book': book };
