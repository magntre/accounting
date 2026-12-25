import { ApiError, type Api } from '../api.ts';
import { routes, type Money, type TaxLateItem, type TaxReturnItem, type TaxReturnPreview } from '../../../../../libs/api/src/routes.ts';

export const boxNumbers = ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'] as const;

const isMoney = (value: Money | undefined, currency: string) => typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && value.currency === currency;

const advices: Record<TaxLateItem['advice'], true> = { include: true, amend: true, reason_needed: true };

const isText = (value: unknown) => typeof value === 'string';

function isPreview(body: Partial<TaxReturnPreview> | undefined): body is TaxReturnPreview {
  if (!body) return false;
  const { currency, period } = body;
  if (typeof currency !== 'string') return false;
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
