import { routes, type GatewayChosen, type Gateways } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { Gateways };
export type Choice = { readonly gateway: string; readonly currency: string; readonly code: string };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

export async function readGateways(api: Api): Promise<Gateways> {
  const body = (await api.get(`/${routes.gateways}`)) as Partial<Gateways> | undefined;
  if (!Array.isArray(body?.gateways) || !Array.isArray(body.accounts)) throw badAnswer();
  return body as Gateways;
}

export async function saveGateway(api: Api, choice: Choice): Promise<void> {
  const body = (await api.post(`/${routes.gateways}`, choice)) as Partial<GatewayChosen> | undefined;
  if (typeof body?.changed !== 'boolean') throw badAnswer();
}
