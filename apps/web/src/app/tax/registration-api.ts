import { routes, type TaxPeriodChoice, type TaxPeriodNext, type TaxPeriodRequest, type TaxRegistrationRequest, type TaxRegistrationState } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { TaxPeriodNext, TaxRegistrationState };

export type Asked = Readonly<TaxRegistrationRequest>;
export type ChangeAsked = Readonly<TaxPeriodRequest>;
export type Shown = TaxRegistrationState & { change: TaxPeriodChoice | null };

function read(body: unknown): TaxRegistrationState {
  const found = body as Partial<TaxRegistrationState> | undefined;
  if (!Array.isArray(found?.history) || typeof found.declined !== 'boolean' || found.unpaidAccount === undefined || typeof found.takeBack !== 'boolean') {
    throw new ApiError(502, 'bad_answer', '');
  }
  return found as TaxRegistrationState;
}

export const taxRegistration = async (api: Api) => read(await api.get(`/${routes.taxRegistration}`));
export const registerForTax = async (api: Api, asked: Asked) => read(await api.post(`/${routes.taxRegistration}`, asked));
export const declineTax = async (api: Api) => read(await api.post(`/${routes.taxNotRegistered}`, {}));
export const takeBackRegistration = async (api: Api) => read(await api.post(`/${routes.taxRegistrationTakeBack}`, {}));
export async function periodChoice(api: Api): Promise<TaxPeriodChoice> {
  const found = (await api.get(`/${routes.taxFilingPeriod}`)) as Partial<TaxPeriodChoice> | undefined;
  if (!Array.isArray(found?.ends) || found.fromRegistration === undefined || found.last === undefined) throw new ApiError(502, 'bad_answer', '');
  return found as TaxPeriodChoice;
}

export async function nextFilingPeriods(api: Api, asked: ChangeAsked): Promise<TaxPeriodNext> {
  const found = (await api.post(`/${routes.taxFilingPeriodNext}`, asked)) as Partial<TaxPeriodNext> | undefined;
  if (found?.periods?.length !== 2 || typeof found.due !== 'string') throw new ApiError(502, 'bad_answer', '');
  return found as TaxPeriodNext;
}

export const changeFilingPeriod = async (api: Api, asked: ChangeAsked) => read(await api.post(`/${routes.taxFilingPeriod}`, asked));
export const takeBackFilingPeriod = async (api: Api, from: string) => read(await api.post(`/${routes.taxFilingPeriodTakeBack}`, { from }));
