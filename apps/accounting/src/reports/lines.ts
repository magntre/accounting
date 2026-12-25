import type { ReportLineAccounts } from '../../../../libs/api/src/routes.ts';
import { countries } from '../countries/countries.ts';
import type { AccountType, ReportLines } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';

export type Placed = { type: string; role: string | null; bank: boolean; reportLine: string | null };

export function lineOf({ type, role, bank, reportLine }: Placed, { defaults, roleDefaults }: ReportLines): string {
  const held = bank ? 'bank' : role;
  return reportLine ?? (held ? roleDefaults[held]?.[type as AccountType] : undefined) ?? defaults[type as AccountType];
}

export const accountsWithLines = `SELECT a.id, a.code, a.name, a.type, a.role, a.report_line AS "reportLine",
  a.ledger_account_id AS "ledgerAccount",
  EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank
  FROM accounts a WHERE a.tenant_id = $1 ORDER BY a.code`;

export async function countryLines(database: Database, tenant: string): Promise<ReportLines | Refused> {
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ country: string }>('SELECT country FROM books WHERE tenant_id = $1', [tenant]);
    return rows.at(0)?.country;
  });
  const country = countries.find(({ code }) => code === found);
  return country?.reportLines ?? refused({ code: 'no_books', message: 'the books are not set up' });
}

export async function reportLineAccounts(database: Database, tenant: string): Promise<ReportLineAccounts | Refused> {
  const held = await countryLines(database, tenant);
  if ('refused' in held) return held;
  const accounts = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Placed & { code: string; name: string }>(accountsWithLines, [tenant]);
    return rows;
  });
  return {
    lines: held.lines.map(({ key, name, type, box }) => ({ key, name, type, box: box ?? null })),
    accounts: accounts.map((account) => ({
      code: account.code,
      name: account.name,
      type: account.type,
      line: lineOf(account, held),
      chosen: account.reportLine !== null,
    })),
  };
}

export async function setReportLine(
  database: Database,
  tenant: string,
  { code, line }: { code: string; line: string | null },
  { by, now }: { by: Actor; now: Date },
): Promise<{ changed: boolean } | Refused> {
  const held = await countryLines(database, tenant);
  if ('refused' in held) return held;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string; type: string; reportLine: string | null }>(
      'SELECT id, type, report_line AS "reportLine" FROM accounts WHERE tenant_id = $1 AND code = $2 FOR UPDATE',
      [tenant, code],
    );
    const account = rows.at(0);
    if (!account) return refused({ code: 'no_account', message: 'there is no account with this code' });
    if (line !== null && !held.lines.some(({ key, type }) => key === line && type === account.type)) {
      return refused({ code: 'report_line', message: `there is no such report line for an account of type ${account.type}` });
    }
    if (account.reportLine === line) return { changed: false };
    await client.query('UPDATE accounts SET report_line = $3 WHERE tenant_id = $1 AND id = $2', [tenant, account.id, line]);
    const event = { tenant, at: now, by, action: 'report_line_set' } as const;
    await record(client, { ...event, subject: account.id, reason: line ?? 'default' });
    return { changed: true };
  });
}
