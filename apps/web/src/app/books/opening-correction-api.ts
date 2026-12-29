import { routes, type OpeningCorrection, type OpeningCorrectionPlan } from '../../../../../libs/api/src/routes.ts';
import type { Api } from '../api.ts';
import { badAnswer, isMoney } from './books-api.ts';

export type { OpeningCorrection, OpeningCorrectionPlan };

const isRow = (row: Partial<OpeningCorrection['rows'][number]>) =>
  typeof row?.code === 'string' && (row.side === 'debit' || row.side === 'credit') && isMoney(row.amount) && (row.home === undefined || isMoney(row.home));

export type Asked = { date: string; csv: string };

export async function correctable(api: Api): Promise<OpeningCorrection> {
  const body = (await api.get(`/${routes.openingCorrection}`)) as Partial<OpeningCorrection> | undefined;
  if (typeof body?.date !== 'string' || typeof body.replaces !== 'string' || !Array.isArray(body.rows) || !body.rows.every(isRow)) throw badAnswer();
  return body as OpeningCorrection;
}

export async function planCorrection(api: Api, asked: Asked): Promise<OpeningCorrectionPlan> {
  const body = (await api.post(`/${routes.openingCorrection}?dryRun=true`, asked)) as Partial<OpeningCorrectionPlan> | undefined;
  if (typeof body?.replaces !== 'string' || !Array.isArray(body.changes) || !Array.isArray(body.reconciled)) throw badAnswer();
  return body as OpeningCorrectionPlan;
}

export async function saveCorrection(api: Api, asked: Asked & { replaces: string; reason: string; code: string }): Promise<void> {
  await api.post(`/${routes.openingCorrection}`, asked);
}
