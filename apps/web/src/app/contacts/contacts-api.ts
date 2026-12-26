import { routes, type ContactDetail, type ContactDetails, type ContactList, type ContactRow } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { isRow as isDocument } from '../documents/documents-api.ts';

export type { ContactDetail, ContactDetails, ContactRow };

const text = (value: unknown): value is string => typeof value === 'string';

const isRow = (row: Partial<ContactRow> | null) => [row?.id, row?.name, row?.email].every(text) && typeof row?.fromSender === 'boolean';

export async function contactPage(api: Api, search: string, after: string | null): Promise<ContactList> {
  const asked = new URLSearchParams({ ...(search && { search }), ...(after !== null && { after }) }).toString();
  const body = (await api.get(`/${routes.contacts}${asked && `?${asked}`}`)) as Partial<ContactList> | undefined;
  if (!Array.isArray(body?.contacts) || !body.contacts.every(isRow) || !(body.next === null || text(body.next))) throw badAnswer();
  return body as ContactList;
}

const one = (id: string) => `/${routes.contact.replace(':id', encodeURIComponent(id))}`;

export async function oneContact(api: Api, id: string): Promise<ContactDetail> {
  const body = (await api.get(one(id))) as Partial<ContactDetail> | undefined;
  const valid =
    body &&
    [body.id, body.name, body.email, body.country, body.taxNumber, body.changedAt].every(text) &&
    Array.isArray(body.addressLines) &&
    body.addressLines.every(text) &&
    typeof body.fromSender === 'boolean' &&
    typeof body.more === 'boolean' &&
    [body.sales, body.purchases].every((rows) => Array.isArray(rows) && rows.every(isDocument));
  if (!valid) throw badAnswer();
  return body as ContactDetail;
}

export async function saveContact(api: Api, details: ContactDetails, over: Pick<ContactDetail, 'id' | 'changedAt'> | null): Promise<string> {
  const path = over ? one(over.id) : `/${routes.contacts}`;
  const body = (await api.post(path, over ? { ...details, changedAt: over.changedAt } : details)) as { id?: unknown } | undefined;
  if (!text(body?.id)) throw badAnswer();
  return body.id;
}
