import { planReversal, saveReversal } from '../books/reversal.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import type { Credited } from './credits.ts';

export type CreditUndo = { document: string; credit: string; bookOn?: string; lockedThrough?: string };

export async function undoCredit(
  database: Database,
  send: Send | null,
  tenant: string,
  of: Credited,
  { document, credit, bookOn, lockedThrough }: CreditUndo,
  { by, now }: { by: Actor; now: Date },
): Promise<{ id: string } | Refused | undefined> {
  if (!isUuid(document) || !isUuid(credit)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ key: string }>(
      `SELECT p.external_id AS key FROM credit_notes n
       JOIN documents d ON d.tenant_id = n.tenant_id AND d.id = n.document_id AND d.kind = $4 AND d.removed_at IS NULL
       JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id AND p.state <> 'refused'
       WHERE n.tenant_id = $1 AND n.document_id = $2 AND n.id = $3`,
      [tenant, document, credit, of],
    );
    return rows.at(0);
  });
  if (!found) return undefined;
  const original = await planReversal(database, tenant, found.key);
  if ('refused' in original) return original;
  if (original.undone) return { id: credit };
  const event = { tenant, at: now, by, action: 'undone' as const, subject: credit };
  const saved = await saveReversal(database, tenant, original, (client) => record(client, event), { bookOn, lockedThrough });
  if (typeof saved !== 'string') return saved;
  await send?.(tenant);
  return { id: credit };
}
