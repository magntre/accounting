import { isTenant as isUuid } from '../database/database.ts';
import { isDate } from '../dates.ts';

export type Place = { date: string; id: string };

export const pageSize = 100;

export function cursorOf({ date, id }: Place): string {
  return Buffer.from(`${date} ${id}`).toString('base64url');
}

export function placeOf(cursor: string): Place | undefined {
  const [date, id, ...more] = Buffer.from(cursor, 'base64url').toString().split(' ');
  return !more.length && isDate(date) && isUuid(id ?? '') ? { date, id } : undefined;
}

export function pageOf<T extends Place>(rows: T[], size = pageSize): { lines: T[]; next: string | null } {
  const lines = rows.slice(0, size);
  return { lines, next: rows.length > size ? cursorOf(lines.at(-1)!) : null };
}
