import type { Database } from '../database/database.ts';
import type { Net, PlacedAccount } from './profit-and-loss.ts';

export type ImportedYear = { startsOn: string; net: Net };

export function importedYear(database: Database, tenant: string, endsOn: string): Promise<ImportedYear | undefined> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ startsOn: string; account: string; currency: string; debit: string; credit: string }>(
      `SELECT i.starts_on::text AS "startsOn", coalesce(a.ledger_account_id::text, a.id::text) AS account,
         k.home_currency AS currency, b.debit, b.credit
       FROM history_imports i
       JOIN books k ON k.tenant_id = i.tenant_id
       JOIN history_balances b ON b.tenant_id = i.tenant_id AND b.import_id = i.id
       JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
       WHERE i.tenant_id = $1 AND i.kind = 'tb' AND i.ends_on = $2 AND i.withdrawn_at IS NULL`,
      [tenant, endsOn],
    );
    if (!rows.length) return undefined;
    const net: Net = new Map(rows.map((row) => [`${row.account} ${row.currency}`, BigInt(row.debit) - BigInt(row.credit)]));
    return { startsOn: rows[0].startsOn, net };
  });
}

export const holds = (net: Net) => [...net.values()].some(Boolean);

export const placedEverywhere = (chart: PlacedAccount[]) =>
  chart.map((account) => (account.ledgerAccount ? account : { ...account, ledgerAccount: account.id }));

export function marksOf(current: Sourced, earlier: Sourced | undefined) {
  const imported = {
    amount: current.imported,
    earlier: earlier?.imported ?? false,
    notAdded: current.notAdded || (earlier?.notAdded ?? false),
  };
  return Object.values(imported).some(Boolean) ? { imported } : {};
}

export type Sourced = { imported: boolean; notAdded: boolean };
