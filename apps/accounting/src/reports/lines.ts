import type { ReportLineAccounts } from '../../../../libs/api/src/routes.ts';
import type { PoolClient } from 'pg';
import { countries } from '../countries/countries.ts';
import type { AccountType, ReportLines } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';

export type Placed = { type: string; role: string | null; bank: boolean; reportLine: string | null };

const byUse = ({ type, role, bank }: Placed, { roleDefaults }: ReportLines) => {
  const held = bank ? 'bank' : role;
  return held ? roleDefaults[held]?.[type as AccountType] : undefined;
};

export function lineOf(account: Placed, country: ReportLines): string {
  return account.reportLine ?? byUse(account, country) ?? country.defaults[account.type as AccountType];
}

export const general = ({ type, reportLine }: Placed, { defaults }: ReportLines) => reportLine === defaults[type as AccountType];

export function placed(account: Placed & { name: string }, country: ReportLines) {
  const chosen = account.reportLine !== null;
  const given = !chosen && byUse(account, country) !== undefined;
  const fits = new Set(country.lines.filter(({ type }) => type === account.type).map(({ key }) => key));
  const hint = chosen || given ? undefined : country.hints.find(([key, name]) => fits.has(key) && name.test(account.name));
  return { line: lineOf(account, country), chosen, general: chosen && general(account, country), given, suggested: hint?.[0] ?? null };
}

type Named = { name: string; type: string; reportLine: string | null; added: boolean; lineSet: boolean };

export function nameOnly({ name, type, reportLine, added, lineSet }: Named, country: ReportLines): boolean {
  return added && !lineSet && reportLine !== null && placed({ name, type, role: null, bank: false, reportLine: null }, country).suggested === reportLine;
}

export const lineHistory = `SELECT subject, bool_or(action = 'account_added') AS added, bool_or(action = 'report_line_set') AS "lineSet"
  FROM events WHERE tenant_id = $1 AND action IN ('account_added', 'report_line_set') GROUP BY subject`;

type History = { subject: string; added: boolean; lineSet: boolean };

export const askedAbout = (account: Placed & { unused: boolean }, country: ReportLines) =>
  !account.unused && (account.role !== 'opening_balances' || (account.reportLine !== null && !general(account, country)));

export const accountsWithLines = `SELECT a.id, a.code, a.name, a.type, a.role, a.report_line AS "reportLine",
  a.ledger_account_id AS "ledgerAccount",
  EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
  a.stopped_at IS NOT NULL AND NOT EXISTS (SELECT FROM posting_lines l WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id)
    AND NOT EXISTS (SELECT FROM history_balances h WHERE h.tenant_id = a.tenant_id AND h.account_id = a.id)
    AND NOT EXISTS (SELECT FROM history_lines h WHERE h.tenant_id = a.tenant_id AND h.account_id = a.id) AS unused
  FROM accounts a WHERE a.tenant_id = $1 ORDER BY a.code`;

export async function leaveToUse(client: PoolClient, tenant: string, id: string, { by, now }: { by: Actor; now: Date }): Promise<void> {
  const { rows } = await client.query<Placed & { country: string }>(
    `SELECT k.country, a.type, a.role, a.report_line AS "reportLine",
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank
     FROM accounts a JOIN books k ON k.tenant_id = a.tenant_id
     WHERE a.tenant_id = $1 AND a.id = $2 AND a.report_line IS NOT NULL`,
    [tenant, id],
  );
  const account = rows.at(0);
  const lines = account && countries.find(({ code }) => code === account.country)?.reportLines;
  if (!lines || !general(account!, lines) || byUse(account!, lines) === undefined) return;
  await client.query('UPDATE accounts SET report_line = NULL WHERE tenant_id = $1 AND id = $2', [tenant, id]);
  await record(client, { tenant, at: now, by, action: 'report_line_set', subject: id, reason: 'default' });
}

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
    const { rows } = await client.query<Placed & { id: string; code: string; name: string; unused: boolean }>(accountsWithLines, [tenant]);
    const history = await client.query<History>(lineHistory, [tenant]);
    const of = new Map(history.rows.map((found) => [found.subject, found]));
    return rows
      .filter((row) => askedAbout(row, held))
      .map((row) => ({ ...row, fromName: nameOnly({ ...row, added: of.get(row.id)?.added ?? false, lineSet: of.get(row.id)?.lineSet ?? false }, held) }));
  });
  return {
    lines: held.lines.map(({ key, name, type, box }) => ({ key, name, type, box: box ?? null })),
    banked: accounts.some(({ bank }) => bank),
    accounts: accounts.map((account) => ({
      code: account.code,
      name: account.name,
      type: account.type,
      ...placed(account, held),
      fromName: account.fromName,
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
    const { rows } = await client.query<{ id: string; name: string; type: string; reportLine: string | null }>(
      'SELECT id, name, type, report_line AS "reportLine" FROM accounts WHERE tenant_id = $1 AND code = $2 FOR UPDATE',
      [tenant, code],
    );
    const account = rows.at(0);
    if (!account) return refused({ code: 'no_account', message: 'there is no account with this code' });
    if (line !== null && !held.lines.some(({ key, type }) => key === line && type === account.type)) {
      return refused({ code: 'report_line', message: `there is no such report line for an account of type ${account.type}` });
    }
    if (account.reportLine === line) {
      const history = await client.query<History>(`SELECT * FROM (${lineHistory}) h WHERE subject = $2`, [tenant, account.id]);
      const { added, lineSet } = history.rows.at(0) ?? { added: false, lineSet: false };
      if (!nameOnly({ ...account, added, lineSet }, held)) return { changed: false };
    } else await client.query('UPDATE accounts SET report_line = $3 WHERE tenant_id = $1 AND id = $2', [tenant, account.id, line]);
    const event = { tenant, at: now, by, action: 'report_line_set' } as const;
    await record(client, { ...event, subject: account.id, reason: line ?? 'default' });
    return { changed: true };
  });
}
