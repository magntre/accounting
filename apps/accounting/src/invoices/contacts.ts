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
  if (!nameText.test(given.name)) return { field: 'name' };
  if (!emailText.test(given.email)) return { field: 'email' };
  if (!country.test(given.country)) return { field: 'country' };
  if (given.address_lines.length > 6 || !given.address_lines.every((line) => addressLine.test(line))) {
    return { field: 'address_lines' };
  }
  if (!taxNumber.test(given.tax_number)) return { field: 'tax_number' };
  return {
    sourceId: given.source_id,
    changedAt,
    name: given.name,
    email: given.email,
    country: given.country,
    addressLines: given.address_lines,
    taxNumber: given.tax_number,
  };
}

const values = ({ name, email, country, addressLines, taxNumber }: Contact) =>
  JSON.stringify([name, email, country, addressLines, taxNumber]);

export const tidyName = (name: string) => name.trim().replace(/\s+/g, ' ');

export async function contactNamed(client: PoolClient, tenant: string, name: string) {
  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT id, name FROM contacts WHERE tenant_id = $1 AND lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = lower($2)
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
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO contacts (tenant_id, changed_at, name, email, country, address_lines, tax_number)
     VALUES ($1, $2, $3, '', '', '{}', '') RETURNING id`,
    [tenant, String(BigInt(now.getTime()) * 1_000_000n), tidyName(name)],
  );
  return rows[0]!.id;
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
