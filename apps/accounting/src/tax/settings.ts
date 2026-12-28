import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { TaxRegistrationState } from '../../../../libs/api/src/routes.ts';
import { balanceDates } from '../books/balance-dates.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { countries } from '../countries/countries.ts';
import type { Country } from '../countries/country.ts';
import type { Day, TaxSettings } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { monthOn, type BalanceMonth } from '../reports/years.ts';
import { record, type Actor } from '../users/events.ts';

export type Dated = TaxSettings & { startsOn: Day };
export type Registration = { id?: string; country: Country; history: Dated[]; balances: BalanceMonth[] };
export type Given = { from: string; basis: string; filingMonths: string; cycleEndMonth: string };
export type By = { by: string; now: Date };
export type Setting = { by: string | Actor; now: Date; onlyFirst?: boolean };

export async function registration(client: PoolClient, tenant: string): Promise<Registration | Refused> {
  const books = await client.query<{ country: string }>('SELECT country FROM books WHERE tenant_id = $1', [tenant]);
  const country = countries.find(({ code }) => code === books.rows[0]?.country);
  if (!country) return refused({ code: 'no_books', message: 'the books are not set up' });
  const balances = await balanceDates(client, tenant);
  const { rows } = await client.query<Omit<Dated, 'balanceMonth'> & { id: string }>(
    `SELECT r.id, s.starts_on::text AS "startsOn", true AS registered, s.basis, s.filing_months AS "filingMonths",
       s.cycle_end_month AS "cycleEndMonth", s.rounding
     FROM tax_registrations r JOIN tax_settings s ON s.tenant_id = r.tenant_id AND s.registration_id = r.id
     WHERE r.tenant_id = $1 AND r.country = $2 ORDER BY s.starts_on`,
    [tenant, country.code],
  );
  const history = rows.map(({ id, ...dated }) => ({ ...dated, balanceMonth: monthOn(dated.startsOn, balances)! }));
  return { id: rows[0]?.id, country, history, balances };
}

export async function lastTaxed(client: PoolClient, tenant: string): Promise<string | null> {
  const { rows } = await client.query<{ date: string | null }>(
    `SELECT greatest(
       (SELECT max(d.due_date) FROM bank_matches m
        JOIN tax_dues d ON d.tenant_id = m.tenant_id AND d.posting_id = m.posting_id
        WHERE m.tenant_id = $1 AND m.released_at IS NULL),
       (SELECT max(d.due_date) FROM invoice_payments p
        JOIN postings q ON q.tenant_id = p.tenant_id AND q.id = p.posting_id AND q.state <> 'refused'
        JOIN tax_dues d ON d.tenant_id = p.tenant_id AND d.posting_id = p.posting_id
        WHERE p.tenant_id = $1),
       (SELECT max(d.due_date) FROM journals j
        JOIN postings p ON p.tenant_id = j.tenant_id AND p.id = j.posting_id AND p.state <> 'refused'
        JOIN tax_dues d ON d.tenant_id = p.tenant_id AND d.posting_id = p.id
        WHERE j.tenant_id = $1 AND NOT EXISTS (SELECT FROM postings r
          WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')),
       (SELECT max(period_end) FROM tax_returns WHERE tenant_id = $1))::text AS date`,
    [tenant],
  );
  return rows[0].date;
}

export function settingsOn({ country, history, balances }: Registration, day: Day): { settings: Dated; registeredOn: Day } | Refused {
  const dated = history.findLast(({ startsOn }) => startsOn <= day);
  if (!dated) return refused({ code: 'not-registered', message: 'not registered for tax on this date' });
  const settings = { ...dated, balanceMonth: monthOn(day, balances) ?? dated.balanceMonth };
  return country.tax.checkSettings(settings) ?? { settings, registeredOn: history[0].startsOn };
}

export function parsed({ from, basis, ...months }: Given): Omit<Dated, 'balanceMonth'> | Refused {
  if (!isDate(from)) return refused({ code: 'date', message: '--from is a date as YYYY-MM-DD' });
  if (basis !== 'payments' && basis !== 'invoice' && basis !== 'hybrid') {
    return refused({ code: 'basis', message: 'the basis is payments, invoice or hybrid' });
  }
  const [filingMonths, cycleEndMonth] = [months.filingMonths, months.cycleEndMonth].map((text) =>
    /^\d{1,2}$/.test(text) ? Number(text) : NaN,
  );
  return { startsOn: from, registered: true, basis, filingMonths, cycleEndMonth, rounding: 'per_line' };
}

const same = (one: Omit<Dated, 'balanceMonth'>, other: Dated) =>
  (['startsOn', 'basis', 'filingMonths', 'cycleEndMonth'] as const).every((key) => one[key] === other[key]);

const addUnpaidAccount = (client: PoolClient, tenant: string) =>
  client.query(
    `INSERT INTO accounts (tenant_id, id, code, name, type, role)
     VALUES ($1, $2, 'GSTUNPAID', 'GST on unpaid invoices and bills', 'liability', 'tax_pending') ON CONFLICT DO NOTHING`,
    [tenant, randomUUID()],
  );

export async function setTax(database: Database, tenant: string, given: Given, { by, now, onlyFirst }: Setting): Promise<boolean | Refused> {
  const read = parsed(given);
  if ('refused' in read) return read;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (found.history.some((dated) => same(read, dated))) return false;
    if (onlyFirst && found.history.length) return refused({ code: 'registered', message: 'the business is registered for tax' });
    const balanceMonth = monthOn(read.startsOn, found.balances);
    if (!balanceMonth) {
      return refused({ code: 'no_balance_date', message: 'the books have no balance date: set it with books balance-date' });
    }
    const next = { ...read, balanceMonth };
    const latest = found.history.at(-1);
    if (latest && next.startsOn <= latest.startsOn) {
      return refused({ code: 'tax_from', message: `a new setting starts after ${latest.startsOn}` });
    }
    const reached = await lastTaxed(client, tenant);
    if (reached && next.startsOn <= reached) {
      return refused({ code: 'tax_booked', message: `tax is booked up to ${reached}, so a new setting starts after it` });
    }
    const unfit = found.country.tax.checkSettings(next, latest && { from: latest, startsOn: next.startsOn });
    if (unfit) return unfit;
    const id = found.id ?? randomUUID();
    if (!found.id) {
      await client.query('INSERT INTO tax_registrations (tenant_id, id, country) VALUES ($1, $2, $3)', [
        tenant,
        id,
        found.country.code,
      ]);
      if (next.basis === 'payments') await addUnpaidAccount(client, tenant);
    }
    await client.query(
      `INSERT INTO tax_settings (tenant_id, registration_id, starts_on, basis, filing_months, cycle_end_month,
         rounding) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, next.startsOn, next.basis, next.filingMonths, next.cycleEndMonth, next.rounding],
    );
    await record(client, { tenant, at: now, by: typeof by === 'string' ? { operator: by } : by, action: 'tax_set', subject: id });
    return true;
  });
}

async function taxUsed(client: PoolClient, tenant: string, registrationId: string): Promise<boolean> {
  const { rows } = await client.query<{ used: boolean }>(
    `SELECT EXISTS (SELECT FROM tax_rows WHERE tenant_id = $1 AND registration_id = $2)
       OR EXISTS (SELECT FROM tax_returns WHERE tenant_id = $1 AND registration_id = $2) AS used`,
    [tenant, registrationId],
  );
  return rows[0].used;
}

export async function takeBackRegistration(database: Database, tenant: string, { user, now }: { user: string; now: Date }): Promise<true | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (!found.id) return refused({ code: 'not_registered', message: 'the business is not registered for tax here' });
    if (await taxUsed(client, tenant, found.id)) {
      return refused({ code: 'tax_used', message: 'tax is booked or a return is recorded, so the registration stays' });
    }
    const its = [tenant, found.id];
    await client.query('DELETE FROM return_previews WHERE tenant_id = $1 AND registration_id = $2', its);
    const { rows: removed } = await client.query<{ from: string; basis: string; months: number; cycle: number }>(
      `DELETE FROM tax_settings WHERE tenant_id = $1 AND registration_id = $2
       RETURNING starts_on::text AS "from", basis, filing_months AS months, cycle_end_month AS cycle`,
      its,
    );
    await client.query('DELETE FROM tax_registrations WHERE tenant_id = $1 AND id = $2', its);
    for (const { from, basis, months, cycle } of removed) {
      const reason = `from_${from.replaceAll('-', '_')}_${basis}_every_${months}_in_${cycle}`;
      await record(client, { tenant, at: now, by: { user }, action: 'tax_registration_taken_back', subject: found.id, reason });
    }
    return true;
  });
}

export async function taxAnswer(database: Database, tenant: string): Promise<TaxRegistrationState | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const declined = await client.query('SELECT FROM tax_declined WHERE tenant_id = $1', [tenant]);
    const unpaid = await client.query<{ code: string; name: string }>(
      "SELECT code, name FROM accounts WHERE tenant_id = $1 AND role = 'tax_pending'",
      [tenant],
    );
    return {
      history: found.history.map(({ startsOn, basis, filingMonths, cycleEndMonth }) => ({ from: startsOn, basis, filingMonths, cycleEndMonth })),
      declined: !found.history.length && !!declined.rowCount,
      unpaidAccount: unpaid.rows[0] ?? null,
      takeBack: !!found.id && !(await taxUsed(client, tenant, found.id)),
    };
  });
}

export async function declineTax(database: Database, tenant: string, { user, now }: { user: string; now: Date }): Promise<boolean | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (found.history.length) return refused({ code: 'registered', message: 'the business is registered for tax' });
    const { rowCount } = await client.query(
      'INSERT INTO tax_declined (tenant_id, declined_at, declined_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [tenant, now, user],
    );
    if (rowCount) await record(client, { tenant, at: now, by: { user }, action: 'tax_declined' });
    return !!rowCount;
  });
}
