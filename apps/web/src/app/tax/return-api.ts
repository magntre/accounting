import { ApiError, type Api } from '../api.ts';
import { isMoved } from '../moved-words.ts';
import { routes, type Money, type TaxAmendmentAsked, type TaxOutcomePlan, type TaxLateChoice, type TaxLateItem, type TaxReturn, type TaxReturnDecision, type TaxReturnFiling, type TaxReturnItem, type TaxReturnPreview, type TaxReturnRecord, type TaxReturns, type TaxReturnWithdrawn } from '../../../../../libs/api/src/routes.ts';

export const boxNumbers = ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'] as const;

const isMoney = (value: Money | undefined, currency: string) => typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && value.currency === currency;

const advices: Record<TaxLateItem['advice'], true> = { include: true, amend: true, reason_needed: true };

const isText = (value: unknown) => typeof value === 'string';

function isItem(item: TaxReturnItem, currency: string): boolean {
  return (
    [item?.id, item?.date, item?.code].every(isText) &&
    [item.net, item.tax, item.gross].every((money) => isMoney(money, currency)) &&
    (item.description === null || isText(item.description)) &&
    (item.bankAccountId === undefined || (isText(item.bankAccountId) && isText(item.bankLineId))) &&
    (item.document === null || [item.document?.kind, item.document?.number, item.document?.party].every(isText))
  );
}

const areItems = (items: unknown, currency: string): items is TaxReturnItem[] => Array.isArray(items) && items.every((item) => isItem(item, currency));

function isPreview(body: Partial<TaxReturnPreview> | undefined): body is TaxReturnPreview {
  if (!body) return false;
  const { currency, period } = body;
  if (typeof currency !== 'string' || !isText(body.id)) return false;
  const isItems = (items: unknown) => areItems(items, currency);
  return (
    [period?.start, period?.end, period?.due].every(isText) &&
    boxNumbers.every((box) => isMoney(body.boxes?.[box], currency)) &&
    isMoney(body.toPay, currency) &&
    isMoney(body.rounding, currency) &&
    isMoved(body.moved) &&
    isItems(body.lines) &&
    Array.isArray(body.lateReasons) && body.lateReasons.every(isText) &&
    Array.isArray(body.late) &&
    body.late.every((group) => isText(group?.period?.end) && isItems(group.items) && group.items.every((item) => typeof item.included === 'boolean' && isText(item.ground) && Object.hasOwn(advices, item.advice))) &&
    isItems(body.unclaimed) &&
    typeof body.unfiled?.count === 'number' &&
    isItems(body.unfiled.items) &&
    typeof body.uncodedLines === 'number' &&
    Array.isArray(body.warnings) &&
    body.warnings.every((warning) => isText(warning?.message)) &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    body.unsettled.postings.every((posting) => isText(posting?.state)) &&
    Array.isArray(body.holding) &&
    body.holding.every((held) => [held?.what, held?.date, held?.state].every(isText))
  );
}

export async function returnPreview(api: Api, periodEnd: string | undefined, late: TaxLateChoice[] = []): Promise<TaxReturnPreview> {
  const body = (await api.post(`/${routes.taxReturnPreview}`, { ...(periodEnd !== undefined && { periodEnd }), ...(late.length > 0 && { late }) })) as Partial<TaxReturnPreview> | undefined;
  if (!isPreview(body) || (periodEnd !== undefined && body.period.end !== periodEnd)) throw new ApiError(502, 'bad_answer', '');
  return body;
}

const isTextOrNull = (value: unknown) => value === null || isText(value);

const isPeriod = (period: Partial<TaxReturnRecord['period']> | undefined) => [period?.start, period?.end].every(isText);

function hasState({ state, boxes, filedOn, requestedOn, decidedOn }: Partial<TaxReturnRecord>, currency: string): boolean {
  if (state === 'external') return boxes === null;
  if (!boxNumbers.every((box) => isMoney(boxes?.[box], currency))) return false;
  if (state === 'filed' || state === 'withdrawn') return isText(filedOn);
  if (state === 'requested') return isText(requestedOn);
  return (state === 'accepted' || state === 'declined') && isText(requestedOn) && isText(decidedOn);
}

function isRecord(record: Partial<TaxReturnRecord> | undefined, currency: string): record is TaxReturnRecord {
  if (!record) return false;
  return (
    isText(record.id) &&
    isPeriod(record.period) &&
    hasState(record, currency) &&
    [record.filedOn, record.reference, record.note].every(isTextOrNull)
  );
}

function asReturns(body: unknown, currency: string): TaxReturns {
  const { returns, next } = (body ?? {}) as Partial<TaxReturns>;
  if (!Array.isArray(returns) || !returns.every((record) => isRecord(record, currency)) || next === undefined || (next !== null && !isPeriod(next))) throw new ApiError(502, 'bad_answer', '');
  return { returns, next };
}

export async function taxReturns(api: Api, currency: string): Promise<TaxReturns> {
  return asReturns(await api.get(`/${routes.taxReturns}`), currency);
}

export async function fileReturn(api: Api, filing: TaxReturnFiling, currency: string): Promise<TaxReturns> {
  return asReturns(await api.post(`/${routes.taxReturns}`, filing), currency);
}

const at = (route: string, id: string) => `/${route.replace(':id', encodeURIComponent(id))}`;

export const taxReturnExportPath = (id: string) => at(routes.taxReturnExport, id);

export async function taxReturn(api: Api, id: string, currency: string): Promise<TaxReturn> {
  const body = (await api.get(at(routes.taxReturn, id))) as Partial<TaxReturn> | undefined;
  const { lines, late } = body ?? {};
  const listed =
    areItems(lines, currency) &&
    Array.isArray(late) &&
    late.every((group) => isPeriod(group?.period) && areItems(group.items, currency) && group.items.every((item) => isTextOrNull(item.reason) && (item.reasonBy === undefined || isText(item.reasonBy))));
  if (!listed || !isRecord(body, currency) || body.id !== id) throw new ApiError(502, 'bad_answer', '');
  return body as TaxReturn;
}

export async function untakenDues(api: Api, id: string, currency: string): Promise<readonly TaxReturnItem[]> {
  const { items } = ((await api.get(at(routes.taxReturnUntaken, id))) ?? {}) as { items?: unknown };
  if (!areItems(items, currency)) throw new ApiError(502, 'bad_answer', '');
  return items;
}

export async function requestAmendment(api: Api, id: string, asked: TaxAmendmentAsked, currency: string): Promise<TaxReturns> {
  return asReturns(await api.post(at(routes.taxAmendments, id), asked), currency);
}

export async function outcomePlan(api: Api, id: string): Promise<TaxOutcomePlan> {
  const body = (await api.get(at(routes.taxReturnOutcomePlan, id))) as TaxOutcomePlan | undefined;
  if (!body || !isMoved(body.moved)) throw new ApiError(502, 'bad_answer', '');
  return body;
}

export async function decideAmendment(api: Api, id: string, decision: TaxReturnDecision, currency: string): Promise<TaxReturns> {
  return asReturns(await api.post(at(routes.taxReturnOutcome, id), decision), currency);
}

export async function withdrawReturn(api: Api, id: string, withdrawal: TaxReturnWithdrawn & { code: string; bookOn?: string }, currency: string): Promise<TaxReturns> {
  return asReturns(await api.post(at(routes.taxReturnWithdraw, id), withdrawal), currency);
}
