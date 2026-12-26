import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { ContactDetail, ContactDetails, ContactList, ContactRow, DocumentRow } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { shown, type Held } from '../documents/pages.ts';
import { refused, type Refused } from '../refusal.ts';
import { newestOfParty } from '../reports/owed.ts';
import { record, type Actor } from '../users/events.ts';
import { readPurchases, readSales, type Permission } from '../web/permissions.ts';
import { badDetail, contactNamed, lockContacts, tidyName } from './contacts.ts';

export type By = { by: Actor; now: Date };

const contactsAPage = 100;
const documentsAContact = 1000;
const everyDate = '9999-12-31';

const unknown = () => refused({ code: 'no_contact', message: 'there is no such contact' });
const taken = (id: string) => refused({ code: 'contact_exists', value: id, message: 'a contact has this name' });

const sentAs: Record<string, string> = { address_lines: 'addressLines', tax_number: 'taxNumber' };

const invalid = (column: string) => refused({ code: 'bad_contact', column, message: `${column} is missing or not valid` });

export function readDetails(given: unknown, whole = false): ContactDetails | Refused {
  const body = (typeof given === 'object' && given !== null ? given : {}) as Record<string, unknown>;
  const text = (key: string) => (whole || body[key] !== undefined ? body[key] : '');
  const addressLines = whole || body['addressLines'] !== undefined ? body['addressLines'] : [];
  const [name, email, country, taxNumber] = [body['name'], text('email'), text('country'), text('taxNumber')];
  const unreadable = Object.entries({ name, email, country, taxNumber }).find(([, value]) => typeof value !== 'string');
  if (unreadable) return invalid(unreadable[0]);
  if (!Array.isArray(addressLines) || !addressLines.every((line) => typeof line === 'string')) return invalid('addressLines');
  const details = { name: tidyName(name as string), email, country, addressLines, taxNumber } as ContactDetails;
  const field = badDetail(details);
  return field ? invalid(sentAs[field] ?? field) : details;
}

export async function listContacts(
  database: Database,
  tenant: string,
  { search = '', after }: { search?: string; after?: string },
  size = contactsAPage,
): Promise<ContactList> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<ContactRow>(
      `SELECT id, name, email, source_id IS NOT NULL AS "fromSender" FROM contacts
       WHERE tenant_id = $1 AND position(lower($2) IN lower(name)) > 0
         AND ($3::uuid IS NULL OR (lower(name), id) > (SELECT lower(name), id FROM contacts WHERE tenant_id = $1 AND id = $3))
       ORDER BY lower(name), id LIMIT $4`,
      [tenant, search, after ?? null, size + 1],
    ),
  );
  const contacts = rows.slice(0, size);
  return { contacts, next: rows.length > size ? contacts.at(-1)!.id : null };
}

type Stored = ContactDetails & { fromSender: boolean; changedAt: string };

async function stored(client: PoolClient, tenant: string, id: string, lock = '') {
  const { rows } = await client.query<Stored>(
    `SELECT name, email, country, address_lines AS "addressLines", tax_number AS "taxNumber",
       source_id IS NOT NULL AS "fromSender", changed_at::text AS "changedAt"
     FROM contacts WHERE tenant_id = $1 AND id = $2 ${lock}`,
    [tenant, id],
  );
  return rows.at(0);
}

export async function findContact(database: Database, tenant: string, id: string): Promise<ContactDetail | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await stored(client, tenant, id);
    if (!found) return undefined;
    const { rows } = await client.query<Held & { open: boolean }>(
      newestOfParty,
      [tenant, everyDate, tidyName(found.name), documentsAContact + 1],
    );
    const listed = rows.slice(0, documentsAContact).filter((row) => row.open);
    const of = (kind: Held['kind']): DocumentRow[] => listed.filter((row) => row.kind === kind).map(shown);
    return { id, ...found, sales: of('invoice'), purchases: of('bill'), more: rows.length > documentsAContact };
  });
}

export function visibleTo(found: ContactDetail, may: (permission: Permission) => boolean): ContactDetail {
  return { ...found, sales: may(readSales) ? found.sales : [], purchases: may(readPurchases) ? found.purchases : [] };
}

const nanoseconds = (now: Date) => BigInt(now.getTime()) * 1_000_000n;

const columns = ({ name, email, country, addressLines, taxNumber }: ContactDetails) => [
  name,
  email,
  country,
  addressLines,
  taxNumber,
];

export async function addContact(
  database: Database,
  tenant: string,
  details: ContactDetails,
  { by, now }: By,
): Promise<{ id: string } | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockContacts(client, tenant);
    const named = await contactNamed(client, tenant, details.name);
    if (named) return taken(named.id);
    const id = randomUUID();
    await client.query(
      `INSERT INTO contacts (tenant_id, id, changed_at, name, email, country, address_lines, tax_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, id, String(nanoseconds(now)), ...columns(details)],
    );
    await record(client, { tenant, at: now, by, action: 'contact_added', subject: id });
    return { id };
  });
}

export async function changeContact(
  database: Database,
  tenant: string,
  id: string,
  { seen, details }: { seen: string; details: ContactDetails },
  { by, now }: By,
): Promise<{ id: string } | Refused> {
  if (!isUuid(id)) return unknown();
  return database.withTenant(tenant, async (client) => {
    await lockContacts(client, tenant);
    const found = await stored(client, tenant, id, 'FOR UPDATE');
    if (!found) return unknown();
    if (found.fromSender) return refused({ code: 'from_sender', message: 'the contact is changed by who sends it' });
    if (isDeepStrictEqual(columns(found), columns(details))) return { id };
    if (found.changedAt !== seen) return refused({ code: 'contact_changed', message: 'the contact was changed since you read it' });
    const named = await contactNamed(client, tenant, details.name);
    if (named && named.id !== id) return taken(named.id);
    const changedAt = nanoseconds(now) > BigInt(seen) ? nanoseconds(now) : BigInt(seen) + 1n;
    await client.query(
      `UPDATE contacts SET changed_at = $3, name = $4, email = $5, country = $6, address_lines = $7, tax_number = $8
       WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, String(changedAt), ...columns(details)],
    );
    await record(client, { tenant, at: now, by, action: 'contact_changed', subject: id });
    return { id };
  });
}
