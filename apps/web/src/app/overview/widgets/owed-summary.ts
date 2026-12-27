import { routes, type OwedSummary, type OwedSummarySide } from '../../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../../libs/web/src/api.ts';
import type { Api } from '../../api.ts';
import { money } from '../../documents/documents-view.ts';

export type Side = 'receivable' | 'payable';

const words = { receivable: ['invoice', 'invoices'], payable: ['bill', 'bills'] } as const;

const isTotal = (total: OwedSummarySide['totals'][number]) =>
  [total?.owing, total?.overdue].every((held) => typeof held?.currency === 'string' && typeof held.amount === 'string' && /^-?\d+$/.test(held.amount)) &&
  typeof total.count === 'number' &&
  typeof total.overdueCount === 'number';

const asked = new WeakMap<Api, Promise<unknown>>();

function summary(api: Api): Promise<unknown> {
  const pending = asked.get(api) ?? api.get(`/${routes.owedSummary}`).finally(() => asked.delete(api));
  asked.set(api, pending);
  return pending;
}

export async function owedSide(api: Api, side: Side): Promise<OwedSummarySide | null> {
  const body = await summary(api);
  const held = (body as Partial<OwedSummary> | null)?.[side];
  if (held === undefined && typeof (body as Partial<OwedSummary> | null)?.date === 'string') return null;
  if (!Array.isArray(held?.totals) || !held.totals.every(isTotal)) throw badAnswer();
  return held;
}

export const owedRows = ({ totals }: OwedSummarySide, side: Side, home: string) =>
  totals.map(({ currency, decimals, owing, count, overdue, overdueCount }) => ({
    currency,
    count: `${count} open ${words[side][count === 1 ? 0 : 1]}`,
    owing: money(owing, decimals, home),
    late: overdueCount ? `${money(overdue, decimals, home)} overdue on ${overdueCount} ${words[side][overdueCount === 1 ? 0 : 1]}` : '',
  }));
