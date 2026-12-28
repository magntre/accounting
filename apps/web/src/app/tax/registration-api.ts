import { routes, type TaxRegistrationRequest, type TaxRegistrationState } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { TaxRegistrationState };

export type Asked = Readonly<TaxRegistrationRequest>;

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
