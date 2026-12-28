import { routes, type PayrollAccountChosen, type PayrollAccounts, type PayrollRole } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { PayrollAccounts, PayrollRole };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

export async function readPayAccounts(api: Api): Promise<PayrollAccounts> {
  const body = (await api.get(`/${routes.payrollAccounts}`)) as Partial<PayrollAccounts> | undefined;
  if (!Array.isArray(body?.accounts) || !Array.isArray(body.candidates)) throw badAnswer();
  return body as PayrollAccounts;
}

export async function savePayAccount(api: Api, role: PayrollRole, code: string): Promise<void> {
  const body = (await api.post(`/${routes.payrollAccounts}`, { role, code })) as Partial<PayrollAccountChosen> | undefined;
  if (typeof body?.changed !== 'boolean') throw badAnswer();
}
