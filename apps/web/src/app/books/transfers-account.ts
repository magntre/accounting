import type { Api } from '../api.ts';
import { chart, importChart, readRoles, saveRole, type Account } from './books-api.ts';

export const transfersAccountName = 'Money moving between your accounts';

const firstCode = 890;

function usable({ name, type, reserved, stopped }: Account): boolean {
  return name === transfersAccountName && (type === 'asset' || type === 'liability') && !reserved && !stopped;
}

function freeCode(accounts: readonly Account[]): string {
  const taken = new Set(accounts.map(({ code }) => code));
  let code = firstCode;
  while (taken.has(String(code))) code++;
  return String(code);
}

export async function addTransfersAccount(api: Api): Promise<Account | undefined> {
  const { roles, used } = await readRoles(api);
  if (roles.some(({ role, code }) => role === 'transfers' && code !== null)) return;
  const accounts = await chart(api);
  const found = accounts.find(usable);
  if (found && used.includes(found.code)) return found;
  let code = found?.code;
  if (code === undefined) {
    code = freeCode(accounts);
    await importChart(api, new Blob([`code,name,type\n${code},${transfersAccountName},asset\n`]), false);
  }
  await saveRole(api, 'transfers', code);
  return undefined;
}
