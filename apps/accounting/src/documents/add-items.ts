import type { OpeningItemList, OpeningItems } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { compared } from './compared.ts';
import { openList, planItems, saveItems, type Planned } from './open-items.ts';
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

export async function itemList(database: Database, tenant: string): Promise<OpeningItemList | Refused> {
  const list = await openList(database, tenant);
  if ('refused' in list) return list;
  const { currency, compared: beside } = list;
  const items = list.items.map(({ id, kind, number, party, date, gross, currency, kept }) => ({ id, kind, number, party, date, gross: { amount: gross, currency }, kept }));
  if (!beside) return { items };
  const move = await planOpeningGst(database, tenant);
  return {
    items,
    compared: { sides: compared({ ...beside, currency }), gstDiffers: beside.totals.taxPending !== beside.opening.taxPending, gstToMove: !!move },
  };
}
