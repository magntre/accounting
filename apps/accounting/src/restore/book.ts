import { status } from '@grpc/grpc-js';
import { ledgerKey } from '../books/setup.ts';
import { attempt, patient, type Clock } from '../outbox/attempt.ts';
import { accountKey, entryLine, entryOf } from '../outbox/store.ts';
import type { LedgerCalls } from '../ledger.ts';
import type { Booked, NewIds, ToBook } from './load.ts';

export type Books = Pick<LedgerCalls, 'createLedger' | 'createAccount' | 'appendEntry'>;

export async function bookAgain(calls: Books, tenant: string, plan: ToBook, clock: Clock = patient): Promise<NewIds> {
  const books = await attempt(() => calls.createLedger(tenant, ledgerKey), clock);
  const accounts = new Map<string, string>();
  for (const id of plan.accounts) {
    accounts.set(id, await attempt(() => calls.createAccount(tenant, books, accountKey(id), 'BALANCE_RULE_NONE'), clock));
  }
  const waiting = new Map(plan.entries.map((posting) => [posting.id, posting]));
  const entries = new Map<string, string>();

  async function book({ id, key, date, reverses, lines }: Booked): Promise<string> {
    const done = entries.get(id);
    if (done) return done;
    let reversed: string | null = null;
    if (reverses) {
      const original = waiting.get(reverses);
      if (!original) throw new Error(`the posting ${key} reverses one that is not booked`);
      reversed = await book(original);
    }
    const sent = lines.map((line) => entryLine({ ...line, ledgerAccount: null }, accounts.get(line.account)!));
    const entry = entryOf({ key, date, reverses: reversed }, sent);
    const entryId = await attempt(() => calls.appendEntry(tenant, books, entry), clock).catch((error) => {
      const { code, message } = error as { code?: number; message: string };
      const why =
        code === status.ALREADY_EXISTS ? 'the ledger has another entry under this key for this tenant: restore into a new tenant' : message;
      throw new Error(`booking ${key}: ${why}`, { cause: error });
    });
    entries.set(id, entryId);
    return entryId;
  }

  for (const posting of plan.entries) await book(posting);
  return { books, accounts, entries };
}
