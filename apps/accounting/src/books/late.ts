import { exit, refuse, type Output, type Services } from '../command.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import type { Ledger } from '../ledger.ts';
import { balanceDates } from './balance-dates.ts';
import { bookingDay, lateWords, type Booking, type Late } from './first-open-day.ts';
import type { Original } from './reversal.ts';

export type LockReader = { database: Database; ledger?: Pick<Ledger, 'getBalance'> | null };

async function lockedThrough(database: Database, ledger: Pick<Ledger, 'getBalance'>, tenant: string): Promise<string> {
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ ledger: string; account: string; timeZone: string }>(
      `SELECT b.ledger_id AS ledger, a.ledger_account_id AS account, b.time_zone AS "timeZone" FROM books b
       JOIN accounts a ON a.tenant_id = b.tenant_id AND a.ledger_account_id IS NOT NULL
       WHERE b.tenant_id = $1 LIMIT 1`,
      [tenant],
    );
    return rows.at(0);
  });
  if (!found) return '';
  const day = today(found.timeZone, new Date());
  return (await ledger.getBalance(tenant, found.ledger, found.account, day)).locked_through;
}

export async function lateFor(
  { database, ledger }: LockReader,
  tenant: string,
  bookOn: string | undefined,
  warn: (line: string) => void,
): Promise<Late> {
  if (!ledger) return { bookOn };
  try {
    return { lockedThrough: await lockedThrough(database, ledger, tenant), bookOn };
  } catch (error) {
    if (bookOn !== undefined) throw error;
    warn(`the ledger's lock could not be read, so the ledger judges the date when it gets the entry: ${(error as Error).message}`);
    return {};
  }
}

export async function lateLines({ database }: Services, tenant: string, booking: Booking, result: boolean): Promise<string[]> {
  return lateWords(booking, result, await database.withTenant(tenant, (client) => balanceDates(client, tenant)));
}

export async function previewUndo(
  services: Services,
  tenant: string,
  original: Pick<Original, 'date' | 'result' | 'undone'> | undefined,
  late: Late,
  output: Output,
): Promise<number> {
  if (original?.undone) {
    output.say('it is undone already, so running this with --book writes nothing more');
    return exit.done;
  }
  let flag = '';
  if (original) {
    const booking = bookingDay(original.date, late);
    if ('refused' in booking) return refuse(booking, output);
    for (const line of await lateLines(services, tenant, booking, original.result!)) output.say(line);
    if (booking.trueDate) flag = ` and --book-on=${booking.date}`;
  }
  output.say(`nothing is written; to book it, run this again with --book${flag}`);
  return exit.done;
}

export const lateLedger = (values: Record<string, string | undefined>) =>
  values.book !== undefined || values['book-on'] !== undefined;
