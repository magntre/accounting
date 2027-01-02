import { dueCode } from './adjustment.ts';
import { paidBeforeIssue } from '../documents/tax-day.ts';
import type { PoolClient } from 'pg';
import type { Day, Period } from '../countries/tax.ts';
import { dayAfter } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { periodHolding, type FiledPeriod } from './return-preview.ts';
import { settingsOn, type Registration } from './settings.ts';
import { stands } from './stands.ts';
import { latestCodingSupply, latestSupply } from './supply.ts';

export const supplyJoins = `${latestSupply('t')}
  ${latestCodingSupply('t')}
  LEFT JOIN LATERAL ${paidBeforeIssue('t', 'd')} paid_early ON true`;

export const heldLater = 'coalesce(s.held_on, k.held_on)';

export const countsOn = `greatest(least(d.due_date, paid_early.day), CASE WHEN t.supply_info <> 'held' OR (s.withdrawn AND t.supply_info IS NOT NULL) THEN ${heldLater} END)`;

export const countedOn = `coalesce(i.counted_on, ${countsOn})`;

export const counts = (f: string) => `(${stands(f)} AND (${f}.state <> 'requested' OR EXISTS (SELECT FROM return_decisions x
  WHERE x.tenant_id = ${f}.tenant_id AND x.return_id = ${f}.id AND x.outcome = 'accepted')))`;

export const latestBoxes = (versions: string) => `SELECT DISTINCT ON (r.period_end) r.period_start::text AS start,
    r.period_end::text AS "end",
    CASE WHEN EXISTS (SELECT FROM tax_returns o WHERE o.tenant_id = r.tenant_id
      AND o.registration_id = r.registration_id AND o.period_end = r.period_end AND o.state = 'external')
    THEN NULL ELSE r.boxes END AS boxes
  FROM tax_returns r
  WHERE r.tenant_id = $1 AND r.registration_id = $2 AND ${counts('r')} ${versions}
  ORDER BY r.period_end, r.version DESC`;

export type Filed = FiledPeriod & { start: Day };

type Row = { start: Day; end: Day; boxes: Record<string, string> | null };
type Taken = { date: Day; code: string; tax: string };

export function figuresOf(found: Registration, returns: readonly Row[], taken: readonly Taken[]): Filed[] {
  return returns.map(({ start, end, boxes }) => {
    if (!boxes) return { start, end };
    const dated = settingsOn(found, end);
    const signs = new Map(
      'refused' in dated ? [] : found.country.tax.codes(dated.settings).map(({ code, direction }) => [code, direction]),
    );
    const carried = taken.reduce((sum, { date, code, tax }) => {
      if (date < start || date > end) return sum;
      const raised = signs.get(code) === 'purchase' ? -BigInt(tax) : BigInt(tax);
      return raised > 0n ? sum + raised : sum;
    }, 0n);
    const figures = { currency: 'NZD', toPay: BigInt(boxes['15']), outputTax: BigInt(boxes['10']), carried };
    return { start, end, figures };
  });
}

export async function isFiled(client: PoolClient, tenant: string, found: Registration, end: Day): Promise<boolean> {
  const { rows } = await client.query<{ filed: boolean }>(
    `SELECT EXISTS(SELECT FROM tax_returns r
       WHERE r.tenant_id = $1 AND r.registration_id = $2 AND r.period_end = $3 AND ${counts('r')}) AS filed`,
    [tenant, found.id, end],
  );
  return rows[0].filed;
}

export async function filedReturns(client: PoolClient, tenant: string, found: Registration): Promise<Filed[]> {
  const returns = await client.query<Row>(
    latestBoxes(''),
    [tenant, found.id],
  );
  const taken = await client.query<Taken>(
    `SELECT ${countedOn}::text AS date, ${dueCode('d', 't')} AS code, d.home_tax::text AS tax
     FROM return_items i
     JOIN tax_returns f ON f.tenant_id = i.tenant_id AND f.id = i.return_id
     JOIN tax_dues d ON d.tenant_id = i.tenant_id AND d.id = i.due_id
     JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
     ${supplyJoins}
     WHERE i.tenant_id = $1 AND i.released_at IS NULL AND ${counts('f')} AND ${countedOn} < f.period_start`,
    [tenant],
  );
  return figuresOf(found, returns.rows, taken.rows);
}

export function nextToFile(found: Registration, filed: readonly Filed[]) {
  const ends = new Set(filed.map(({ end }) => end));
  let period = periodHolding(found, found.history[0].startsOn);
  while (!('refused' in period) && ends.has(period.end)) {
    period = periodHolding(found, dayAfter(period.end));
  }
  return period;
}

export function unfiledPeriods(found: Registration, filed: readonly Filed[], today: Day): Period[] {
  const ends = new Set(filed.map(({ end }) => end));
  const periods: Period[] = [];
  let period = periodHolding(found, found.history[0]?.startsOn ?? today);
  while (!('refused' in period) && period.start <= today) {
    if (!ends.has(period.end)) periods.unshift(period);
    period = periodHolding(found, dayAfter(period.end));
  }
  return periods;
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
