import type { BankBalances } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { readRows, type ChartAccount, type Reads } from '../reports/trial-balance.ts';

type Held = {
  id: string | null;
  account: string;
  currency: string;
  ledgerAccount: string | null;
  ledgerId: string;
  timeZone: string;
  balance: string | null;
  at: Date | null;
  pulledAt: Date | null;
};

export async function bankBalances(database: Database, ledger: Reads | null, tenant: string, now: Date): Promise<BankBalances> {
  const rows = await database.withTenant(tenant, async (client) => {
    const found = await client.query<Held>(
      `SELECT x.id, x.account_id AS account, x.currency, a.ledger_account_id AS "ledgerAccount",
         b.ledger_id AS "ledgerId", b.time_zone AS "timeZone",
         f.balance::text AS balance, f.balance_at AS at, f.pulled_at AS "pulledAt"
       FROM books b
       LEFT JOIN bank_accounts x ON x.tenant_id = b.tenant_id
       LEFT JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
       LEFT JOIN bank_feeds f ON f.tenant_id = x.tenant_id AND f.bank_account_id = x.id
       WHERE b.tenant_id = $1 ORDER BY a.code`,
      [tenant],
    );
    return found.rows;
  });
  const date = rows.length ? today(rows[0].timeZone, now) : now.toISOString().slice(0, 10);
  const held = rows.filter((row): row is Held & { id: string } => row.id !== null);
  const chart = held.map(({ account, ledgerAccount }) => ({ id: account, ledgerAccount }) as ChartAccount);
  const read = ledger && held.length ? await readRows(ledger, { tenant, ledgerId: held[0].ledgerId, date, chart }) : null;
  const inBooks = ({ account, currency, ledgerAccount }: Held) => {
    if (!ledger) return null;
    const net = (read?.rows ?? [])
      .filter((row) => row.account_id === ledgerAccount || row.external_id === `acc:acct/${account}`)
      .filter((row) => row.currency === currency)
      .reduce((sum, { debits, credits }) => sum + BigInt(debits) - BigInt(credits), 0n);
    return { amount: String(net), currency };
  };
  const balances = held.map((row) => ({
    id: row.id,
    books: inBooks(row),
    bank: row.balance !== null && row.at ? { amount: { amount: row.balance, currency: row.currency }, at: row.at.toISOString() } : null,
    pulledAt: row.pulledAt?.toISOString() ?? null,
  }));
  return { date, balances };
}
