import { ApiError, type Api } from '../api.ts';

export interface BankAccount {
  readonly id: string;
  readonly label: string;
  readonly currency: string;
  readonly decimals: number;
}

export interface Money {
  readonly amount: string;
  readonly currency: string;
}

export interface BankLine {
  readonly id: string;
  readonly date: string;
  readonly amount: Money;
  readonly description: string;
  readonly excluded: string | null;
}

export interface LinePage {
  readonly lines: readonly BankLine[];
  readonly next: string | null;
}

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const isAccount = (value: Partial<BankAccount>) =>
  typeof value?.id === 'string' && typeof value.label === 'string' && typeof value.currency === 'string' && [0, 1, 2, 3, 4].includes(value.decimals ?? -1);

const isDay = (value: string | undefined) => {
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
};

const isLine = (value: Partial<BankLine>, currency: string) =>
  typeof value?.id === 'string' && isDay(value.date) && typeof value.amount?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount.amount) && value.amount.currency === currency && typeof value.description === 'string' && (value.excluded === null || typeof value.excluded === 'string');

export async function bankAccounts(api: Api): Promise<readonly BankAccount[]> {
  const body = (await api.get('/api/bank/accounts')) as { accounts?: BankAccount[] } | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(isAccount)) throw badAnswer();
  return body.accounts;
}

export async function bankLines(api: Api, account: BankAccount, before: string | null): Promise<LinePage> {
  const query = before === null ? '' : `?before=${encodeURIComponent(before)}`;
  const body = (await api.get(`/api/bank/accounts/${encodeURIComponent(account.id)}/lines${query}`)) as Partial<LinePage> | undefined;
  if (!Array.isArray(body?.lines) || !body.lines.every((line) => isLine(line, account.currency)) || (body.next !== null && (typeof body.next !== 'string' || body.next === ''))) throw badAnswer();
  return body as LinePage;
}
