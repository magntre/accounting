import { randomUUID } from 'node:crypto';
import type { AccountAdded, AccountChanged, AccountOffer } from '../../../../libs/api/src/routes.ts';
import { countries } from '../countries/countries.ts';
import type { AccountType, ReportLines } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { countryLines, placed } from '../reports/lines.ts';
import { record, type Actor } from '../users/events.ts';
import { heldBy, holders, type Holders } from './account-use.ts';
import { judgeChart } from './import-accounts.ts';
import { lockPostings } from './opening-balances.ts';

export type NewAccount = { code: string; name: string; type: string; reportLine: string | null };
export type Change = { code: string; name: string; type: string };

const judged = ({ code, name, type }: Change) => judgeChart([{ row: 0, fields: { code, name, type } }]).map(({ row: _row, ...problem }) => problem);

export function offerFor({ name, type }: { name: string; type: string }, country: ReportLines): AccountOffer {
  const { line, suggested } = placed({ name, type, role: null, bank: false, reportLine: null }, country);
  const lines = country.lines.filter((each) => each.type === (type as AccountType)).map(({ key, name }) => ({ key, name }));
  return { lines, usual: line, suggested };
}

export async function offerAccount(database: Database, tenant: string, asked: { name: string; type: string }): Promise<AccountOffer | Refused> {
  const problems = judged({ code: '1', ...asked });
  if (problems.length) return refused(...problems);
  const country = await countryLines(database, tenant);
  return 'refused' in country ? country : offerFor(asked, country);
}

export async function addAccount(database: Database, tenant: string, asked: NewAccount, { by, now }: { by: Actor; now: Date }): Promise<AccountAdded | Refused> {
  const problems = judged(asked);
  if (problems.length) return refused(...problems);
  const { code, name, type, reportLine } = asked;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rows: books } = await client.query<{ country: string }>('SELECT country FROM books WHERE tenant_id = $1', [tenant]);
    const country = countries.find((each) => each.code === books.at(0)?.country)?.reportLines;
    if (!country) return refused({ code: 'no_books', message: 'the books are not set up' });
    if (reportLine !== null && !country.lines.some((line) => line.key === reportLine && line.type === type)) {
      return refused({ code: 'report_line', message: `there is no such report line for an account of type ${type}` });
    }
    const id = randomUUID();
    const { rowCount } = await client.query(
      'INSERT INTO accounts (tenant_id, id, code, name, type, report_line) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (tenant_id, code) DO NOTHING',
      [tenant, id, code, name, type, reportLine],
    );
    if (!rowCount) return refused({ code: 'code_taken', message: 'another account has this code', value: code });
    await record(client, { tenant, at: now, by, action: 'account_added', subject: id });
    return { code, name, type };
  });
}

const booked = `SELECT a.ledger_account_id IS NOT NULL
  OR EXISTS (SELECT FROM posting_lines l WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id)
  OR EXISTS (SELECT FROM history_balances h WHERE h.tenant_id = a.tenant_id AND h.account_id = a.id)
  OR EXISTS (SELECT FROM history_lines h WHERE h.tenant_id = a.tenant_id AND h.account_id = a.id) AS booked
  FROM accounts a WHERE a.tenant_id = $1 AND a.id = $2`;

export async function changeAccount(database: Database, tenant: string, asked: Change, { by, now }: { by: Actor; now: Date }): Promise<AccountChanged | Refused> {
  const problems = judged(asked);
  if (problems.length) return refused(...problems);
  const { code, name, type } = asked;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rows } = await client.query<Holders & { id: string }>(holders, [tenant, code]);
    const account = rows.at(0);
    if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
    const { rows: held } = await client.query<{ name: string; type: string }>('SELECT name, type FROM accounts WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, account.id]);
    const retyped = held[0]!.type !== type;
    if (!retyped && held[0]!.name === name) return { changed: false };
    if (retyped) {
      const use = heldBy(account);
      if (use) return refused({ code: 'type_held', message: 'the type of an account in use cannot change' }, ...use.refused);
      const { rows: entries } = await client.query<{ booked: boolean }>(booked, [tenant, account.id]);
      if (entries[0]!.booked) return refused({ code: 'type_booked', message: 'something is booked on this account, so its type cannot change' });
    }
    await client.query(
      `UPDATE accounts SET name = $3, type = $4, report_line = CASE WHEN type = $4 THEN report_line END WHERE tenant_id = $1 AND id = $2`,
      [tenant, account.id, name, type],
    );
    await record(client, { tenant, at: now, by, action: 'account_changed', subject: account.id });
    return { changed: true };
  });
}
