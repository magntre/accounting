import type { Unsettled } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { billBookedAfter } from './booked-later.ts';
import { noRole } from '../tax/missing-role.ts';
import { heldAt, type Held } from './fx-position.ts';
import { reversedBy, unbookedStates } from './owed.ts';
import { books } from './reports.ts';
import type { ChartAccount, Reads } from './trial-balance.ts';

type Totals = { currency: string; debits: string | bigint; credits: string | bigint };

export type Mismatch = { currency: string; ledger: bigint; records: bigint };

export type Repriced = { booking: string; currency: string; date: string; used: string; now: string };

export type FxCheck = { date: string; mismatches: Mismatch[]; repriced: Repriced[]; unsettled: Unsettled };

export function expectedClearing(held: Held[], home: string): Map<string, bigint> {
  const expected = new Map<string, bigint>();
  const add = (currency: string, amount: bigint) => expected.set(currency, (expected.get(currency) ?? 0n) + amount);
  for (const { kind, currency, balance, carried } of held) {
    const side = kind === 'payable' ? -1n : 1n;
    add(currency, -side * balance);
    add(home, side * carried);
  }
  return expected;
}

export function mismatches(records: ReadonlyMap<string, bigint>, totals: Totals[]): Mismatch[] {
  const ledger = new Map<string, bigint>();
  for (const { currency, debits, credits } of totals) {
    ledger.set(currency, (ledger.get(currency) ?? 0n) + BigInt(debits) - BigInt(credits));
  }
  return [...new Set([...records.keys(), ...ledger.keys()])]
    .sort()
    .map((currency) => ({ currency, ledger: ledger.get(currency) ?? 0n, records: records.get(currency) ?? 0n }))
    .filter((found) => found.ledger !== found.records);
}

export function fxCheckLines({ date, mismatches: found, repriced, unsettled }: FxCheck): string[] {
  const shown = (minor: bigint, currency: string) => `${formatAmount(minor, currency)} ${currency}`;
  return [
    ...found.map(
      ({ currency, ledger, records }) =>
        `clearing in ${currency} at ${date}: the ledger has ${shown(ledger, currency)}, the records expect ${shown(records, currency)}`,
    ),
    ...(found.length ? [] : [`the clearing account agrees with the records at ${date}`]),
    ...repriced.map(
      ({ booking, currency, date: day, used, now }) => `${booking} was booked at ${used} for ${currency} on ${day}, the table now has ${now}`,
    ),
    ...(unsettled.count
      ? [`${unsettled.count} postings up to ${date} are not booked, a difference may be theirs: ${unsettled.postings.map(({ key }) => key).join(', ')}`]
      : []),
  ];
}

const repricedRows = `WITH latest AS (SELECT DISTINCT ON (currency, rate_date) currency, rate_date, quoted, quote FROM rates
    WHERE tenant_id = $1 ORDER BY currency, rate_date, number DESC),
  used AS (
    SELECT DISTINCT p.external_id AS booking, m.currency, m.rate_date, m.rate_quoted, m.rate_quote FROM money_movements m
      JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
      WHERE m.tenant_id = $1 AND p.posting_date <= $2 AND p.state NOT IN ${unbookedStates}
        AND p.reverses_posting_id IS NULL AND NOT ${reversedBy('p')}
    UNION ALL
    SELECT d.kind || coalesce(' ' || nullif(d.number, ''), ' with no number, ' || d.party || ' of ' || d.document_date), d.currency, d.rate_date, d.rate_quoted, d.rate_quote FROM documents d
      WHERE d.tenant_id = $1 AND d.removed_at IS NULL AND d.document_date <= $2 AND NOT ${billBookedAfter('d', '$2')})
  SELECT u.booking, u.currency, u.rate_date::text AS date, trim_scale(u.rate_quoted)::text || ' ' || u.rate_quote AS used,
    trim_scale(l.quoted)::text || ' ' || l.quote AS now
  FROM used u JOIN latest l ON l.currency = u.currency AND l.rate_date = u.rate_date
  WHERE (u.rate_quoted, u.rate_quote) IS DISTINCT FROM (l.quoted, l.quote)
  ORDER BY u.rate_date, u.booking`;

export async function fxCheck(database: Database, ledger: Pick<Reads, 'getBalance'>, tenant: string, date: string): Promise<FxCheck | Refused> {
  const found = await books<ChartAccount & { role: string | null }>(database, tenant, date);
  if ('refused' in found) return found;
  const { ledgerId, currency: home, chart, unsettled } = found;
  const clearing = chart.find(({ role }) => role === 'fx_clearing');
  if (!clearing) return refused(noRole('fx_clearing'));
  const balance = clearing.ledgerAccount ? await ledger.getBalance(tenant, ledgerId, clearing.ledgerAccount, date) : { totals: [] };
  return database.withTenant(tenant, async (client) => ({
    date,
    mismatches: mismatches(expectedClearing(await heldAt(client, tenant, date, home), home), balance.totals),
    repriced: (await client.query<Repriced>(repricedRows, [tenant, date])).rows,
    unsettled,
  }));
}
