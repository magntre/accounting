import type { PoolClient } from 'pg';
import type { Money, Moved } from '../../../../libs/api/src/routes.ts';
import { exit, refuse, type Output, type Services } from '../command.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import type { Ledger } from '../ledger.ts';
import { balanceDates } from './balance-dates.ts';
import { closedThrough, laterLock } from './closes.ts';
import { bookingDay, dayToName, lateWords, yearMoved, type Booking, type Late } from './first-open-day.ts';
import type { Original } from './reversal.ts';
import { isFiled } from '../tax/filed.ts';
import { periodHolding } from '../tax/return-preview.ts';
import { registration } from '../tax/settings.ts';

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
  const closed = await database.withTenant(tenant, (client) => closedThrough(client, tenant));
  const unread: Late = closed ? { lockedThrough: closed, ledgerUnread: true } : {};
  if (!ledger) return { ...unread, bookOn };
  try {
    return { lockedThrough: laterLock(closed, await lockedThrough(database, ledger, tenant)), bookOn };
  } catch (error) {
    if (bookOn !== undefined) throw error;
    warn(`the ledger's lock could not be read, so the ledger judges the date when it gets the entry: ${(error as Error).message}`);
    return unread;
  }
}

export async function lateLines({ database }: Services, tenant: string, booking: Booking, result: boolean): Promise<string[]> {
  return lateWords(booking, result, await database.withTenant(tenant, (client) => balanceDates(client, tenant)));
}

export async function gstPeriod(client: PoolClient, tenant: string, day: string): Promise<Moved['gst']> {
  const found = await registration(client, tenant);
  if ('refused' in found) return undefined;
  const period = periodHolding(found, day);
  if ('refused' in period) return undefined;
  return { periodEnd: period.end, filed: await isFiled(client, tenant, found, period.end) };
}

export async function movedPlan(
  database: Database,
  tenant: string,
  booking: Booking,
  result: boolean,
  gstDay: string | undefined,
): Promise<Moved> {
  return database.withTenant(tenant, async (client) => {
    const years = yearMoved(booking, result, await balanceDates(client, tenant));
    const gst = gstDay === undefined ? undefined : await gstPeriod(client, tenant, gstDay);
    return { bookedOn: booking.date, ...(years && { years }), ...(gst && { gst }) };
  });
}

export async function documentMoved(
  database: Database,
  tenant: string,
  { date, trueDate, gstDay = trueDate }: Booking & { trueDate: string; gstDay?: string },
  result: boolean,
  tax: readonly { tax: Money }[],
  taxDue: 'issued' | 'paid' = 'paid',
): Promise<Moved> {
  const taxed = tax.some((line) => line.tax.amount !== '0');
  const { gst, ...moved } = await movedPlan(database, tenant, { date, trueDate }, result, taxed ? gstDay : undefined);
  if (taxDue === 'issued') return { ...moved, ...(gst && { gst }) };
  return gst?.filed ? { ...moved, gst: { ...gst, whenPaid: true } } : moved;
}

export async function roundingMoved(
  database: Database,
  tenant: string,
  end: string,
  late: Late,
): Promise<Moved | undefined> {
  const open = dayToName(end, late);
  return open ? movedPlan(database, tenant, { date: open, trueDate: end }, true, undefined) : undefined;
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
