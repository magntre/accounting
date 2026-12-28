import type { PoolClient } from 'pg';
import type { BookedLater } from '../../../../libs/api/src/routes.ts';
import type { Day } from '../countries/tax.ts';
import { postingsByKey } from '../outbox/by-key.ts';

export type LateRow = {
  account: string;
  role: string | null;
  bank: boolean;
  code: string;
  name: string;
  date: Day;
  bookedOn: Day;
  kind: string;
  currency: string;
  debit: string;
};

export const bookedAfter = `p.true_date <= $2 AND p.posting_date > $2 AND p.state IN ('pending', 'booked')`;

export const billBookedAfter = (document: string, day: string) => `EXISTS (SELECT FROM ${postingsByKey('l', `${document}.tenant_id`, `'acc:bill/' || ${document}.id || '/1'`)}
  WHERE l.true_date <= ${day} AND l.posting_date > ${day} AND l.state IN ('pending', 'booked'))`;

export async function lateRows(client: PoolClient, tenant: string, date: Day): Promise<LateRow[]> {
  const { rows } = await client.query<LateRow>(
    `SELECT a.id AS account, a.role, b.account_id IS NOT NULL AS bank, a.code, a.name,
       p.true_date::text AS date, p.posting_date::text AS "bookedOn", p.kind, l.currency,
       sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS debit
     FROM postings p
     JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     LEFT JOIN bank_accounts b ON b.tenant_id = a.tenant_id AND b.account_id = a.id
     WHERE p.tenant_id = $1 AND ${bookedAfter}
       AND (b.account_id IS NOT NULL OR a.role IN ('receivable', 'payable', 'tax'))
       AND NOT EXISTS (SELECT FROM postings r WHERE p.kind = 'bill' AND r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND r.state IN ('pending', 'booked'))
     GROUP BY a.tenant_id, a.id, b.account_id, p.tenant_id, p.id, l.currency
     ORDER BY a.code, p.true_date, p.posting_date, p.created_at, p.id, l.currency`,
    [tenant, date],
  );
  return rows;
}

export function bookedLater(rows: LateRow[], owedByUs: boolean): BookedLater | undefined {
  const entries = rows
    .map(({ date, bookedOn, kind, currency, debit }) => ({
      date,
      bookedOn,
      kind,
      amount: { amount: String(owedByUs ? -BigInt(debit) : BigInt(debit)), currency },
    }))
    .filter(({ amount }) => amount.amount !== '0');
  if (!entries.length) return undefined;
  const sums = new Map<string, bigint>();
  for (const { amount } of entries) sums.set(amount.currency, (sums.get(amount.currency) ?? 0n) + BigInt(amount.amount));
  const totals = [...sums.keys()].sort().map((currency) => ({ amount: String(sums.get(currency)), currency }));
  return { entries, totals };
}

export function bankBookedLater(rows: LateRow[]) {
  const banks = Map.groupBy(
    rows.filter(({ bank }) => bank),
    ({ account }) => account,
  );
  return [...banks.values()].flatMap((own) => {
    const late = bookedLater(own, false);
    return late ? [{ code: own[0]!.code, name: own[0]!.name, ...late }] : [];
  });
}
