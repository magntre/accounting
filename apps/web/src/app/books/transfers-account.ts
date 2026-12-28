import type { Api } from '../api.ts';
import type { Account } from './books-api.ts';
import { addRoleAccounts } from './role-accounts.ts';

export const transfersAccountName = 'Money moving between your accounts';

export async function addTransfersAccount(api: Api): Promise<Account | undefined> {
  const [held] = await addRoleAccounts(api, [{ role: 'transfers', name: transfersAccountName, type: 'asset', firstCode: 890 }]);
  return held;
}
