import type { PoolClient } from 'pg';
import type { InvoiceSettings } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Context } from './drafts.ts';
import { isPrefix, usualNumbering } from './invoice-number.ts';
import { looksLikeEmail } from '../invoices/contacts.ts';

export const usualSettings: InvoiceSettings = {
  addressLines: [],
  email: '',
  phone: '',
  website: '',
  prefix: usualNumbering.prefix,
  dueDays: 14,
};

const line = (longest: number) => new RegExp(`^\\P{Cc}{0,${longest}}$`, 'u');

const texts = { email: line(254), phone: line(50), website: line(200) };

const addressLine = line(200);

export function readSettings(given: unknown): InvoiceSettings | Refused {
  const { addressLines, email, phone, website, prefix, dueDays } = (given ?? {}) as Record<string, unknown>;
  const no = (code: string, message: string) => refused({ code, column: code, message });
  if (!Array.isArray(addressLines) || addressLines.length > 6 || !addressLines.every((each) => typeof each === 'string' && addressLine.test(each))) {
    return no('addressLines', 'an address is at most 6 lines of 200 characters');
  }
  for (const [name, value] of Object.entries({ email, phone, website }) as [keyof typeof texts, unknown][]) {
    if (typeof value !== 'string' || !texts[name].test(value)) return no(name, `the ${name} is too long or not one line of text`);
  }
  const address = (email as string).trim();
  if (address && !looksLikeEmail(address)) return refused({ code: 'email_form', column: 'email', message: 'this does not look like an email address' });
  if (typeof prefix !== 'string' || !isPrefix(prefix)) return no('prefix', 'a prefix is up to 20 letters, digits, dots, slashes or hyphens');
  if (!Number.isInteger(dueDays) || (dueDays as number) < 0 || (dueDays as number) > 365) return no('dueDays', 'days until due are a whole number from 0 to 365');
  return {
    addressLines: (addressLines as string[]).map((each) => each.trim()).filter(Boolean),
    email: address,
    phone: (phone as string).trim(),
    website: (website as string).trim(),
    prefix,
    dueDays: dueDays as number,
  };
}

export async function settingsFor(client: PoolClient, tenant: string): Promise<InvoiceSettings> {
  const { rows } = await client.query<InvoiceSettings>(
    'SELECT address_lines AS "addressLines", email, phone, website, prefix, due_days AS "dueDays" FROM invoice_settings WHERE tenant_id = $1',
    [tenant],
  );
  return rows[0] ?? usualSettings;
}

export const invoiceSettings = (database: Database, tenant: string): Promise<InvoiceSettings> =>
  database.withTenant(tenant, (client) => settingsFor(client, tenant));

export async function setInvoiceSettings(database: Database, tenant: string, settings: InvoiceSettings, { by, now }: Context): Promise<InvoiceSettings> {
  const { addressLines, email, phone, website, prefix, dueDays } = settings;
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO invoice_settings AS s (tenant_id, address_lines, email, phone, website, prefix, due_days) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id) DO UPDATE SET address_lines = $2, email = $3, phone = $4, website = $5, prefix = $6, due_days = $7
       WHERE (s.address_lines, s.email, s.phone, s.website, s.prefix, s.due_days) IS DISTINCT FROM ($2::text[], $3, $4, $5, $6, $7::integer)`,
      [tenant, addressLines, email, phone, website, prefix, dueDays],
    );
    if (rowCount) await record(client, { tenant, at: now, by, action: 'invoice_settings_set', subject: tenant });
    return settings;
  });
}
