import type { Levels } from '../../../../../libs/api/src/assistant-ticks.ts';
import { routes, type AssistantConnections, type AssistantRequest, type AssistantScope } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { AssistantRequest, AssistantScope };

const text = (value: unknown): value is string => typeof value === 'string';

const instant = (value: unknown) => text(value) && !Number.isNaN(Date.parse(value));

const at = (route: string, name: string, value: string) => `/${route.replace(name, encodeURIComponent(value))}`;

export async function asked(api: Api, request: string): Promise<AssistantRequest> {
  const body = (await api.get(at(routes.assistantRequestDetails, ':request', request))) as Partial<AssistantRequest> | undefined;
  const named = body?.name === null || text(body?.name);
  if (!named || !text(body?.client) || !text(body?.redirectHost) || typeof body?.local !== 'boolean' || !Array.isArray(body.scopes)) throw badAnswer();
  return body as AssistantRequest;
}

async function answered(answer: Promise<unknown>): Promise<string> {
  const redirect = ((await answer) as { redirect?: unknown } | undefined)?.redirect;
  if (!text(redirect) || !redirect.startsWith('https://')) throw badAnswer();
  return redirect;
}

export function allow(api: Api, request: string, code: string, ticked: AssistantScope[], levels: Levels): Promise<string> {
  return answered(api.post(at(routes.assistantRequestAllow, ':request', request), { code, ticked, levels }));
}

export function cancel(api: Api, request: string): Promise<string> {
  return answered(api.post(at(routes.assistantRequestCancel, ':request', request), {}));
}

export async function connections(api: Api): Promise<AssistantConnections> {
  const body = (await api.get(`/${routes.assistantConnections}`)) as Partial<AssistantConnections> | undefined;
  const address = body?.address === null || text(body?.address);
  const rows = Array.isArray(body?.connections) && body.connections.every((row) => text(row.id) && text(row.client) && text(row.user) && Array.isArray(row.scopes) && typeof row.levels === 'object' && row.levels !== null && instant(row.allowed) && instant(row.ends));
  if (!address || !rows) throw badAnswer();
  return body as AssistantConnections;
}

export async function allowMore(api: Api, id: string, code: string, levels: Levels): Promise<void> {
  await api.post(at(routes.assistantConnectionAllow, ':id', id), { code, levels });
}

export async function keep(api: Api, id: string): Promise<void> {
  await api.post(at(routes.assistantConnectionKeep, ':id', id), {});
}

export async function end(api: Api, id: string): Promise<void> {
  await api.delete(at(routes.assistantConnection, ':id', id));
}
