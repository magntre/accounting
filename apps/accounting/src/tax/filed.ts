import type { PoolClient } from 'pg';
import type { Day, Period } from '../countries/tax.ts';
import { dayAfter } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { periodHolding, type FiledPeriod } from './return-preview.ts';
import type { Registration } from './settings.ts';

export type Filed = FiledPeriod & { start: Day };

export async function filedReturns(client: PoolClient, tenant: string, found: Registration): Promise<Filed[]> {
  const { rows } = await client.query<Filed>(
    `SELECT period_start::text AS start, period_end::text AS "end" FROM tax_returns
     WHERE tenant_id = $1 AND registration_id = $2 ORDER BY period_end`,
    [tenant, found.id],
  );
  return rows;
}

export function nextToFile(found: Registration, filed: readonly Filed[]) {
  const ends = new Set(filed.map(({ end }) => end));
  let period = periodHolding(found, found.history[0].startsOn);
  while (!('refused' in period) && ends.has(period.end)) {
    period = periodHolding(found, dayAfter(period.end));
  }
  return period;
}

export function periodToPreview(
  found: Registration,
  chosen: Period,
  filed: readonly Filed[],
  asked: Day | undefined,
): Period | Refused {
  if (!filed.some(({ end }) => end === chosen.end)) return chosen;
  if (asked === undefined) return nextToFile(found, filed);
  return refused({ code: 'filed', message: 'a return for this period is already recorded' });
}
