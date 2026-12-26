import { routes, type Authenticator, type Enrolled, type Enrolment, type Unlock } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { Authenticator, Enrolment };

const instant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

const isRefused = (value: Authenticator['refusedCodes'] | undefined) => value === null || (Number.isInteger(value?.count) && instant(value?.last));

export async function authenticator(api: Api): Promise<Authenticator> {
  const body = (await api.get(`/${routes.authenticator}`)) as Partial<Authenticator> | undefined;
  const flags = [body?.setUp, body?.enrolled, body?.enrolWithoutCode].every((flag) => typeof flag === 'boolean');
  const times = [body?.unlockedUntil, body?.waitUntil].every((time) => time === null || instant(time));
  if (!flags || !times || !isRefused(body?.refusedCodes)) throw badAnswer();
  return body as Authenticator;
}

export async function enrol(api: Api, code: string): Promise<Enrolment> {
  const body = (await api.post(`/${routes.authenticatorEnrol}`, code === '' ? {} : { code })) as Partial<Enrolment> | undefined;
  if (typeof body?.secret !== 'string' || typeof body.uri !== 'string' || !body.uri.startsWith('otpauth://')) throw badAnswer();
  return body as Enrolment;
}

export async function confirm(api: Api, code: string): Promise<boolean> {
  const body = (await api.post(`/${routes.authenticatorConfirm}`, { code })) as Partial<Enrolled> | undefined;
  if (typeof body?.replaced !== 'boolean') throw badAnswer();
  return body.replaced;
}

export async function unlock(api: Api, code: string): Promise<string> {
  const body = (await api.post(`/${routes.unlock}`, { code })) as Partial<Unlock> | undefined;
  if (!instant(body?.unlockedUntil)) throw badAnswer();
  return body.unlockedUntil;
}

export async function lock(api: Api): Promise<void> {
  await api.delete(`/${routes.unlock}`);
}

export async function dismissRefused(api: Api, through: string): Promise<void> {
  await api.post(`/${routes.authenticatorSeen}`, { through });
}
