import { routes, type Account, type Imported } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { Account, Imported };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const isAccount = (value: Partial<Account>) => typeof value?.code === 'string' && typeof value.name === 'string' && typeof value.type === 'string';

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

export async function chart(api: Api): Promise<readonly Account[]> {
  const body = (await api.get(`/${routes.accounts}`)) as { accounts?: Account[] } | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(isAccount)) throw badAnswer();
  return body.accounts;
}

export async function importChart(api: Api, file: Blob, dryRun: boolean): Promise<Imported> {
  const body = (await api.postCsv(`/${routes.accountsImport}${dryRun ? '?dryRun=true' : ''}`, file)) as Partial<Imported> | undefined;
  if (!isCount(body?.added) || !isCount(body?.renamed) || !isCount(body?.unchanged)) throw badAnswer();
  return body as Imported;
}
