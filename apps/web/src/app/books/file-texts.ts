import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';

export type Words = Readonly<Record<string, string>>;

const shared: Words = {
  field_count: 'This row does not have three fields.',
  bad_quotes: 'A quotation mark or line ending is out of place.',
  not_utf8: 'The file is not UTF-8 text. Save it as CSV UTF-8.',
  too_many_rows: 'The file has more than 500 rows. Split it.',
  no_books: 'The books are not set up yet. The person who runs the server runs setup first.',
};

export function describe({ code, row, column, value }: ErrorDetail, words: Words): string {
  const where = row === undefined ? '' : column === undefined ? `Row ${row}: ` : `Row ${row}, ${column}: `;
  const all: Words = { ...shared, ...words };
  if (code === 'repeated_code' && value) return `${where}The code ${value} is in the file twice.`;
  return `${where}${(Object.hasOwn(all, code) && all[code]) || 'This could not be accepted.'}`;
}

export function fileProblem(error: ApiError, writing: boolean, { done, unsure }: { done: string; unsure: string }): string {
  if (error.details.some((detail) => detail.row !== undefined)) return `Nothing was ${done}. Correct the file and check it again.`;
  if (error.details.length) return `Nothing was ${done}.`;
  if (error.code === 'unreadable') return 'The file could not be read. Choose it again.';
  if (error.code === 'too_large') return `The file is larger than 256 KB. Nothing was ${done}.`;
  if (writing && (error.status === 0 || error.status >= 500)) return unsure;
  if (error.status === 0) return 'The app is not answering. Check your connection and try again.';
  return `Something went wrong on our side. Nothing was ${done}. Try again.`;
}
