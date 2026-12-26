import type { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import type { JournalUndoPlan } from '../../../../libs/api/src/routes.ts';
import { bookingDay, dayToName, type Late } from './first-open-day.ts';
import { movedPlan } from './late.ts';
import type { Original } from './reversal.ts';

export async function movedUndo(database: Database, tenant: string, original: Original, late: Late): Promise<JournalUndoPlan | Refused> {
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
