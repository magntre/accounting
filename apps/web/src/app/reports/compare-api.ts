import { routes, type CompareEntries, type CompareEntryColumns, type Comparison, type CompareMatching, type CompareSetup, type GstComparison, type GstPeriods, type TaxPeriod, type TaxReturnItem } from '../../../../../libs/api/src/routes.ts';
import { badAnswer, type Api } from '../../../../../libs/web/src/api.ts';

export type { CompareEntries, CompareEntryColumns, Comparison, CompareMatching, CompareSetup, GstComparison, TaxPeriod };

const amounts = /^-?\d{1,30}$/;
const isAmount = (value: unknown) => typeof value === 'string' && amounts.test(value);
const isLine = (line: Comparison['differences'][number]) =>
  typeof line?.name === 'string' && [line.theirs, line.ours, line.explained].every(isAmount) && Array.isArray(line.open) && line.open.every((found) => typeof found?.of === 'string' && typeof found.link?.to === 'string');

const isComparison = (body: Partial<Comparison>, date: string) =>
  body.date === date &&
  [0, 1, 2, 3, 4].includes(body.decimals as number) &&
  Array.isArray(body.causes) &&
  body.causes.every((cause) => Array.isArray(cause?.found) && Array.isArray(cause.on) && cause.on.every(({ amount }) => isAmount(amount)) && (!cause.likely || isAmount(cause.likely.amount))) &&
  [body.differences, body.small].every((lines) => Array.isArray(lines) && lines.every(isLine)) &&
  Array.isArray(body.unmatched) &&
  body.unmatched.every(({ theirs }) => isAmount(theirs)) &&
  Array.isArray(body.pairs);

export async function compareSetup(api: Api): Promise<CompareSetup> {
  const body = (await api.get(`/${routes.compare}`)) as Partial<CompareSetup> | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(({ code, name }) => typeof code === 'string' && typeof name === 'string') || typeof body.matching !== 'object') throw badAnswer();
  return body as CompareSetup;
}

export async function saveMatching(api: Api, matching: CompareMatching): Promise<void> {
  await api.post(`/${routes.compareMatching}`, matching);
}

export async function runComparison(api: Api & { postCsv(path: string, file: Blob): Promise<unknown> }, date: string, file: Blob): Promise<Comparison> {
  const body = (await api.postCsv(`/${routes.compare}?${new URLSearchParams({ date })}`, file)) as Partial<Comparison> | undefined;
  if (!body || !isComparison(body, date)) throw badAnswer();
  return body as Comparison;
}

const isSide = (side: { day?: unknown; amount?: unknown } | undefined) => !side || (typeof side.day === 'string' && isAmount(side.amount));
const entryKinds: readonly CompareEntries['accounts'][number]['items'][number]['kind'][] = ['other_day', 'other_account', 'other_amount', 'not_here', 'not_there'];
const isEntry = (item: CompareEntries['accounts'][number]['items'][number]) => entryKinds.includes(item?.kind) && isSide(item.theirs) && isSide(item.ours) && (!item.ours || Array.isArray(item.ours.documents));

export async function runEntries(api: Api & { postCsv(path: string, file: Blob): Promise<unknown> }, date: string, codes: readonly string[], file: Blob): Promise<CompareEntries> {
  const body = (await api.postCsv(`/${routes.compareEntries}?${new URLSearchParams({ date, codes: codes.join(',') })}`, file)) as Partial<CompareEntries> | undefined;
  const good =
    body &&
    body.to === date &&
    [0, 1, 2, 3, 4].includes(body.decimals as number) &&
    Array.isArray(body.unmatched) &&
    Array.isArray(body.foreign) &&
    Array.isArray(body.accounts) &&
    body.accounts.every((account) => typeof account?.code === 'string' && isAmount(account.explained) && Array.isArray(account.items) && account.items.every(isEntry));
  if (!good) throw badAnswer();
  return body as CompareEntries;
}

const isPeriod = (period: Partial<TaxPeriod> | undefined): period is TaxPeriod => typeof period?.start === 'string' && typeof period.end === 'string';
const isItem = (item: TaxReturnItem) => typeof item?.date === 'string' && typeof item.code === 'string' && [item.gross?.amount, item.tax?.amount].every(isAmount);

export async function gstPeriods(api: Api): Promise<TaxPeriod[]> {
  const body = (await api.get(`/${routes.compareGstReturn}`)) as Partial<GstPeriods> | undefined;
  if (!Array.isArray(body?.periods) || !body.periods.every(isPeriod)) throw badAnswer();
  return body.periods;
}

export async function runGstComparison(api: Api, periodEnd: string, boxes: string): Promise<GstComparison> {
  const body = (await api.post(`/${routes.compareGstReturn}`, { periodEnd, boxes })) as Partial<GstComparison> | undefined;
  const good =
    body &&
    isPeriod(body.period) &&
    body.period.end === periodEnd &&
    typeof body.currency === 'string' &&
    [0, 1, 2, 3, 4].includes(body.decimals as number) &&
    Array.isArray(body.differences) &&
    body.differences.every(({ box, theirs, ours, small }) => typeof box === 'string' && isAmount(theirs) && isAmount(ours) && typeof small === 'boolean') &&
    [body.items, body.leftOut, body.unclaimed].every((items) => Array.isArray(items) && items.every(isItem)) &&
    [body.unfiled, body.uncoded, body.waiting].every(Number.isInteger);
  if (!good) throw badAnswer();
  return body as GstComparison;
}
