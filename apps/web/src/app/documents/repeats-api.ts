import type { BillRepeat, BillRepeatList } from '../../../../../libs/api/src/routes.ts';
import { routes } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { draftLines, optional, text } from './drafts-api.ts';

export type { BillRepeat };

const isRepeat = (repeat: Partial<BillRepeat> | null) =>
  [repeat?.id, repeat?.supplier, repeat?.currency, repeat?.first].every(text) &&
  [repeat?.reference, repeat?.note, repeat?.last].every(optional) &&
  [repeat?.revision, repeat?.day, repeat?.everyMonths].every(Number.isSafeInteger) &&
  (repeat?.dueDays === null || Number.isSafeInteger(repeat?.dueDays)) &&
  typeof repeat?.stopped === 'boolean' &&
  draftLines(repeat.lines);

export async function repeatList(api: Api): Promise<BillRepeat[]> {
  const body = (await api.get(`/${routes.purchaseRepeats}`)) as Partial<BillRepeatList> | undefined;
  if (!Array.isArray(body?.repeats) || !body.repeats.every(isRepeat)) throw badAnswer();
  return body.repeats;
}

export async function stopRepeat(api: Api, id: string): Promise<void> {
  await api.post(`/${routes.purchaseRepeatStop.replace(':id', encodeURIComponent(id))}`, {});
}
