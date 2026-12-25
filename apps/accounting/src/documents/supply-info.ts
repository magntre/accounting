import type { PoolClient } from 'pg';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';

export type Held = { documentId: string; heldOn: string };
export type Recording = { document: string; heldOn: string; by: Actor; now: Date };

async function judged(client: PoolClient, tenant: string, { document, heldOn, now }: Recording): Promise<Held | Refused | undefined> {
  const { rows } = await client.query<{ zone: string; unheld: boolean; recorded: string | null }>(
    `SELECT b.time_zone AS zone, s.held_on::text AS recorded,
       EXISTS (SELECT FROM tax_rows t
         WHERE t.tenant_id = d.tenant_id AND t.document_id = d.id AND t.supply_info <> 'held') AS unheld
     FROM documents d
     JOIN books b ON b.tenant_id = d.tenant_id
     LEFT JOIN supply_information s ON s.tenant_id = d.tenant_id AND s.document_id = d.id
     WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = 'bill' AND d.removed_at IS NULL`,
    [tenant, document],
  );
  const bill = rows.at(0);
  if (!bill) return undefined;
  if (heldOn > today(bill.zone, now)) {
    return refused({ code: 'bad_date', column: 'heldOn', message: 'the day it was held is not after today' });
  }
  const done = { documentId: document.toLowerCase(), heldOn };
  if (bill.recorded === heldOn) return done;
  if (bill.recorded || !bill.unheld) {
    return refused({ code: 'held_already', message: 'the supply information of this bill is held already, or it has no tax' });
  }
  return done;
}

export async function recordSupplyInfo(database: Database, tenant: string, asked: Recording): Promise<Held | Refused | undefined> {
  const { document, heldOn, by, now } = asked;
  if (!isDate(heldOn)) return refused({ code: 'bad_date', column: 'heldOn', message: 'a date is written YYYY-MM-DD' });
  if (!isUuid(document)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const done = await judged(client, tenant, asked);
    if (!done || 'refused' in done) return done;
    const { rowCount } = await client.query(
      'INSERT INTO supply_information (tenant_id, document_id, held_on) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [tenant, document, heldOn],
    );
    if (rowCount) await record(client, { tenant, at: now, by, action: 'supply_info_recorded', subject: done.documentId });
    return done;
  });
}
