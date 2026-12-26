import { isTenant as isUuid } from '../database/database.ts';
import { tidyName } from '../invoices/contacts.ts';
import { refused, type Refused } from '../refusal.ts';

export type ContactGiven = { id: string } | { name: string };
export type Annotation = { contact?: ContactGiven; note?: string };

const text = (most: number) => new RegExp(`^[^\\p{Cc}\\p{Zl}\\p{Zp}\\u202a-\\u202e\\u2066-\\u2069]{1,${most}}$`, 'u');
const noteText = text(500);
const nameText = text(200);

export function readNote(given: unknown): string | null {
  const trimmed = typeof given === 'string' ? given.trim() : '';
  return noteText.test(trimmed) ? trimmed : null;
}

const badContact = () => refused({ code: 'bad_contact', message: 'the contact is an id, or a name of 1 to 200 characters' });

function readContactGiven(given: unknown): ContactGiven | Refused {
  if (typeof given !== 'object' || given === null || Object.keys(given).length !== 1) return badContact();
  if ('id' in given) {
    const id = typeof given.id === 'string' ? given.id.toLowerCase() : '';
    return isUuid(id) ? { id } : badContact();
  }
  if (!('name' in given) || typeof given.name !== 'string') return badContact();
  const name = tidyName(given.name);
  return nameText.test(name) ? { name } : badContact();
}

export function readAnnotation({ contact, note }: { contact?: unknown; note?: unknown }): Annotation | Refused {
  const read: Annotation = {};
  if (note !== undefined && note !== null) {
    const trimmed = typeof note === 'string' ? note.trim() : undefined;
    if (trimmed === undefined || (trimmed && !noteText.test(trimmed))) {
      return refused({ code: 'bad_note', message: 'the note is one line of at most 500 characters' });
    }
    if (trimmed) read.note = trimmed;
  }
  if (contact !== undefined && contact !== null) {
    const found = readContactGiven(contact);
    if ('refused' in found) return found;
    read.contact = found;
  }
  return read;
}
