import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import { refused, type Refused } from '../refusal.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { lockBankAccount } from './lines.ts';
import { judgeCoding, type Account, type Coding, type Part } from './parts.ts';

export type Match = { key: string; state: State };
export type Planned = Coding & {
  date: string;
  amount: bigint;
  currency: string;
  version: number;
  registration?: string;
  codes: Map<string, string>;
};
export type Saved = { id: string; key: string };
export type By = { by: string; now: Date };

type Line = {
  account: string;
  bank: string;
  date: string;
  amount: string;
  currency: string;
  version: number;
  excluded: string | null; held: boolean;
  gone: boolean;
  early: boolean;
};

const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });

export const bankKey = (line: string, number: number) => `acc:bank/${line}/${number}`;

export async function liveMatch(client: PoolClient, tenant: string, line: string): Promise<Match | undefined> {
  const { rows } = await client.query<Match>(
    `SELECT p.external_id AS key, p.state FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.line_id = $2 AND m.released_at IS NULL`,
    [tenant, line],
  );
  return rows[0];
}

async function storedLine(client: PoolClient, tenant: string, line: string): Promise<Line | undefined> {
  const { rows } = await client.query<Line>(
    `SELECT l.bank_account_id AS account, b.account_id AS bank, v.line_date::text AS date, v.amount::text AS amount,
       v.currency, v.number AS version, l.excluded_reason AS excluded, l.held, l.gone_at IS NOT NULL AS gone,
       v.line_date < b.first_date AS early
     FROM bank_lines l
     JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
     JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id
     WHERE l.tenant_id = $1 AND l.id = $2 AND l.removed_at IS NULL ORDER BY v.number DESC LIMIT 1`,
    [tenant, line],
  );
  return rows[0];
}

async function plan(client: PoolClient, tenant: string, id: string, parts: Part[]): Promise<Planned | Refused> {
  const line = await storedLine(client, tenant, id);
  if (!line) return unknown;
  if (line.excluded !== null) return refused({ code: 'excluded', message: 'the line is excluded' });
  if (line.held) return refused({ code: 'held', message: 'the line is held: it may duplicate a filed one' });
  if (line.gone) return refused({ code: 'gone', message: 'the line is gone at the bank' });
  if (line.early) return refused({ code: 'before_start', message: 'the line is dated before the first date' });
  const match = await liveMatch(client, tenant, id);
  if (match) {
    const next = match.state === 'pending' ? 'send it with outbox deliver' : 'undo it first';
    return refused({ code: 'coded', message: `the line is coded already, as ${match.key} (${match.state}): ${next}` });
  }
  const { rows: accounts } = await client.query<Account>(
    `SELECT a.id, a.code, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank
     FROM accounts a WHERE a.tenant_id = $1`,
    [tenant],
  );
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const registered = found.history.some(({ startsOn }) => startsOn <= line.date);
  const current = registered ? settingsOn(found, line.date) : undefined;
  if (current && 'refused' in current) return current;
  const amount = BigInt(line.amount);
  const coding = judgeCoding(parts, {
    line: { date: line.date, amount, currency: line.currency, bank: line.bank },
    accounts,
    country: found.country,
    settings: current?.settings,
  });
  if ('refused' in coding) return coding;
  const { date, currency, version } = line;
  const codes = new Map(accounts.map((account) => [account.id, account.code]));
  return { ...coding, date, amount, currency, version, registration: current && found.id, codes };
}

export async function planCoding(database: Database, tenant: string, line: string, parts: Part[]): Promise<Planned | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, (client) => plan(client, tenant, line, parts));
}

export async function saveCoding(
  database: Database,
  tenant: string,
  line: string,
  parts: Part[],
  { by, now }: By,
): Promise<Saved | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await storedLine(client, tenant, line);
    if (!found) return unknown;
    await lockBankAccount(client, tenant, found.account);
    const planned = await plan(client, tenant, line, parts);
    if ('refused' in planned) return planned;
    const earlier = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM bank_matches WHERE tenant_id = $1 AND line_id = $2',
      [tenant, line],
    );
    const id = randomUUID();
    const key = bankKey(line, earlier.rows[0].count + 1);
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bank', $3, $4)`,
      [tenant, id, key, planned.date],
    );
    for (const [position, { account, side, amount }] of planned.lines.entries()) {
      await client.query(
        `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, position + 1, account, side, String(amount), planned.currency],
      );
    }
    await saveMatch(client, tenant, { line, posting: id }, planned);
    await record(client, { tenant, at: now, by: { operator: by }, action: 'coded', subject: line });
    return { id, key };
  });
}

async function saveMatch(
  client: PoolClient,
  tenant: string,
  { line, posting }: { line: string; posting: string },
  { version, rows, registration, currency, date }: Planned,
): Promise<void> {
  const match = randomUUID();
  await client.query(
    'INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id) VALUES ($1, $2, $3, $4, $5)',
    [tenant, match, line, version, posting],
  );
  for (const row of rows) {
    const id = randomUUID();
    const amounts = [row.net, row.tax, row.gross].map(String);
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, match_id, registration_id, position, direction, code, reason, supply_info,
         currency, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $11, $12, $13)`,
      [tenant, id, match, registration, row.position, row.direction, row.code, row.reason, row.supplyInfo, currency, ...amounts],
    );
    await client.query(
      `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $6, $7, $8)`,
      [tenant, randomUUID(), id, posting, date, ...amounts],
    );
  }
}
