import { accountRoles } from '../../../../../libs/api/src/account-roles.ts';
import type { Api } from '../api.ts';
import { chart, readRoles, type Account } from './books-api.ts';
import { addRoleAccounts, type Wanted } from './role-accounts.ts';

export const exchangeAccounts: readonly Wanted[] = [
  { role: 'fx_clearing', name: 'Money moving between currencies', type: 'asset', firstCode: 1310 },
  { role: 'fx_result', name: 'Exchange gains and losses', type: 'expense', firstCode: 5640 },
];

const exchange = /currenc|exchange|forex|\bfx\b/i;
const meant = { fx_clearing: /moving|clearing|between|transfer/i, fx_result: /gain|loss|difference|fluctuat/i };

export type Offer = { readonly wanted: Wanted; readonly accounts: readonly (Account & { readonly used: boolean })[] };

export async function exchangeOffers(api: Api): Promise<Offer[]> {
  const [{ roles, used }, accounts] = await Promise.all([readRoles(api), chart(api)]);
  const taken = new Set(roles.map(({ code }) => code));
  return exchangeAccounts.flatMap((wanted) => {
    if (roles.some((each) => each.role === wanted.role && each.code !== null)) return [];
    const types: readonly string[] = accountRoles[wanted.role].types;
    const words = meant[wanted.role as keyof typeof meant];
    const fitting = accounts.filter((account) => types.includes(account.type) && !account.reserved && !account.stopped && !taken.has(account.code) && !(wanted.role === 'fx_clearing' && used.includes(account.code)) && exchange.test(account.name) && words.test(account.name));
    return fitting.length ? [{ wanted, accounts: fitting.map((account) => ({ ...account, used: used.includes(account.code) })) }] : [];
  });
}

export const addExchangeAccounts = (api: Api): Promise<Account[]> => addRoleAccounts(api, exchangeAccounts);
