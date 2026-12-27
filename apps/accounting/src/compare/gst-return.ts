import type { ReturnBoxes } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { parseAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { books } from '../reports/reports.ts';
import { returnAsItStands } from '../tax/returns.ts';
import { cents, size } from './causes.ts';

export type BoxDifference = { box: string; theirs: bigint; ours: bigint };

function no(message: string): Refused {
  return refused({ code: 'bad_boxes', message });
}

export function judgeBoxes(text: string, { all, required, blank }: ReturnBoxes, currency: string): Map<string, bigint> | Refused {
  const typed = new Map<string, bigint>();
  for (const entry of text.split(',')) {
    const match = /^\s*(\d+)\s*=\s*(-?)([\d.]+)\s*$/.exec(entry);
    const amount = match ? parseAmount(match[3], currency) : undefined;
    if (!match || amount === undefined) {
      return no('each box is written as 5=11500.00, with a minus for a negative amount and no thousands separator, and boxes are separated by commas');
    }
    const [, box, minus] = match;
    if (!all.includes(box)) return no(`the return has no box ${box}: it has ${all.join(', ')}`);
    if (typed.has(box)) return no(`box ${box} is given twice`);
    typed.set(box, minus ? -amount : amount);
  }
  const missing = required.filter((box) => !typed.has(box));
  if (missing.length) return no(`give box ${missing.join(', ')} too`);
  for (const box of blank) if (!typed.has(box)) typed.set(box, 0n);
  return typed;
}

export function differingBoxes(theirs: ReadonlyMap<string, bigint>, ours: Record<string, bigint>, order: readonly string[]): BoxDifference[] {
  return order.flatMap((box) => {
    const typed = theirs.get(box);
    return typed === undefined || typed === ours[box] ? [] : [{ box, theirs: typed, ours: ours[box] }];
  });
}

export const smallDifference = ({ theirs, ours }: BoxDifference) => size(ours - theirs) <= cents;

export function takenAndLeft<T>(current: readonly T[], late: readonly { items: readonly { due: T; included: boolean }[] }[]) {
  const earlier = late.flatMap(({ items }) => items);
  const due = (included: boolean) => earlier.filter((item) => item.included === included).map((item) => item.due);
  return { items: [...current, ...due(true)], leftOut: due(false) };
}

export async function compareGstReturn(database: Database, tenant: string, periodEnd: string, boxes: string, now: Date) {
  const worked = await returnAsItStands(database, tenant, periodEnd, now);
  if ('refused' in worked) return worked;
  const { boxRules, preview, unfiled, uncoded } = worked;
  const { period, figures, current, late, unclaimed } = preview;
  const theirs = judgeBoxes(boxes, boxRules, figures.currency);
  if ('refused' in theirs) return theirs;
  const waiting = await books(database, tenant, period.end);
  if ('refused' in waiting) return waiting;
  return {
    period,
    currency: figures.currency,
    differences: differingBoxes(theirs, figures.boxes, boxRules.all),
    ...takenAndLeft(current, late),
    unclaimed,
    unfiled,
    uncoded,
    waiting: waiting.unsettled.count,
  };
}

export type ComparedReturn = Exclude<Awaited<ReturnType<typeof compareGstReturn>>, Refused>;
