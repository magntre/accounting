import type { JournalPlan, JournalSaved } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Late } from './first-open-day.ts';
import { bookJournal, journalFrom, journalKey, readJournals, type Journal } from './journal.ts';
import { planReversal, saveReversal } from './reversal.ts';
import type { Send } from './submit-opening.ts';

type Caller = { tenant: string; user: string; now: Date };

async function judged(database: Database, { tenant, user, now }: Caller, body: unknown, save: boolean, late: Late) {
  const journal = journalFrom(body);
  if ('refused' in journal) return journal;
  const done = await bookJournal(database, { tenant, by: { user }, journal, now, save, late });
  return 'refused' in done ? done : { ...done, journal };
}

const saved = async (database: Database, tenant: string, { id }: Pick<Journal, 'id'>): Promise<JournalSaved> => ({
  journal: (await readJournals(database, tenant, { id }))[0]!,
});

export async function planJournal(
  database: Database,
  caller: Caller,
  body: unknown,
  late: Late = {},
): Promise<JournalPlan | Refused> {
  const done = await judged(database, caller, body, false, late);
  if ('refused' in done) return done;
  const { journal, rows, currency } = done;
  const tax = rows.map(({ position, code, tax: amount }) => ({
    row: position,
    code,
    tax: { amount: String(amount), currency },
  }));
  return { date: journal.date, tax };
}

export async function submitJournal(
  database: Database,
  send: Send | null,
  caller: Caller,
  body: unknown,
  late: Late = {},
): Promise<JournalSaved | Refused> {
  const done = await judged(database, caller, body, true, late);
  if ('refused' in done) return done;
  await send?.(caller.tenant);
  return saved(database, caller.tenant, done.journal);
}

export async function undoJournal(
  database: Database,
  send: Send | null,
  { tenant, user, now }: Caller,
  id: string,
  late: Late = {},
): Promise<JournalSaved | Refused | undefined> {
  if (!isUuid(id.toLowerCase())) return undefined;
  const [found] = await readJournals(database, tenant, { id: id.toLowerCase() });
  if (!found) return undefined;
  if (found.state !== 'booked') {
    return refused({ code: 'not_booked', message: `only a booked journal is undone, and this one is ${found.state}` });
  }
  const original = await planReversal(database, tenant, journalKey(found.id));
  if ('refused' in original) return original;
  const undone = { tenant, at: now, by: { user }, action: 'undone' as const, subject: original.id };
  const reversal = await saveReversal(database, tenant, original, (client) => record(client, undone), late);
  if (typeof reversal !== 'string') return reversal;
  await send?.(tenant);
  return saved(database, tenant, found);
}
