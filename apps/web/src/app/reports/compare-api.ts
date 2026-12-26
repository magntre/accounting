import { routes, type Comparison, type CompareMatching, type CompareSetup } from '../../../../../libs/api/src/routes.ts';
import { badAnswer, type Api } from '../../../../../libs/web/src/api.ts';

export type { Comparison, CompareMatching, CompareSetup };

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
