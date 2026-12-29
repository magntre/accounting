import { ApiError, type Api } from '../api.ts';
import { routes, type Money, type TaxAccountCheck } from '../../../../../libs/api/src/routes.ts';

const isMoney = (money: Money | undefined) => typeof money?.amount === 'string' && /^-?\d{1,30}$/.test(money.amount) && typeof money.currency === 'string';

const isList = <Row>(rows: Row[] | undefined, is: (row: Row) => boolean) => Array.isArray(rows) && rows.every(is);

const isCheck = (body: Partial<TaxAccountCheck>, date: string) =>
  body.date === date &&
  typeof body.account?.code === 'string' &&
  typeof body.account.name === 'string' &&
  [body.balance, body.opening, body.dues, body.rounding, body.coded].every(isMoney) &&
  isList(body.movements, (row) => typeof row?.date === 'string' && typeof row.entryId === 'string' && isMoney(row.amount)) &&
  isList(body.others, (row) => typeof row?.date === 'string' && typeof row.key === 'string' && isMoney(row.amount)) &&
  isList(body.returns, (row) => typeof row?.period?.start === 'string' && typeof row.period.end === 'string' && isMoney(row.toPay) && isMoney(row.difference) && (row.settled === null || typeof row.settled?.date === 'string')) &&
  (body.pending === null ||
    ([body.pending?.ledger, body.pending?.documents, body.pending?.difference].every(isMoney) &&
      (body.pending?.deposits === undefined || isMoney(body.pending.deposits)) &&
      Number.isSafeInteger(body.pending?.unlisted) &&
      isList(body.pending?.by, (row) => typeof row?.id === 'string' && (row.kind === 'invoice' || row.kind === 'bill') && typeof row.number === 'string' && typeof row.party === 'string' && typeof row.date === 'string' && isMoney(row.amount)))) &&
  (!body.closingRounding || isList(body.closingRounding, (row) => typeof row?.id === 'string' && (row.kind === 'invoice' || row.kind === 'bill') && typeof row.number === 'string' && typeof row.credit === 'string' && typeof row.date === 'string' && isMoney(row.amount))) &&
  (!body.bookedLater || (isList(body.bookedLater.entries, (row) => isMoney(row?.amount)) && isList(body.bookedLater.totals, isMoney))) &&
  typeof body.unsettled?.count === 'number' &&
  Array.isArray(body.unsettled.postings);

export async function taxAccountCheck(api: Api, date: string): Promise<TaxAccountCheck> {
  const body = (await api.get(`/${routes.taxAccount}?date=${encodeURIComponent(date)}`)) as Partial<TaxAccountCheck> | undefined;
  if (!body || !isCheck(body, date)) throw new ApiError(502, 'bad_answer', '');
  return body as TaxAccountCheck;
}
