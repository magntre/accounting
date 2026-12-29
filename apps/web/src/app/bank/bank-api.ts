import { routes, type BankAccountView, type BankLine, type BankLines, type HeldDecision, type HeldLine, type LineExclusion } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { linePath } from './coding-api.ts';

export type { BankLine };

export type BankAccount = Pick<BankAccountView, 'id' | 'label' | 'currency' | 'decimals'>;

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const isAccount = (value: Partial<BankAccount>) =>
  typeof value?.id === 'string' && typeof value.label === 'string' && typeof value.currency === 'string' && [0, 1, 2, 3, 4].includes(value.decimals ?? -1);

export const isDay = (value: string | undefined) => {
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
};

const codingStates: readonly string[] = ['pending', 'booked', 'conflicted'] satisfies NonNullable<BankLine['coding']>['state'][];

const isCoding = (value: BankLine['coding'] | undefined) => value === null || (codingStates.includes(value?.state ?? '') && (value?.late === undefined || value.late === true));

const isMark = (value: unknown) => value === undefined || value === true;

const isOpen = (value: number | null | undefined) => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);

const isLine = (value: Partial<BankLine>, currency: string) =>
  typeof value?.id === 'string' && isDay(value.date) && typeof value.amount?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount.amount) && value.amount.currency === currency && typeof value.description === 'string' && (value.excluded === null || typeof value.excluded === 'string') && typeof value.held === 'boolean' && isMark(value.gone) && isMark(value.changed) && isCoding(value.coding);

export async function bankAccounts(api: Api): Promise<readonly BankAccount[]> {
  const body = (await api.get(`/${routes.bankAccounts}`)) as { accounts?: BankAccount[] } | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(isAccount)) throw badAnswer();
  return body.accounts;
}

export async function bankLines(api: Api, account: BankAccount, before: string | null, onlyOpen: boolean, holding: string | null = null): Promise<BankLines> {
  const asked = new URLSearchParams({ ...(onlyOpen && { open: 'true' }), ...(before !== null && { before }), ...(holding !== null && { line: holding }) });
  const query = asked.size ? `?${asked}` : '';
  const body = (await api.get(`/${routes.bankLines.replace(':id', encodeURIComponent(account.id))}${query}`)) as Partial<BankLines> | undefined;
  if (!Array.isArray(body?.lines) || !body.lines.every((line) => isLine(line, account.currency)) || (body.next !== null && (typeof body.next !== 'string' || body.next === '')) || !isOpen(body.open) || !isOpen(body.held) || typeof body.newer !== 'boolean') throw badAnswer();
  return body as BankLines;
}

export async function heldCandidates(api: Api, line: string, currency: string): Promise<readonly BankLine[]> {
  const body = (await api.get(linePath(routes.heldLine, line))) as Partial<HeldLine> | undefined;
  if (!Array.isArray(body?.candidates) || !body.candidates.every((each) => isLine(each, currency))) throw badAnswer();
  return body.candidates;
}

export async function decideHeld(api: Api, line: string, same: string | null): Promise<void> {
  await api.post(linePath(routes.heldLine, line), { same } satisfies HeldDecision);
}

export async function markLine(api: Api, line: string, reason: string | null): Promise<void> {
  const body = (await api.post(linePath(routes.bankLineExcluded, line), { reason } satisfies LineExclusion)) as Partial<LineExclusion> | undefined;
  if (body?.reason !== reason) throw badAnswer();
}
