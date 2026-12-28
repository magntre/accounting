import type { Api } from '../api.ts';
import type { Account } from './books-api.ts';
import { addRoleAccounts, type Wanted } from './role-accounts.ts';

export const exchangeAccounts: readonly Wanted[] = [
  { role: 'fx_clearing', name: 'Money moving between currencies', type: 'asset', firstCode: 1310 },
  { role: 'fx_result', name: 'Exchange gains and losses', type: 'expense', firstCode: 5640 },
];

export const addExchangeAccounts = (api: Api): Promise<Account[]> => addRoleAccounts(api, exchangeAccounts);
