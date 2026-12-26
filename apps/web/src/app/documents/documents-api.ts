import { routes, type DocumentDetail, type DocumentList, type DocumentPayment, type DocumentRow, type Money } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { DocumentDetail, DocumentRow };
export type Paid = Pick<DocumentDetail, 'decimals'> & { payments: DocumentPayment[] };
export type Kind = 'sales' | 'purchases';

const paths = {
  sales: { list: routes.salesInvoices, one: routes.salesInvoice },
  purchases: { list: routes.purchaseBills, one: routes.purchaseBill },
};

const text = (value: unknown): value is string => typeof value === 'string';

const isMoney = (money: Partial<Money> | undefined) => text(money?.amount) && /^-?\d{1,18}$/.test(money.amount) && text(money.currency);

export const isRow = (row: Partial<DocumentRow>) =>
  [row?.id, row?.number, row?.party, row?.date, row?.currency].every(text) &&
  (row.dueDate === null || text(row.dueDate)) &&
  typeof row.sent === 'boolean' &&
  (row.decimals === null || [0, 1, 2, 3, 4].includes(row.decimals as number)) &&
  [row.total, row.paid, row.owing, row.notBooked].every(isMoney);

export async function documentPage(api: Api, kind: Kind, before: string | null): Promise<DocumentList> {
  const query = before === null ? '' : `?before=${encodeURIComponent(before)}`;
  const body = (await api.get(`/${paths[kind].list}${query}`)) as Partial<DocumentList> | undefined;
  if (!Array.isArray(body?.documents) || !body.documents.every(isRow) || !(body.next === null || text(body.next))) throw badAnswer();
  return body as DocumentList;
}

export async function oneDocument(api: Api, kind: Kind, id: string): Promise<DocumentDetail> {
  const body = (await api.get(`/${paths[kind].one.replace(':id', encodeURIComponent(id))}`)) as Partial<DocumentDetail> | undefined;
  const paid = (payment: Partial<DocumentDetail['payments'][number]> | null) =>
    text(payment?.date) && isMoney(payment.amount) && ['bank', 'sender'].includes(payment.from as string) && ['booked', 'pending', 'not_booked', 'reversed'].includes(payment.booked as string);
  if (!body || !isRow(body) || !Array.isArray(body.payments) || !body.payments.every(paid)) throw badAnswer();
  return body as DocumentDetail;
}
