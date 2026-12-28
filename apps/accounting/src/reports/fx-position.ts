import type { PoolClient } from 'pg';
import type { FxPosition, FxPositionKind, FxPositionRow, Money } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { creditsOnceBooked } from '../documents/credited.ts';
import type { Stored } from '../fx/guard.ts';
import { halfDown, toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { decimalsOf } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { inForce, notInBooks } from '../documents/unheld.ts';
import { openedOn, reversedBy, unbookedStates } from './owed.ts';
import { books } from './reports.ts';
import { billBookedAfter } from './booked-later.ts';

export type Held = { kind: FxPositionKind; code: string; name: string; currency: string; balance: bigint; carried: bigint };

export type ForeignDocument = Record<'total' | 'home' | 'paid' | 'released' | 'collected' | 'unvalued' | 'credited' | 'creditedHome', string> & {
  kind: 'invoice' | 'bill';
  currency: string;
};

export type Control = { role: string; code: string; name: string };

const controls = { invoice: { kind: 'receivable', role: 'receivable' }, bill: { kind: 'payable', role: 'payable' } } as const;

const order: readonly FxPositionKind[] = ['account', 'receivable', 'payable'];

export function documentBalances(documents: ForeignDocument[], accounts: Control[]): Held[] {
  const sums = new Map<string, Held>();
  for (const document of documents) {
    const { kind, role } = controls[document.kind];
    const { currency } = document;
    const columns = ['total', 'home', 'paid', 'released', 'collected', 'unvalued', 'credited', 'creditedHome'] as const;
    const [total, home, paid, released, collected, unvalued, credited, creditedHome] = columns.map((column) => BigInt(document[column]));
    const account = accounts.find((control) => control.role === role);
    const key = `${kind} ${currency}`;
    const sum = sums.get(key) ?? { kind, code: account?.code ?? '', name: account?.name ?? role, currency, balance: 0n, carried: 0n };
    sum.balance += total! - paid! - collected! - credited!;
    sum.carried += home! - released! - creditedHome! - (total! && halfDown(home! * unvalued!, total!));
    sums.set(key, sum);
  }
  return [...sums.values()];
}

const standsOpen = ({ balance, carried }: Held) => balance !== 0n || carried !== 0n;

export function buildPosition(
  held: Held[],
  rates: ReadonlyMap<string, Stored>,
  home: string,
): Pick<FxPosition, 'rows' | 'difference'> | Refused {
  const money = (amount: bigint, currency: string): Money => ({ amount: String(amount), currency });
  const rows: FxPositionRow[] = [];
  let all = 0n;
  const sorted = held
    .filter(standsOpen)
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) || a.code.localeCompare(b.code) || a.currency.localeCompare(b.currency),
    );
  for (const { kind, code, name, currency, balance, carried } of sorted) {
    const rate = rates.get(currency)!;
    const value = toHome({ minor: balance, currency }, rate, home);
    if (!value) return refused({ code: 'too_large', message: `the ${currency} value is too large` });
    const difference = kind === 'payable' ? carried - value.minor : value.minor - carried;
    all += difference;
    rows.push({
      kind,
      code,
      name,
      currency,
      decimals: decimalsOf(currency) ?? null,
      balance: money(balance, currency),
      carried: money(carried, home),
      rate: rate.quoted,
      quote: rate.quote,
      rateDate: rate.date,
      source: rate.source,
      value: money(value.minor, home),
      difference: money(difference, home),
    });
  }
  return { rows, difference: money(all, home) };
}

const moved = `SELECT a.code, a.name, m.currency, sum(m.foreign_amount)::text AS balance, sum(m.home_amount)::text AS carried
  FROM money_movements m
  JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
  JOIN accounts a ON a.tenant_id = m.tenant_id AND a.id = m.account_id
  WHERE m.tenant_id = $1 AND p.posting_date <= $2 AND p.state NOT IN ${unbookedStates}
  GROUP BY a.id, a.code, a.name, m.currency`;

const standing = `p.posting_date <= $2 AND p.state NOT IN ${unbookedStates} AND NOT ${reversedBy('p')}`;

const open = `SELECT d.kind, d.currency, CASE WHEN sale.unheld THEN '0' ELSE coalesce(line.total, 0)::text END AS total,
    CASE WHEN sale.unheld THEN '0' ELSE coalesce(line.home, 0)::text END AS home,
    coalesce(bank.paid, 0)::text AS paid, (coalesce(bank.released, 0) + coalesce(gateway.released, 0))::text AS released,
    coalesce(gateway.collected, 0)::text AS collected, coalesce(gateway.unvalued, 0)::text AS unvalued,
    coalesce(credit.gross, 0)::text AS credited, coalesce(credit.home, 0)::text AS "creditedHome"
  FROM (${inForce(`document_date <= $2 AND currency <> $3
      AND (settled_on IS NULL OR settled_on > $2) AND NOT ${billBookedAfter('documents', '$2')}`)}) d
  CROSS JOIN LATERAL (SELECT ${notInBooks('d')} AS unheld) sale
  CROSS JOIN LATERAL (SELECT sum(l.gross) AS total, sum(l.home_gross) AS home FROM document_lines l
    WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id) line
  CROSS JOIN LATERAL (SELECT sum(a.amount) AS paid, sum(a.home_released) AS released FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
    JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
    WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id AND ${standing}) bank
  CROSS JOIN LATERAL (SELECT sum(i.amount) AS collected, sum(i.home_released) AS released,
      sum(i.amount) FILTER (WHERE i.home_released IS NULL) AS unvalued FROM invoice_payments i
    JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
    WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND i.paid_on <= $2 AND ${standing}) gateway
  CROSS JOIN LATERAL (SELECT sum(c.gross) AS gross, sum(c.home_gross) AS home FROM (${creditsOnceBooked}) c
    WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id AND c.posting_date <= $2
      AND NOT ${reversedBy('c', 'posting_id')}) credit`;

export async function heldAt(client: PoolClient, tenant: string, date: string, home: string): Promise<Held[]> {
  const accounts = await client.query<Record<'code' | 'name' | 'currency' | 'balance' | 'carried', string>>(moved, [tenant, date]);
  const roles = await client.query<Control>(
    `SELECT role, code, name FROM accounts WHERE tenant_id = $1 AND role IN ('receivable', 'payable')`,
    [tenant],
  );
  const documents = await client.query<ForeignDocument>(open, [tenant, date, home]);
  return [
    ...accounts.rows.map(({ balance, carried, ...account }) => ({
      kind: 'account' as const,
      ...account,
      balance: BigInt(balance),
      carried: BigInt(carried),
    })),
    ...documentBalances(documents.rows, roles.rows),
  ];
}

export async function fxPosition(
  database: Database,
  tenant: string,
  date: string,
  maxAgeDays: number,
): Promise<FxPosition | Refused> {
  const found = await books(database, tenant, date);
  if ('refused' in found) return found;
  const { currency: home, unsettled, closedThrough } = found;
  return database.withTenant(tenant, async (client) => {
    const opened = (await client.query<{ date: string }>(openedOn, [tenant])).rows.at(0)?.date;
    if (opened && date < opened) return refused({ code: 'before_opening', message: `the books start on ${opened}` });
    const held = await heldAt(client, tenant, date, home);
    const rates = new Map<string, Stored>();
    const missing: Refusal[] = [];
    for (const currency of new Set(held.filter(standsOpen).map((each) => each.currency))) {
      const rate = await rateOn(client, tenant, currency, date, maxAgeDays);
      if ('refused' in rate) missing.push(...rate.refused);
      else rates.set(currency, rate);
    }
    if (missing.length) return refusedAll(missing);
    const built = buildPosition(held, rates, home);
    return 'refused' in built ? built : { date, currency: home, ...built, unsettled, closedThrough };
  });
}
