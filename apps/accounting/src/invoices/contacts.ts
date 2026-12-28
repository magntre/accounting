import type { PoolClient } from 'pg';
import { instantNotAhead } from '../dates.ts';

export type ContactRequest = {
  source_id: string;
  changed_at: string;
  name: string;
  email: string;
  country: string;
  address_lines: string[];
  tax_number: string;
};

export type Contact = {
  sourceId: string;
  changedAt: bigint;
  name: string;
  email: string;
  country: string;
  addressLines: string[];
  taxNumber: string;
};

export type ContactOutcome = 'STORED' | 'UNCHANGED' | 'STALE';

const text = (least: number, most: number) => new RegExp(`^\\P{Cc}{${least},${most}}$`, 'u');
const sourceId = /^[\x20-\x7e]{1,128}$/;
const nameText = text(1, 200);
const emailText = text(0, 254);
const country = /^([A-Z]{2})?$/;
const addressLine = text(0, 200);
const taxNumber = text(0, 30);

export function readContact(given: ContactRequest | null | undefined, now: Date): Contact | { field: string } {
  if (!given || !sourceId.test(given.source_id)) return { field: 'source_id' };
  const changedAt = instantNotAhead(given.changed_at, now);
  if (changedAt === undefined) return { field: 'changed_at' };
  const { name, email, country, address_lines: addressLines, tax_number: taxNumber } = given;
  const details = { name, email, country, addressLines, taxNumber };
  const field = badDetail(details);
  return field ? { field } : { sourceId: given.source_id, changedAt, ...details };
}

export type Details = Omit<Contact, 'sourceId' | 'changedAt'>;

export function badDetail({ name, email, country: code, addressLines, taxNumber: number }: Details): string | undefined {
  if (!nameText.test(name)) return 'name';
  if (!emailText.test(email)) return 'email';
  if (!country.test(code)) return 'country';
  if (addressLines.length > 6 || !addressLines.every((line) => addressLine.test(line))) return 'address_lines';
  return taxNumber.test(number) ? undefined : 'tax_number';
}

const values = ({ name, email, country, addressLines, taxNumber }: Contact) =>
  JSON.stringify([name, email, country, addressLines, taxNumber]);

export const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+$/.test(email);

export const tidyName = (name: string) => name.trim().replace(/\s+/g, ' ');

export const sameName = (column: string) => `lower(btrim(regexp_replace(${column}, '\\s+', ' ', 'g')))`;

export async function lockContacts(client: PoolClient, tenant: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ' contacts', 0))", [tenant]);
}

export async function contactNamed(client: PoolClient, tenant: string, name: string) {
  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT id, name FROM contacts WHERE tenant_id = $1 AND ${sameName('name')} = lower($2)
     ORDER BY source_id NULLS FIRST, id LIMIT 1`,
    [tenant, tidyName(name)],
  );
  return rows.at(0);
}

export async function contactById(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ id: string; name: string }>('SELECT id, name FROM contacts WHERE tenant_id = $1 AND id = $2', [
    tenant,
    id,
  ]);
  return rows.at(0);
}

export async function contactFromName(client: PoolClient, tenant: string, name: string, now: Date): Promise<string> {
  const found = await contactNamed(client, tenant, name);
  if (found) return found.id;
  await lockContacts(client, tenant);
  const made = await contactNamed(client, tenant, name);
  if (made) return made.id;
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO contacts (tenant_id, changed_at, name, email, country, address_lines, tax_number)
     VALUES ($1, $2, $3, '', '', '{}', '') RETURNING id`,
    [tenant, String(BigInt(now.getTime()) * 1_000_000n), tidyName(name)],
  );
  return rows[0]!.id;
}

export async function unnamed(client: PoolClient, tenant: string, names: string[]): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM (SELECT DISTINCT ${sameName('n')} AS key FROM unnest($2::text[]) n) given
     WHERE NOT EXISTS (SELECT FROM contacts c WHERE c.tenant_id = $1 AND ${sameName('c.name')} = given.key)`,
    [tenant, names],
  );
  return rows[0]!.count;
}

export function judgeContact(stored: Contact, given: Contact): ContactOutcome {
  if (given.changedAt < stored.changedAt) return 'STALE';
  return values(given) === values(stored) ? 'UNCHANGED' : 'STORED';
}

export async function keepContact(client: PoolClient, tenant: string, given: Contact): Promise<ContactOutcome> {
  const row = [
    tenant,
    given.sourceId,
    String(given.changedAt),
    given.name,
    given.email,
    given.country,
    given.addressLines,
    given.taxNumber,
  ];
  const added = await client.query(
    `INSERT INTO contacts (tenant_id, source_id, changed_at, name, email, country, address_lines, tax_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id, source_id) DO NOTHING`,
    row,
  );
  if (added.rowCount) return 'STORED';
  const { rows } = await client.query<Omit<Contact, 'changedAt'> & { changedAt: string }>(
    `SELECT source_id AS "sourceId", changed_at::text AS "changedAt", name, email, country,
       address_lines AS "addressLines", tax_number AS "taxNumber"
     FROM contacts WHERE tenant_id = $1 AND source_id = $2 FOR UPDATE`,
    [tenant, given.sourceId],
  );
  const outcome = judgeContact({ ...rows[0]!, changedAt: BigInt(rows[0]!.changedAt) }, given);
  if (outcome === 'STORED' || given.changedAt > BigInt(rows[0]!.changedAt)) {
    await client.query(
      `UPDATE contacts SET changed_at = $3, name = $4, email = $5, country = $6, address_lines = $7, tax_number = $8
       WHERE tenant_id = $1 AND source_id = $2`,
      row,
    );
  }
  return outcome;
}
