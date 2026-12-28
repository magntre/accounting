import type { ClientBase } from 'pg';
import { exit, refuse, type Output } from '../command.ts';
import type { Reads } from '../reports/trial-balance.ts';
import type { Archive } from './archive.ts';
import { bookAgain, type Books } from './book.ts';
import { differences } from './compare.ts';
import { loadBooks, type NewIds, type Restored, type ToBook } from './load.ts';

export type Restore = {
  client: ClientBase;
  archive: Archive;
  ledger: (Books & Reads) | undefined;
  tenant: string;
  operator: string;
  at: Date;
};

const nothingToBook: NewIds = { books: '', accounts: new Map(), entries: new Map() };

export function signIns({ withoutSignIn, someoneCanSignIn }: Restored, tenant: string, { say, warn }: Output): void {
  if (!withoutSignIn.length) return;
  if (!someoneCanSignIn) warn('nobody can sign in to these books yet: do as below for a user');
  say(`${withoutSignIn.length} without a sign-in on this server, give each one as follows:`);
  for (const { id, name, addAgain } of withoutSignIn) {
    const user = `--tenant ${tenant} --user ${id}   (${name})`;
    if (!addAgain) say(`  accounting users code ${user}`);
    else {
      say(`  never signed in, so: accounting users disable ${user}`);
      say(`    then: accounting users add --tenant ${tenant} --provider <provider> --name <name>`);
    }
  }
}

export const entries = (count: number) => `${count} ${count === 1 ? 'entry' : 'entries'}`;

export const stillPending = (count: number) =>
  count === 1
    ? '1 posting was still pending: outbox deliver books it'
    : `${count} postings were still pending: outbox deliver books them`;

function left({ conflicted, waiting }: ToBook, { warn }: Output): void {
  for (const { key, date } of conflicted) {
    warn(`${key} of ${date} was conflicted: the ledger held another entry under its key, so it is not booked again`);
  }
  if (waiting.length) warn(stillPending(waiting.length));
}

export async function restoreBooks({ client, archive, ledger, tenant, operator, at }: Restore, output: Output): Promise<number> {
  const restoring = { tenant, operator, at };
  const rehearsal = await loadBooks(client, archive, { ...restoring, ledger: 'rehearse' });
  if ('refused' in rehearsal) return refuse(rehearsal, output);
  const plan = rehearsal.toBook!;
  if (!ledger) {
    signIns(rehearsal, tenant, output);
    left(plan, output);
    output.say(`${entries(plan.entries.length)} would be booked`);
    output.say('nothing was changed: this was a dry run');
    return exit.done;
  }
  const ids = plan.books ? await bookAgain(ledger, tenant, plan) : nothingToBook;
  const compared = Boolean(plan.books) && archive.ledger.included;
  const { found, held } = compared ? await differences(archive, ledger, tenant, plan, ids) : { found: [], held: 0 };
  const loaded = await loadBooks(client, archive, { ...restoring, ledger: ids });
  if ('refused' in loaded) return refuse(loaded, output);
  signIns(loaded, tenant, output);
  left(plan, output);
  if (held) {
    output.say(`the ledger already holds ${held} of the pending postings: they are left out of the comparison and not booked twice`);
  }
  output.say(`the books are restored: ${entries(plan.entries.length)} booked`);
  if (!compared) {
    output.say('the trial balances are not compared: the export was made without the ledger');
  } else if (!found.length) {
    output.say('the trial balances are those of the export');
  }
  for (const difference of found) output.warn(`trial balance differs at ${difference}`);
  return found.length ? exit.failed : exit.done;
}
