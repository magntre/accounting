import type { JournalPlan, JournalSaved, JournalUndoPlan } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { bookingDay, dayToName, type Late } from './first-open-day.ts';
import { bookJournal, journalFrom, journalKey, readJournals, type Journal } from './journal.ts';
import { movedPlan } from './late.ts';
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
  let done = await judged(database, caller, body, false, late);
  if ('refused' in done && done.refused[0].code === 'period_locked' && !late.bookOn) {
    done = await judged(database, caller, body, false, { ...late, bookOn: done.refused[0].value });
  }
  if ('refused' in done) return done;
  const { journal, rows, currency, moved } = done;
  const tax = rows.map(({ position, code, tax: amount }) => ({
    row: position,
    code,
    tax: { amount: String(amount), currency },
  }));
  if (!moved) return { date: journal.date, tax };
  const gstDay = rows.some(({ direction }) => direction !== 'none') ? journal.date : undefined;
  return { date: journal.date, tax, moved: await movedPlan(database, caller.tenant, moved.booking, moved.result, gstDay) };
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

async function undoable(database: Database, tenant: string, id: string) {
  if (!isUuid(id.toLowerCase())) return undefined;
  const [found] = await readJournals(database, tenant, { id: id.toLowerCase() });
  if (!found) return undefined;
  if (found.state !== 'booked') {
    return refused({ code: 'not_booked', message: `only a booked journal is undone, and this one is ${found.state}` });
  }
  const original = await planReversal(database, tenant, journalKey(found.id));
  return 'refused' in original ? original : { found, original };
}

export async function planUndo(
  database: Database,
  tenant: string,
  id: string,
  late: Late = {},
): Promise<JournalUndoPlan | Refused | undefined> {
  const journal = await undoable(database, tenant, id);
  if (!journal || 'refused' in journal) return journal;
  const { original } = journal;
  if (original.undone) return {};
  const booking = bookingDay(original.date, { ...late, bookOn: late.bookOn ?? dayToName(original.date, late) });
  if ('refused' in booking) return booking;
  if (!booking.trueDate) return {};
  const due = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ day: string }>(
      `SELECT d.due_date::text AS day FROM tax_dues d
       JOIN tax_rows r ON r.tenant_id = d.tenant_id AND r.id = d.tax_row_id
       WHERE d.tenant_id = $1 AND d.posting_id = $2 AND r.direction <> 'none' LIMIT 1`,
      [tenant, original.id],
    );
    return rows.at(0)?.day;
  });
  return { moved: await movedPlan(database, tenant, booking, original.result!, due) };
}

export async function undoJournal(
  database: Database,
  send: Send | null,
  { tenant, user, now }: Caller,
  id: string,
  late: Late = {},
): Promise<JournalSaved | Refused | undefined> {
  const journal = await undoable(database, tenant, id);
  if (!journal || 'refused' in journal) return journal;
  const { found, original } = journal;
  const undone = { tenant, at: now, by: { user }, action: 'undone' as const, subject: original.id };
  const reversal = await saveReversal(database, tenant, original, (client) => record(client, undone), late);
  if (typeof reversal !== 'string') return reversal;
  await send?.(tenant);
  return saved(database, tenant, found);
}
