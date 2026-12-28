import { routes, type TaxElsewhere, type TaxElsewhereRequest } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { TaxElsewhere };

function read(body: unknown): TaxElsewhere {
  const found = body as Partial<TaxElsewhere> | undefined;
  if (!Array.isArray(found?.periods) || found.next === undefined) throw new ApiError(502, 'bad_answer', '');
  return found as TaxElsewhere;
}

export const taxElsewhere = async (api: Api) => read(await api.get(`/${routes.taxElsewhere}`));

export async function recordElsewhere(api: Api, through: string): Promise<void> {
  const asked: TaxElsewhereRequest = { through };
  await api.post(`/${routes.taxElsewhere}`, asked);
}
