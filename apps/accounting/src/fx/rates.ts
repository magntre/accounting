import type { PoolClient } from 'pg';
import { countries } from '../countries/countries.ts';
import type { Country } from '../countries/country.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { judgeRates, type Judged, type Stored } from './guard.ts';
import type { RateRow } from './rate-file.ts';
import { rangesFor, type RateSettings } from './settings.ts';

export type Given = (today: string) => { rates: RateRow[] } | Refused;
export type Importing = { settings: RateSettings; by: Actor; now: Date; confirmed: boolean; dryRun?: boolean };
type Numbered = Stored & { number: number };

const columns = `currency, rate_date::text AS date, trim_scale(quoted)::text AS quoted, quote, source, number`;

async function books(client: PoolClient, tenant: string): Promise<{ country: Country; timeZone: string } | Refused> {
  const { rows } = await client.query<{ country: string; timeZone: string }>(
    'SELECT country, time_zone AS "timeZone" FROM books WHERE tenant_id = $1',
    [tenant],
  );
  const country = countries.find(({ code }) => code === rows[0]?.country);
  if (!country) return refused({ code: 'no_books', message: 'the books are not set up' });
  return { country, timeZone: rows[0].timeZone };
}

export async function storedRates(client: PoolClient, tenant: string, currency?: string): Promise<Numbered[]> {
  const { rows } = await client.query<Numbered>(
    `SELECT DISTINCT ON (currency, rate_date) ${columns} FROM rates
     WHERE tenant_id = $1 AND ($2::text IS NULL OR currency = $2) ORDER BY currency, rate_date, number DESC`,
    [tenant, currency ?? null],
  );
  return rows;
}

export const ratesPerPage = 100;

export async function ratePage(
  database: Database,
  tenant: string,
  currency: string,
  before: string | undefined,
): Promise<{ rates: Stored[]; next: string | null }> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<Numbered>(
      `SELECT DISTINCT ON (rate_date) ${columns} FROM rates
       WHERE tenant_id = $1 AND currency = $2 AND ($3::date IS NULL OR rate_date < $3)
       ORDER BY rate_date DESC, number DESC LIMIT $4`,
      [tenant, currency, before ?? null, ratesPerPage + 1],
    ),
  );
  const rates = rows.slice(0, ratesPerPage);
  return { rates, next: rows.length > ratesPerPage ? rates[rates.length - 1].date : null };
}

export async function rateOn(
  client: PoolClient,
  tenant: string,
  currency: string,
  date: string,
  maxAgeDays: number,
): Promise<Stored | Refused> {
  const { rows } = await client.query<Numbered>(
    `SELECT ${columns} FROM rates
     WHERE tenant_id = $1 AND currency = $2 AND rate_date BETWEEN $3::date - $4::integer AND $3::date
     ORDER BY rate_date DESC, number DESC LIMIT 1`,
    [tenant, currency, date, maxAgeDays],
  );
  if (rows.length) return rows[0];
  const message = `there is no ${currency} rate for ${date} or the ${maxAgeDays} days before it`;
  return refused({ code: 'no_rate', value: currency, message });
}

async function append(client: PoolClient, tenant: string, by: Actor, rows: RateRow[], stored: Numbered[]) {
  const last = new Map(stored.map(({ currency, date, number }) => [`${currency} ${date}`, number]));
  await client.query(
    `INSERT INTO rates (tenant_id, user_id, operator, currency, rate_date, number, quoted, quote, source)
     SELECT $1, $2, $3, * FROM unnest($4::text[], $5::date[], $6::integer[], $7::numeric[], $8::text[], $9::text[])`,
    [
      tenant,
      'user' in by ? by.user : null,
      'operator' in by ? by.operator : null,
      rows.map(({ currency }) => currency),
      rows.map(({ date }) => date),
      rows.map(({ currency, date }) => (last.get(`${currency} ${date}`) ?? 0) + 1),
      rows.map(({ quoted }) => quoted),
      rows.map(({ quote }) => quote),
      rows.map(({ source }) => source),
    ],
  );
}

export function importRates(
  database: Database,
  tenant: string,
  given: Given,
  { settings, by, now, confirmed, dryRun }: Importing,
): Promise<Judged | Refused> {
  return database.withTenant(tenant, async (client) => {
    if (!dryRun) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`rates ${tenant}`]);
    const found = await books(client, tenant);
    if ('refused' in found) return found;
    const file = given(today(found.timeZone, now));
    if ('refused' in file) return file;
    const stored = await storedRates(client, tenant);
    const limits = { ranges: rangesFor(found.country, settings), maxChangePercent: settings.maxChangePercent };
    const judged = judgeRates(file.rates, stored, limits, confirmed);
    if ('refused' in judged || !judged.added.length || dryRun) return judged;
    await append(client, tenant, by, judged.added, stored);
    await record(client, { tenant, at: now, by, action: 'rates_imported' });
    return judged;
  });
}
