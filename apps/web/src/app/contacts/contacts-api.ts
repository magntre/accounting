import { routes, type ContactList, type ContactRow } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { ContactRow };

const text = (value: unknown): value is string => typeof value === 'string';

const isRow = (row: Partial<ContactRow> | null) => [row?.id, row?.name, row?.email].every(text) && typeof row?.fromSender === 'boolean';

export async function contactPage(api: Api, search: string, after: string | null): Promise<ContactList> {
  const asked = new URLSearchParams({ ...(search && { search }), ...(after !== null && { after }) }).toString();
  const body = (await api.get(`/${routes.contacts}${asked && `?${asked}`}`)) as Partial<ContactList> | undefined;
  if (!Array.isArray(body?.contacts) || !body.contacts.every(isRow) || !(body.next === null || text(body.next))) throw badAnswer();
  return body as ContactList;
}
