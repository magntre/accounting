import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { sameSupplierNumber } from './approve.ts';

export type Numbered = { id: string } | Refused | { unknown: true };

export async function numberBill(
  database: Database,
  tenant: string,
  { id, number }: { id: string; number: string },
  { by, now }: { by: Actor; now: Date },
): Promise<Numbered> {
  if (!isUuid(id)) return { unknown: true };
  return database.withTenant(tenant, async (client): Promise<Numbered> => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const { rows } = await client.query<{ number: string; party: string; contact: string | null }>(
      `SELECT number, party, contact_id AS contact FROM documents
       WHERE tenant_id = $1 AND id = $2 AND kind = 'bill' AND removed_at IS NULL`,
      [tenant, id],
    );
    const bill = rows.at(0);
    if (!bill) return { unknown: true };
    if (bill.number === number) return { id };
    if (bill.number) return refused({ code: 'numbered', message: 'this bill has a number already' });
    const other = await client.query(
      `SELECT FROM documents WHERE tenant_id = $1 AND id <> $2 AND ${sameSupplierNumber}`,
      [tenant, id, bill.party, number, bill.contact],
    );
    if (other.rowCount) return refused({ code: 'bill_exists', message: 'there is a bill of this supplier with this number' });
    await client.query('UPDATE documents SET number = $3 WHERE tenant_id = $1 AND id = $2', [tenant, id, number]);
    await record(client, { tenant, at: now, by, action: 'bill_numbered', subject: id });
    return { id };
  });
}
