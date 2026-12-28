import { routes, type ReportLineAccounts, type ReportLineChosen } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { ReportLineAccounts };

export async function readReportLines(api: Api): Promise<ReportLineAccounts> {
  const body = (await api.get(`/${routes.reportLines}`)) as Partial<ReportLineAccounts> | undefined;
  if (!Array.isArray(body?.lines) || !Array.isArray(body.accounts)) throw badAnswer();
  return body as ReportLineAccounts;
}

export async function saveReportLine(api: Api, code: string, line: string | null): Promise<void> {
  const body = (await api.post(`/${routes.reportLines}`, { code, line })) as Partial<ReportLineChosen> | undefined;
  if (typeof body?.changed !== 'boolean') throw badAnswer();
}
