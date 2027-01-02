import type { PoolClient } from 'pg';
import { shareOf } from '../bank/allocation.ts';
import type { HeldKind } from '../bank/money-held.ts';
import type { TaxCode } from '../countries/tax.ts';
import { stillHeld, stillUsed } from './held-standing.ts';

export type Sums = { net: bigint; tax: bigint; gross: bigint };
export type TaxOf = Sums & { home: Sums };

export type Source = { amount: bigint; home: bigint; row?: TaxOf };
export type Used = { amount: bigint; home: bigint; row: TaxOf };

export function takenFrom(source: Source, used: Used, amount: bigint): { home: bigint; row?: TaxOf } {
  const upTo = (whole: bigint) => shareOf(whole, used.amount + amount, source.amount);
  const sums = (whole: Sums, before: Sums): Sums => {
    const tax = upTo(whole.tax) - before.tax;
    const gross = upTo(whole.gross) - before.gross;
    return { net: gross - tax, tax, gross };
  };
  const row = source.row && { ...sums(source.row, used.row), home: sums(source.row.home, used.row.home) };
  return { home: upTo(source.home) - used.home, ...(row && { row }) };
}

export type Found = Source & {
  kind: HeldKind;
  currency: string;
  contact: string | null;
  date: string;
  state: string;
  stands: boolean;
  taxRow: {
    direction: TaxCode['direction'];
    code: string;
    reason: string | null;
    rate: (string | null)[];
  } | null;
};

type SumColumns = 'net' | 'tax' | 'gross' | 'homeNet' | 'homeTax' | 'homeGross';

const rowSums = (row: Record<SumColumns, string>): TaxOf => ({
  net: BigInt(row.net),
  tax: BigInt(row.tax),
  gross: BigInt(row.gross),
  home: { net: BigInt(row.homeNet), tax: BigInt(row.homeTax), gross: BigInt(row.homeGross) },
});

const heldColumns = `h.kind, h.currency, h.amount::text AS amount, h.home_amount::text AS home, m.contact_id AS contact,
  coalesce(p.true_date, p.posting_date)::text AS date, p.state, ${stillHeld('h')} AS stands`;

export const needsRegistration = (source: Source, registered: boolean) => source.row !== undefined && !registered;

export async function heldSource(client: PoolClient, tenant: string, match: string, position: number): Promise<Found | undefined> {
  const { rows } = await client.query<
    Record<SumColumns, string> & Omit<Found, 'amount' | 'home' | 'row' | 'taxRow'> & Record<'amount' | 'home', string> & {
      direction: TaxCode['direction'] | null; code: string; reason: string | null;
      rateQuoted: string | null; rateQuote: string | null; rateDate: string | null; rateSource: string | null;
    }
  >(
    `SELECT ${heldColumns}, t.direction, t.code, t.reason, t.net::text AS net, t.tax::text AS tax, t.gross::text AS gross,
       t.home_net::text AS "homeNet", t.home_tax::text AS "homeTax", t.home_gross::text AS "homeGross",
       t.rate_quoted::text AS "rateQuoted", t.rate_quote AS "rateQuote", t.rate_date::text AS "rateDate", t.rate_source AS "rateSource"
     FROM money_held h
     JOIN bank_matches m ON m.tenant_id = h.tenant_id AND m.id = h.match_id
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     LEFT JOIN tax_rows t ON t.tenant_id = h.tenant_id AND t.match_id = h.match_id AND t.position = h.position
     WHERE h.tenant_id = $1 AND h.match_id = $2 AND h.position = $3`,
    [tenant, match, position],
  );
  const found = rows.at(0);
  if (!found) return undefined;
  const { kind, currency, contact, date, state, stands, direction, code, reason } = found;
  const taxed = direction !== null && code !== 'outside';
  return {
    ...{ kind, currency, contact, date, state, stands, amount: BigInt(found.amount), home: BigInt(found.home) },
    ...(taxed && { row: rowSums(found) }),
    taxRow: taxed ? { direction, code, reason, rate: [found.rateQuoted, found.rateQuote, found.rateDate, found.rateSource] } : null,
  };
}

export async function usedOf(client: PoolClient, tenant: string, match: string, position: number): Promise<Used> {
  const sum = (column: string) => `coalesce(sum(${column}), 0)::text`;
  const { rows } = await client.query<Record<SumColumns | 'amount' | 'home', string>>(
    `SELECT ${sum('u.amount')} AS amount, ${sum('u.home_amount')} AS home,
       ${sum('-t.net')} AS net, ${sum('-t.tax')} AS tax, ${sum('-t.gross')} AS gross,
       ${sum('-t.home_net')} AS "homeNet", ${sum('-t.home_tax')} AS "homeTax", ${sum('-t.home_gross')} AS "homeGross"
     FROM money_held_use u
     LEFT JOIN tax_rows t ON t.tenant_id = u.tenant_id AND t.match_id = u.match_id AND t.position = u.position
     WHERE u.tenant_id = $1 AND u.held_match_id = $2 AND u.held_position = $3 AND ${stillUsed('u')}`,
    [tenant, match, position],
  );
  const found = rows[0]!;
  return { amount: BigInt(found.amount), home: BigInt(found.home), row: rowSums(found) };
}
