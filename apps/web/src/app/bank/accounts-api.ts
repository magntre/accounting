import { dateFormats } from '../../../../../libs/api/src/bank-text.ts';
import { routes, type BankAccountAdded, type BankAccountView, type BankBalance, type BankBalances, type BankMapping, type BankMappingBody, type NewBankAccountRequest, type Opening } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { bankAccounts, isDay } from './bank-api.ts';

export type { BankAccountView, BankBalance, BankMapping, NewBankAccountRequest };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const text = (value: unknown): value is string => typeof value === 'string' && value !== '';

const isView = (value: Partial<BankAccountView>) => text(value.code) && isDay(value.firstDate) && [null, 'call', 'term'].includes(value.kind as string | null);

const isMoney = (value: BankBalance['books'] | undefined) => value === null || (typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && text(value.currency));

const isTime = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

const isBalance = (value: Partial<BankBalance>) =>
  text(value?.id) && isMoney(value.books) && (value.bank === null || (isMoney(value.bank?.amount) && value.bank?.amount !== null && isTime(value.bank?.at))) && (value.pulledAt === null || isTime(value.pulledAt));

const isColumns = (value: unknown) => {
  const two = value as { in?: unknown; out?: unknown } | null | undefined;
  return text(value) || (text(two?.in) && text(two.out));
};

export const isMapping = (value: Partial<BankMapping> | undefined): value is BankMapping =>
  Number.isSafeInteger(value?.skip) && text(value?.date?.column) && dateFormats.some((format) => format === value.date?.format) && isColumns(value.amount) && Array.isArray(value.description) && value.description.every(text);

const mappingPath = (id: string) => `/${routes.bankMapping.replace(':id', encodeURIComponent(id))}`;

function mappingIn(body: unknown): BankMapping {
  const mapping = (body as Partial<BankMappingBody> | undefined)?.mapping;
  if (!isMapping(mapping)) throw badAnswer();
  return mapping;
}

export async function accountViews(api: Api): Promise<readonly BankAccountView[]> {
  const accounts = (await bankAccounts(api)) as readonly BankAccountView[];
  if (!accounts.every(isView)) throw badAnswer();
  return accounts;
}

export async function balances(api: Api): Promise<readonly BankBalance[]> {
  const body = (await api.get(`/${routes.bankBalances}`)) as Partial<BankBalances> | undefined;
  if (!Array.isArray(body?.balances) || !body.balances.every(isBalance)) throw badAnswer();
  return body.balances;
}

export async function openingStands(api: Api): Promise<boolean> {
  const body = (await api.get(`/${routes.opening}`)) as Partial<Opening> | undefined;
  if (body?.opening === undefined) throw badAnswer();
  return body.opening !== null && !body.opening.reversed && body.opening.state !== 'refused';
}

export async function addAccount(api: Api, account: NewBankAccountRequest): Promise<void> {
  const body = (await api.post(`/${routes.bankAccounts}`, account)) as Partial<BankAccountAdded> | undefined;
  if (!text(body?.id) || !isDay(body.firstDate)) throw badAnswer();
}

export async function readMapping(api: Api, id: string): Promise<BankMapping> {
  return mappingIn(await api.get(mappingPath(id)));
}

export async function saveMapping(api: Api, id: string, mapping: BankMapping): Promise<void> {
  mappingIn(await api.post(mappingPath(id), { mapping }));
}
