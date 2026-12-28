import { routes, type PayRunDetail, type PayRunList, type PayRunSummary } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { PayRunDetail, PayRunList, PayRunSummary };

export async function payRuns(api: Api): Promise<PayRunList> {
  const body = (await api.get(`/${routes.payrollRuns}`)) as Partial<PayRunList> | undefined;
  if (!Array.isArray(body?.runs) || typeof body.total !== 'number') throw badAnswer();
  return body as PayRunList;
}

export async function payRun(api: Api, id: string): Promise<PayRunDetail> {
  const body = (await api.get(`/${routes.payrollRun.replace(':id', encodeURIComponent(id))}`)) as Partial<PayRunDetail> | undefined;
  if (typeof body?.state !== 'string' || !Array.isArray(body.lines) || !Array.isArray(body.replacedBy)) throw badAnswer();
  return body as PayRunDetail;
}
