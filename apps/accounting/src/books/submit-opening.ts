import type { Opening as OpeningView, OpeningPlan } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { planOpening, saveOpening, type Opening } from './opening-balances.ts';
import { listAccounts, openingEntry } from './views.ts';

export type Send = (tenant: string) => Promise<unknown>;

export const delivered = (served: string | null, tenant: string) => served === null || served === tenant;

export const onlyFor =
  (served: string | null, send: Send): Send =>
  async (tenant) =>
    delivered(served, tenant) ? send(tenant) : undefined;

export type Submission = {
  tenant: string;
  user: string;
  date: string;
  bytes: Uint8Array;
  difference: unknown;
  dryRun: boolean;
};

async function described(database: Database, tenant: string, plan: Opening): Promise<OpeningPlan> {
  const codes = new Map((await listAccounts(database, tenant)).map(({ id, code }) => [id, code]));
  const money = (amount: bigint, currency = plan.currency) => ({ amount: String(amount), currency });
  return {
    date: plan.date,
    lines: plan.lines.map(({ account, side, amount, currency, held }) => ({
      code: codes.get(account)!,
      side,
      amount: money(amount, currency),
      ...(held && { home: money(held.home) }),
    })),
    debits: money(plan.debits),
    credits: money(plan.credits),
    difference: money(plan.difference),
  };
}

export async function submitOpening(
  database: Database,
  send: Send | null,
  { tenant, user, date, bytes, difference, dryRun }: Submission,
): Promise<Pick<OpeningView, 'opening'> | OpeningPlan | Refused> {
  const plan = await planOpening(database, tenant, { date, bytes, now: new Date() });
  if ('refused' in plan) return plan;
  if (dryRun) return described(database, tenant, plan);
  const balanced = !plan.difference && difference === undefined;
  if (!balanced && difference !== String(plan.difference)) {
    return refused({ code: 'difference', message: 'the difference is not the one the file has' });
  }
  const posting = await saveOpening(database, tenant, plan, { user });
  if (typeof posting !== 'string') return posting;
  await send?.(tenant);
  return { opening: await openingEntry(database, tenant, posting) };
}
