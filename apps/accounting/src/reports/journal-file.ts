import type { PoolClient } from 'pg';
import type { Cell } from '../csv.ts';
import { balanceDates } from '../books/balance-dates.ts';
import { today } from '../dates.ts';
import type { JournalLine } from './journal-walk.ts';
import { dayBefore } from './trial-balance.ts';
import { yearStart, type BalanceMonth } from './years.ts';

export type Account = { ledgerAccount: string; code: string; name: string };
export type Said = { key: string; description: string; contacts: string; documents: string };

const order = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export function journalOrder(lines: JournalLine[], accounts: Account[]): JournalLine[] {
  const codes = new Map(accounts.map((account) => [account.ledgerAccount, account.code]));
  const code = (line: JournalLine) => codes.get(line.account_id) ?? '';
  return lines.toSorted(
    (a, b) =>
      order(a.posting_date, b.posting_date) || order(a.entry_id, b.entry_id) || order(b.side, a.side) || order(code(a), code(b)),
  );
}

export function journalRows(
  lines: JournalLine[],
  accounts: Account[],
  said: Said[],
  money: (minor: bigint, currency: string) => Cell,
  unit: (currency: string) => string,
): Cell[][] {
  const named = new Map(accounts.map((account) => [account.ledgerAccount, account]));
  const about = new Map(said.map((posted) => [posted.key, posted]));
  return lines.map((line) => {
    const posted = about.get(line.entry_external_id);
    const amount = money(BigInt(line.amount), line.currency);
    const debit = line.side === 'SIDE_DEBIT';
    return [
      line.posting_date,
      line.entry_id,
      named.get(line.account_id)?.code ?? '',
      named.get(line.account_id)?.name ?? '',
      posted?.description ?? '',
      posted?.contacts ?? '',
      posted?.documents ?? '',
      unit(line.currency),
      debit ? amount : '',
      debit ? '' : amount,
    ];
  });
}

export function balanceDays(first: string, today: string, history: readonly BalanceMonth[]): string[] {
  const days = [today];
  if (!history.length) return days;
  for (let end = dayBefore(yearStart(today, history)); end >= first; end = dayBefore(yearStart(end, history))) days.unshift(end);
  return days;
}

export function trialBalanceRows(
  lines: JournalLine[],
  accounts: Account[],
  days: string[],
  money: (minor: bigint, currency: string) => Cell,
  unit: (currency: string) => string,
): Cell[][] {
  const named = new Map(accounts.map((account) => [account.ledgerAccount, account]));
  return days.flatMap((day) => {
    const nets = new Map<string, { account?: Account; currency: string; net: bigint }>();
    for (const { account_id, currency, side, amount, posting_date } of lines) {
      if (posting_date > day) continue;
      const key = `${account_id} ${currency}`;
      const held = nets.get(key) ?? { account: named.get(account_id), currency, net: 0n };
      nets.set(key, held);
      held.net += side === 'SIDE_DEBIT' ? BigInt(amount) : -BigInt(amount);
    }
    return [...nets.values()]
      .filter(({ net }) => net !== 0n)
      .sort((a, b) => order(a.account?.code ?? '', b.account?.code ?? '') || order(a.currency, b.currency))
      .map(({ account, currency, net }) => [
        day,
        account?.code ?? '',
        account?.name ?? '',
        unit(currency),
        net > 0n ? money(net, currency) : '',
        net < 0n ? money(-net, currency) : '',
      ]);
  });
}

const saidOf = `WITH asked AS (
    SELECT p.external_id AS key, p.reverses_posting_id IS NOT NULL AS reversal, o.id, o.tenant_id, o.kind, o.external_id AS posted
    FROM postings p JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = coalesce(p.reverses_posting_id, p.id)
    WHERE p.tenant_id = $1 AND p.external_id = ANY($2) AND p.state IN ('booked', 'pending')),
  linked AS (
    SELECT m.posting_id, l.document_id FROM asked a
      JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.posting_id = a.id
      JOIN allocations l ON l.tenant_id = m.tenant_id AND l.match_id = m.id
    UNION ALL SELECT p.posting_id, p.document_id FROM asked a
      JOIN invoice_payments p ON p.tenant_id = a.tenant_id AND p.posting_id = a.id
    UNION ALL SELECT c.posting_id, c.document_id FROM asked a
      JOIN credit_notes c ON c.tenant_id = a.tenant_id AND c.posting_id = a.id
    UNION ALL SELECT a.id, d.id FROM asked a JOIN documents d ON d.tenant_id = $1
      AND a.posted = 'acc:inv/' || left(encode(sha256(convert_to(d.source_id, 'UTF8')), 'hex'), 32) || '/1'
    UNION ALL SELECT a.id, d.id FROM asked a JOIN documents d ON d.tenant_id = $1 AND a.posted = 'acc:bill/' || d.id || '/1'),
  named AS (
    SELECT posting_id, string_agg(label, '; ' ORDER BY label) AS documents FROM (
      SELECT DISTINCT k.posting_id, d.kind || coalesce(' ' || nullif(d.number, ''), ' with no number') AS label,
        CASE WHEN d.number = '' THEN d.id END AS unnumbered
      FROM linked k JOIN documents d ON d.tenant_id = $1 AND d.id = k.document_id) each
    GROUP BY posting_id)
  SELECT a.key,
    concat_ws(': ', CASE WHEN a.reversal THEN 'reversal' END, coalesce(v.description, j.reason, CASE a.kind
      WHEN 'opening' THEN 'opening balances' WHEN 'return' THEN 'GST return' WHEN 'paid_other' THEN 'bill payment' WHEN 'set_off' THEN 'set-off' WHEN 'refund' THEN 'invoice refund' WHEN 'held_use' THEN 'money held used' WHEN 'tax_writeoff' THEN 'GST not claimed' ELSE a.kind END)) AS description,
    coalesce(string_agg(DISTINCT d.party, '; '), '') AS contacts,
    coalesce(n.documents, '') AS documents
  FROM asked a
  LEFT JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.posting_id = a.id AND m.leg = 1
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = a.tenant_id AND j.posting_id = a.id
  LEFT JOIN linked k ON k.posting_id = a.id
  LEFT JOIN documents d ON d.tenant_id = a.tenant_id AND d.id = k.document_id
  LEFT JOIN named n ON n.posting_id = a.id
  GROUP BY a.key, a.reversal, a.kind, v.description, j.reason, n.documents`;

export async function journalFacts(client: PoolClient, tenant: string, began: Date) {
  const accounts = await client.query<Account>(
    `SELECT ledger_account_id AS "ledgerAccount", code, name FROM accounts
     WHERE tenant_id = $1 AND ledger_account_id IS NOT NULL`,
    [tenant],
  );
  const { rows } = await client.query<{ timeZone: string }>(
    'SELECT time_zone AS "timeZone" FROM books WHERE tenant_id = $1',
    [tenant],
  );
  const history = await balanceDates(client, tenant);
  return { accounts: accounts.rows, today: today(rows[0]!.timeZone, began), history };
}

export async function journalSaid(client: PoolClient, tenant: string, lines: JournalLine[]): Promise<Said[]> {
  const said = await client.query<Said>(saidOf, [tenant, [...new Set(lines.map((line) => line.entry_external_id))]]);
  return said.rows;
}
