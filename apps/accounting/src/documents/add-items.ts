import type { OpeningItems } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { compared } from './compared.ts';
import { planItems, saveItems, type Planned } from './open-items.ts';
import { planOpeningGst } from './opening-gst.ts';

type Asked = { bytes: Uint8Array; dryRun: boolean; user: string; now: Date };

export async function addItems(database: Database, tenant: string, { bytes, dryRun, user, now }: Asked): Promise<OpeningItems | Refused> {
  const planned = dryRun
    ? await planItems(database, tenant, bytes)
    : await saveItems(database, tenant, bytes, { by: { user }, now });
  if ('refused' in planned) return planned;
  return answerOf(planned, dryRun ? undefined : await planOpeningGst(database, tenant));
}

export function answerOf(planned: Planned, move: object | undefined): OpeningItems {
  const { added, known, contacts, totals, opening } = planned;
  return {
    added: added.length,
    known,
    contacts,
    sides: compared(planned),
    gstDiffers: totals.taxPending !== opening.taxPending,
    gstToMove: !!move,
  };
}
