import { ApiError, type Api } from '../api.ts';
import { routes, type Money, type TaxLateItem, type TaxReturnFiling, type TaxReturnItem, type TaxReturnPreview, type TaxReturnRecord, type TaxReturns } from '../../../../../libs/api/src/routes.ts';

export const boxNumbers = ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'] as const;

const isMoney = (value: Money | undefined, currency: string) => typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && value.currency === currency;

const advices: Record<TaxLateItem['advice'], true> = { include: true, amend: true, reason_needed: true };

const isText = (value: unknown) => typeof value === 'string';

function isPreview(body: Partial<TaxReturnPreview> | undefined): body is TaxReturnPreview {
  if (!body) return false;
  const { currency, period } = body;
  if (typeof currency !== 'string' || !isText(body.id)) return false;
  const isItem = (item: TaxReturnItem) =>
    [item?.id, item?.date, item?.code].every(isText) &&
    [item.net, item.tax, item.gross].every((money) => isMoney(money, currency)) &&
    (item.description === null || isText(item.description)) &&
    (item.document === null || [item.document?.kind, item.document?.number, item.document?.party].every(isText));
  const isItems = (items: unknown) => Array.isArray(items) && items.every(isItem);
  return (
    [period?.start, period?.end, period?.due].every(isText) &&
    boxNumbers.every((box) => isMoney(body.boxes?.[box], currency)) &&
    isMoney(body.toPay, currency) &&
    isMoney(body.rounding, currency) &&
    isItems(body.lines) &&
    Array.isArray(body.late) &&
    body.late.every((group) => isText(group?.period?.end) && isItems(group.items) && group.items.every((item) => typeof item.included === 'boolean' && Object.hasOwn(advices, item.advice))) &&
    isItems(body.unclaimed) &&
    typeof body.unfiled?.count === 'number' &&
    isItems(body.unfiled.items) &&
    typeof body.uncodedLines === 'number' &&
    Array.isArray(body.warnings) &&
    body.warnings.every((warning) => isText(warning?.message)) &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    body.unsettled.postings.every((posting) => isText(posting?.state))
  );
}

export async function returnPreview(api: Api, periodEnd: string | undefined): Promise<TaxReturnPreview> {
  const body = (await api.post(`/${routes.taxReturnPreview}`, periodEnd === undefined ? {} : { periodEnd })) as Partial<TaxReturnPreview> | undefined;
  if (!isPreview(body) || (periodEnd !== undefined && body.period.end !== periodEnd)) throw new ApiError(502, 'bad_answer', '');
  return body;
}

const isTextOrNull = (value: unknown) => value === null || isText(value);

const isPeriod = (period: Partial<TaxReturnRecord['period']> | undefined) => [period?.start, period?.end].every(isText);

function hasState({ state, boxes, filedOn, requestedOn, decidedOn }: Partial<TaxReturnRecord>): boolean {
  if (state === 'external') return boxes === null;
  if (!boxNumbers.every((box) => isMoney(boxes?.[box], 'NZD'))) return false;
  if (state === 'filed') return isText(filedOn);
  if (state === 'requested') return isText(requestedOn);
  return (state === 'accepted' || state === 'declined') && isText(requestedOn) && isText(decidedOn);
}

function isRecord(record: Partial<TaxReturnRecord> | undefined): record is TaxReturnRecord {
  if (!record) return false;
  return (
    isText(record.id) &&
    isPeriod(record.period) &&
    hasState(record) &&
    [record.filedOn, record.reference, record.note].every(isTextOrNull)
  );
}

function asReturns(body: unknown): TaxReturns {
  const { returns, next } = (body ?? {}) as Partial<TaxReturns>;
  if (!Array.isArray(returns) || !returns.every(isRecord) || next === undefined || (next !== null && !isPeriod(next))) throw new ApiError(502, 'bad_answer', '');
  return { returns, next };
}

export async function taxReturns(api: Api): Promise<TaxReturns> {
  return asReturns(await api.get(`/${routes.taxReturns}`));
}

export async function fileReturn(api: Api, filing: TaxReturnFiling): Promise<TaxReturns> {
  return asReturns(await api.post(`/${routes.taxReturns}`, filing));
}
