import { accountRoles, type AccountRole } from '../../../../../libs/api/src/account-roles.ts';
import type { Api } from '../api.ts';
import { chart, importChart, readRoles, saveRole, type Account } from './books-api.ts';

export type Wanted = { readonly role: AccountRole; readonly name: string; readonly type: string; readonly firstCode: number };

function usable({ name, type, reserved, stopped }: Account, wanted: Wanted): boolean {
  const types: readonly string[] = accountRoles[wanted.role].types;
  return name === wanted.name && types.includes(type) && !reserved && !stopped;
}

function freeCode(accounts: readonly Account[], firstCode: number): string {
  const taken = new Set(accounts.map(({ code }) => code));
  let code = firstCode;
  while (taken.has(String(code))) code++;
  return String(code);
}

export async function addAccountFor(api: Api, wanted: Wanted, accounts: readonly Account[]): Promise<string> {
  const code = freeCode(accounts, wanted.firstCode);
  await importChart(api, new Blob([`code,name,type\n${code},${wanted.name},${wanted.type}\n`]), false);
  return code;
}

export async function addRoleAccounts(api: Api, wanted: readonly Wanted[]): Promise<Account[]> {
  const { roles, used } = await readRoles(api);
  const missing = wanted.filter(({ role }) => !roles.some((chosen) => chosen.role === role && chosen.code !== null));
  const held: Account[] = [];
  for (const each of missing) {
    const accounts = await chart(api);
    const found = accounts.find((account) => usable(account, each));
    if (found && used.includes(found.code)) {
      held.push(found);
      continue;
    }
    await saveRole(api, each.role, found?.code ?? (await addAccountFor(api, each, accounts)));
  }
  return held;
}
