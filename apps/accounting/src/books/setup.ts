import { randomUUID } from 'node:crypto';
import { countries } from '../countries/countries.ts';
import { isTenant, type Database } from '../database/database.ts';
import { earliest } from '../dates.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { monthOf } from './balance-dates.ts';
import { badName, isName, recordNaming } from './name.ts';

export type BooksInput = { country: string; currency: string; timeZone: string; balanceMonth?: string; name?: string };
type Stored = Omit<BooksInput, 'balanceMonth' | 'name'> & { balanceMonth: number | null; name: string | null };
export type CreateLedger = (tenant: string, externalId: string) => Promise<string>;

export const ledgerKey = 'acc:books';

export async function setupBooks(
  { database, createLedger }: { database: Database; createLedger: CreateLedger },
  tenant: string,
  given: BooksInput,
  by = 'operator',
): Promise<{ created: boolean; balanceMonth: number | null } | Refused> {
  const problems = judge(tenant, given);
  if (problems.length) return refused(...problems);
  const input = { ...given, timeZone: zoneName(given.timeZone)! };
  const existing = await stored(database, tenant);
  if (existing) return compare(existing, input);
  const balanceMonth = input.balanceMonth ? monthOf(input.balanceMonth)! : countries.find(({ code }) => code === input.country)!.balanceMonth;
  const ledger = await createLedger(tenant, ledgerKey);
  const created = await database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO books (tenant_id, ledger_id, country, home_currency, time_zone, name)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (tenant_id) DO NOTHING`,
      [tenant, ledger, input.country, input.currency, input.timeZone, input.name ?? null],
    );
    if (!rowCount) return false;
    await client.query(
      `INSERT INTO accounts (tenant_id, id, code, name, type, role)
       VALUES ($1, $2, 'OPENING', 'Opening balances', 'equity', 'opening_balances')`,
      [tenant, randomUUID()],
    );
    await client.query('INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, $2, $3)', [
      tenant,
      earliest,
      balanceMonth,
    ]);
    if (input.name !== undefined) await recordNaming(client, tenant, { by: { operator: by }, now: new Date() });
    return true;
  });
  return created ? { created, balanceMonth } : compare((await stored(database, tenant))!, input);
}

function judge(tenant: string, { country, currency, timeZone, balanceMonth, name }: BooksInput): Refusal[] {
  const problems: Refusal[] = [];
  if (!isTenant(tenant)) problems.push({ code: 'tenant', message: 'the tenant is not a tenant id' });
  const known = countries.find(({ code }) => code === country);
  if (!known) problems.push({ code: 'country', message: 'the only country so far is NZ' });
  else if (!known.homeCurrencies.includes(currency)) {
    problems.push({ code: 'currency', message: `the home currency must be ${known.homeCurrencies.join(' or ')}` });
  }
  if (!zoneName(timeZone)) problems.push({ code: 'time_zone', message: 'the time zone is not one known here' });
  if (balanceMonth !== undefined && !monthOf(balanceMonth)) {
    problems.push({ code: 'balance_month', message: 'the month of the balance date is 1 to 12' });
  }
  if (name !== undefined && !isName(name)) problems.push(badName);
  return problems;
}

function zoneName(name: string): string | undefined {
  if (!/^[A-Za-z]/.test(name)) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function stored(database: Database, tenant: string): Promise<Stored | undefined> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Stored>(
      `SELECT country, home_currency AS currency, time_zone AS "timeZone", name,
         (SELECT month FROM balance_dates d WHERE d.tenant_id = b.tenant_id ORDER BY starts_on LIMIT 1) AS "balanceMonth"
       FROM books b WHERE tenant_id = $1`,
      [tenant],
    );
    return rows[0];
  });
}

function compare(existing: Stored, input: BooksInput): { created: false; balanceMonth: number | null } | Refused {
  const same =
    existing.country === input.country &&
    existing.currency === input.currency &&
    existing.timeZone === input.timeZone &&
    (input.balanceMonth === undefined || existing.balanceMonth === monthOf(input.balanceMonth)) &&
    (input.name === undefined || existing.name === input.name);
  if (same) return { created: false, balanceMonth: existing.balanceMonth };
  const { country, currency, timeZone, balanceMonth } = existing;
  const balance = balanceMonth ? `balance date in month ${balanceMonth}` : 'no balance date';
  return refused({
    code: 'already_set_up',
    message: `the books are already set up for ${country}, ${currency}, ${timeZone}, ${balance}; books name changes the name`,
  });
}
