import type { PartyTotals, PartyTotalsSide } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { sameName } from '../invoices/contacts.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { readGeneralLedger } from './general-ledger.ts';
import { currentPeriod, held as profitBooks, judgeRange, timeZoneOf } from './profit-and-loss.ts';
import { books } from './reports.ts';
import { compare, type Reads } from './trial-balance.ts';
import { yearStart } from './years.ts';

export type Counted = {
  type: 'income' | 'expense';
  date: string;
  entryId: string;
  side: 'SIDE_DEBIT' | 'SIDE_CREDIT' | 'SIDE_UNSPECIFIED';
  amount: string;
  currency: string;
};

export type Party = { entryId: string; key: string; name: string };

type Range = { from: string; to: string };
type Sums = { name: string | null; period: bigint; year: bigint };

const descending = (left: bigint, right: bigint) => (left < right ? 1 : left > right ? -1 : 0);

export function countedFrom(yearStart: string, opening: { date: string; profit: boolean } | null | undefined): string {
  return opening && !opening.profit && yearStart < opening.date ? opening.date : yearStart;
}

export function buildPartyTotals(
  lines: Counted[],
  parties: Party[],
  currency: string,
  period: Range,
  yearFrom: string,
): Pick<PartyTotals, 'sales' | 'spending' | 'unconverted'> {
  const byEntry = new Map(parties.map((party) => [party.entryId, party]));
  const sides = { income: new Map<string, Sums>(), expense: new Map<string, Sums>() };
  const unconverted = new Set<string>();
  for (const { type, date, entryId, side, amount, currency: held } of lines) {
    const inPeriod = date >= period.from && date <= period.to;
    const inYear = date >= yearFrom && date <= period.to;
    if (!inPeriod && !inYear) continue;
    if (held !== currency) {
      unconverted.add(held);
      continue;
    }
    const party = byEntry.get(entryId);
    const signed = (side === 'SIDE_CREDIT') === (type === 'income') ? BigInt(amount) : -BigInt(amount);
    const key = party?.key ?? '';
    const sums = sides[type].get(key) ?? { name: party?.name ?? null, period: 0n, year: 0n };
    if (party && sums.name !== null && compare(party.name, sums.name) < 0) sums.name = party.name;
    if (inPeriod) sums.period += signed;
    if (inYear) sums.year += signed;
    sides[type].set(key, sums);
  }
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const side = (found: Map<string, Sums>): PartyTotalsSide => {
    const rows = [...found.values()]
      .filter(({ period, year }) => period || year)
      .sort((a, b) => Number(a.name === null) - Number(b.name === null)
        || descending(a.year, b.year) || descending(a.period, b.period) || compare(a.name ?? '', b.name ?? ''));
    const total = (column: 'period' | 'year') => money(rows.reduce((sum, row) => sum + row[column], 0n));
    return {
      rows: rows.map(({ name, period, year }) => ({ name, period: money(period), year: money(year) })),
      total: { period: total('period'), year: total('year') },
    };
  };
  return { sales: side(sides.income), spending: side(sides.expense), unconverted: [...unconverted].sort() };
}

const contactName = (held: string, fallback: string) => `coalesce((SELECT c.name FROM contacts c
  WHERE c.tenant_id = $1 AND c.id = ${held}), ${fallback})`;

const documentName = contactName('d.contact_id', 'd.party');
const typedKeys = '^acc:(bill|inv)/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/1$';

export const partiesOfEntries = `WITH entries AS MATERIALIZED (
    SELECT p.entry_id, coalesce(o.id, p.id) AS origin, coalesce(o.external_id, p.external_id) AS key
      FROM postings p LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id
      WHERE p.tenant_id = $1 AND p.state = 'booked' AND p.entry_id = ANY($2)),
  found AS (
    SELECT e.entry_id, ${contactName('m.contact_id', 'm.contact_name')} AS name, 1 AS rank
      FROM entries e JOIN bank_matches m ON m.tenant_id = $1 AND m.posting_id = e.origin AND m.leg = 1
    UNION ALL SELECT e.entry_id, ${documentName}, 2 FROM entries e JOIN documents d ON d.tenant_id = $1
      AND d.id = CASE WHEN e.key ~ '${typedKeys}' THEN split_part(e.key, '/', 2)::uuid END
    UNION ALL SELECT e.entry_id, ${documentName}, 2 FROM entries e
      JOIN sent_invoices s ON s.tenant_id = $1 AND s.sale_key = e.key
      JOIN documents d ON d.tenant_id = $1 AND d.source_id = s.source_id
    UNION ALL SELECT e.entry_id, ${documentName}, 3 FROM entries e
      JOIN credit_notes c ON c.tenant_id = $1 AND c.posting_id = e.origin
      JOIN documents d ON d.tenant_id = $1 AND d.id = c.document_id)
  SELECT DISTINCT ON (entry_id) entry_id AS "entryId", ${sameName('name')} AS key, btrim(name) AS name
    FROM found WHERE btrim(name) <> '' ORDER BY entry_id, rank`;

export const importedWithin = `SELECT FROM history_imports
  WHERE tenant_id = $1 AND kind = 'tb' AND withdrawn_at IS NULL AND starts_on <= $3 AND ends_on >= $2 LIMIT 1`;

export async function partyTotals(
  database: Database,
  ledger: Pick<Reads, 'listAccountLines'>,
  tenant: string,
  { range, now, abandoned }: { range: Range | null; now: Date; abandoned?: () => boolean },
): Promise<PartyTotals | Refused> {
  const base = await profitBooks(database, tenant);
  if ('refused' in base) return base;
  const period = range ?? currentPeriod(today(await timeZoneOf(database, tenant), now), base.opening, base.history);
  if ('refused' in period) return period;
  if (!base.history.length) {
    return refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by' });
  }
  const start = yearStart(period.to, base.history);
  const yearFrom = countedFrom(start, base.opening);
  const from = period.from < yearFrom ? period.from : yearFrom;
  const unfit = judgeRange(period, base.opening, base.history) ?? judgeRange({ from: yearFrom, to: period.to }, base.opening, base.history);
  if (unfit) return unfit;
  const found = await books(database, tenant, period.to);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled, closedThrough } = found;
  const imported = await database.withTenant(tenant, (client) => client.query(importedWithin, [tenant, from, period.to]));
  if (imported.rowCount) {
    return refused({ code: 'imported_year', message: 'an imported year has no entries to name anyone by' });
  }
  const profit = chart.filter(({ type }) => type === 'income' || type === 'expense');
  const read = await readGeneralLedger(ledger, tenant, ledgerId, profit, { from, to: period.to, abandoned });
  if ('refused' in read) return read;
  const lines = read.read.map(({ account, line }) => ({
    type: account.type as Counted['type'],
    date: line.posting_date,
    entryId: line.entry_id,
    side: line.side,
    amount: line.amount,
    currency: line.currency,
  }));
  const entries = [...new Set(lines.map(({ entryId }) => entryId))];
  const parties = await database.withTenant(tenant, async (client) =>
    (await client.query<Party>(partiesOfEntries, [tenant, entries])).rows);
  return {
    from: period.from,
    to: period.to,
    yearFrom,
    currency,
    decimals: decimalsOf(currency) ?? null,
    ...buildPartyTotals(lines, parties, currency, period, yearFrom),
    unsettled,
    final: read.final,
    closedThrough,
  };
}
