import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant, type Database } from '../database/database.ts';
import { dayAfter, isDate } from '../dates.ts';
import { heldIn } from '../fx/movements.ts';
import { foreignCurrencies } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { leaveToUse } from '../reports/lines.ts';
import { record, type Actor } from '../users/events.ts';
import type { Mapping } from './mapping.ts';
import { outOfUse } from '../books/not-in-use.ts';

export type BankAccount = {
  id: string;
  code: string;
  label: string;
  currency: string;
  firstDate: string;
  kind: 'call' | 'term' | null;
  mapping: Mapping;
  timeZone: string;
  canOwe: boolean;
};

export type NewBankAccount = { code: string; label: string; currency?: string; firstDate?: string; kind?: string; mapping: Mapping; canOwe?: boolean };

type Chart = { id: string; type: string; role: string | null; currency: string; opened: string | null; shared: string | null; taken: boolean; payroll: boolean; used: boolean; stopped?: boolean };

function currencyProblem({ currency }: NewBankAccount, chart: Chart): Refusal | undefined {
  if (currency === undefined || currency === chart.currency) return undefined;
  if (!foreignCurrencies.includes(currency)) {
    return { code: 'currency', message: `the currency is ${[chart.currency, ...foreignCurrencies].join(', ')}` };
  }
  if (chart.used) return { code: 'account_used', message: 'the account has postings: take a new one for foreign money' };
}

function owingProblem(foreign: boolean): Refusal | undefined {
  if (foreign) return undefined;
  return { code: 'can_owe', message: 'only an account in EUR or USD is marked: one in the home currency goes below zero as it is' };
}

function startsOn(chart: Chart | undefined): string | undefined {
  return chart?.opened ? dayAfter(chart.opened) : (chart?.shared ?? undefined);
}

export function judgeBankAccount(given: NewBankAccount, chart: Chart | undefined): Refusal[] {
  const problems: Refusal[] = [];
  const bad = (code: string, message: string) => problems.push({ code, message });
  if (!chart) bad('unknown_account', 'no account has this code');
  else if (chart.stopped) problems.push(outOfUse);
  else if (!['asset', 'liability'].includes(chart.type) || chart.role) {
    bad('account_type', 'a bank account is an asset account, or a liability account for a card');
  } else if (chart.taken) bad('account_taken', 'the account is a bank account already');
  else if (chart.payroll) bad('payroll_account', 'a payroll role is booked to the account');
  const currency = chart && currencyProblem(given, chart);
  if (currency) problems.push(currency);
  const owing = chart && given.canOwe ? owingProblem((given.currency ?? chart.currency) !== chart.currency) : undefined;
  if (owing) problems.push(owing);
  if (!/^\P{Cc}{1,100}$/u.test(given.label)) bad('label', 'a label is 1 to 100 characters');
  if (given.kind !== undefined && !['call', 'term'].includes(given.kind)) bad('kind', 'the kind is call or term');
  const start = startsOn(chart);
  if (given.firstDate !== undefined && !isDate(given.firstDate)) {
    bad('bad_date', 'the first date is written YYYY-MM-DD');
  } else if (given.firstDate === undefined && chart && !start) {
    bad('first_date', 'there is no opening entry that stands, so give --first-date');
  } else if (given.firstDate !== undefined && start && given.firstDate !== start) {
    bad('first_date', `bank lines start on ${start} in these books`);
  }
  return problems;
}

async function chartAccount(client: PoolClient, tenant: string, { code, currency }: NewBankAccount): Promise<Chart | undefined> {
  const { rows } = await client.query<Chart>(
    `SELECT a.id, a.type, a.role, a.stopped_at IS NOT NULL AS stopped, b.home_currency AS currency,
       (SELECT max(p.posting_date)::text FROM postings p WHERE p.tenant_id = a.tenant_id AND p.kind = 'opening'
          AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
            AND r.reverses_posting_id = p.id AND r.state = 'booked')) AS opened,
       (SELECT min(x.first_date)::text FROM bank_accounts x WHERE x.tenant_id = a.tenant_id) AS shared,
       EXISTS (SELECT FROM bank_accounts x WHERE x.tenant_id = a.tenant_id AND x.account_id = a.id) AS taken,
       EXISTS (SELECT FROM payroll_accounts y WHERE y.tenant_id = a.tenant_id AND y.account_id = a.id) AS payroll,
       CASE WHEN $3::text <> b.home_currency THEN EXISTS (SELECT FROM posting_lines l
          JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
          WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id AND p.state <> 'refused') ELSE false END AS used
     FROM accounts a JOIN books b ON b.tenant_id = a.tenant_id WHERE a.tenant_id = $1 AND a.code = $2`,
    [tenant, code, currency ?? null],
  );
  return rows[0];
}

export async function addBankAccount(
  database: Database,
  tenant: string,
  given: NewBankAccount,
  by: Actor,
): Promise<{ id: string; firstDate: string } | Refused> {
  if (!isTenant(tenant)) return refused({ code: 'tenant', message: 'the tenant is not a tenant id' });
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const chart = await chartAccount(client, tenant, given);
    const problems = judgeBankAccount(given, chart);
    const firstDate = given.firstDate ?? startsOn(chart);
    if (!chart || !firstDate || problems.length) return refused(...problems);
    const id = randomUUID();
    await client.query(
      `INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, kind, mapping, can_owe)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [tenant, id, chart.id, given.label, given.currency ?? chart.currency, firstDate, given.kind, given.mapping, given.canOwe ?? false],
    );
    const at = new Date();
    await record(client, { tenant, at, by, action: 'bank_account_added', subject: id });
    await leaveToUse(client, tenant, chart.id, { by, now: at });
    return { id, firstDate };
  });
}

export async function bankAccounts(database: Database, tenant: string, code?: string): Promise<BankAccount[]> {
  if (!isTenant(tenant)) return [];
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<BankAccount>(
      `SELECT x.id, a.code, x.label, x.currency, x.first_date::text AS "firstDate", x.kind, x.mapping,
         b.time_zone AS "timeZone", x.can_owe AS "canOwe"
       FROM bank_accounts x JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
       JOIN books b ON b.tenant_id = x.tenant_id
       WHERE x.tenant_id = $1 AND ($2::text IS NULL OR a.code = $2) ORDER BY a.code`,
      [tenant, code],
    );
    return rows;
  });
}

export async function changeMapping(database: Database, tenant: string, id: string, mapping: Mapping, by: Actor): Promise<void> {
  await database.withTenant(tenant, async (client) => {
    await client.query('UPDATE bank_accounts SET mapping = $3 WHERE tenant_id = $1 AND id = $2', [tenant, id, mapping]);
    await record(client, { tenant, at: new Date(), by, action: 'bank_mapping_changed', subject: id });
  });
}

export async function setCanOwe(database: Database, tenant: string, id: string, canOwe: boolean, by: Actor): Promise<Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rows } = await client.query<{ account: string; currency: string; foreign: boolean; marked: boolean }>(
      `SELECT x.account_id AS account, x.currency, x.currency <> b.home_currency AS foreign, x.can_owe AS marked
       FROM bank_accounts x JOIN books b ON b.tenant_id = x.tenant_id WHERE x.tenant_id = $1 AND x.id = $2`,
      [tenant, id],
    );
    const found = rows[0];
    if (!found) return refused({ code: 'no_bank_account', message: 'there is no such bank account' });
    const problem = owingProblem(found.foreign);
    if (problem) return refused(problem);
    if (found.marked === canOwe) return undefined;
    if (!canOwe) {
      const { balances } = await heldIn(client, tenant, { ...found, date: '0001-01-01' });
      if (balances.some((held) => held.foreign < 0n)) {
        return refused({ code: 'has_owed', message: 'the account has been below zero, so it stays marked' });
      }
    }
    await client.query('UPDATE bank_accounts SET can_owe = $3 WHERE tenant_id = $1 AND id = $2', [tenant, id, canOwe]);
    await record(client, { tenant, at: new Date(), by, action: 'bank_owing_set', subject: id });
  });
}
