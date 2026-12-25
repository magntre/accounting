import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';
import type { Imported } from './books-api.ts';

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

export const changes = ({ added, renamed }: Imported) => added + renamed;

export const summary = ({ added, renamed, unchanged }: Imported) => `${count(added, 'new account')}, ${renamed} renamed, ${unchanged} unchanged.`;

export const importLabel = (result: Imported) => `Import ${count(changes(result), 'account')}`;

const rows: Readonly<Record<string, string>> = {
  bad_code: 'Use 1 to 20 letters, digits, dots or hyphens.',
  repeated_code: 'This code is in the file twice.',
  bad_name: 'Give a name of 1 to 100 characters.',
  bad_type: 'Use asset, liability, equity, income or expense.',
  type_changed: 'This account already has another type, and a type cannot change.',
  field_count: 'This row does not have three fields.',
  bad_quotes: 'A quotation mark or line ending is out of place.',
  bad_header: 'The first row must be code,name,type.',
  not_utf8: 'The file is not UTF-8 text. Save it as CSV UTF-8.',
  too_many_rows: 'The file has more than 500 rows. Split it.',
  no_books: 'The books are not set up yet. An administrator runs setup first.',
};

export function rowProblem({ code, row, column }: ErrorDetail): string {
  const where = row === undefined ? '' : column === undefined ? `Row ${row}: ` : `Row ${row}, ${column}: `;
  return `${where}${(Object.hasOwn(rows, code) && rows[code]) || 'This could not be accepted.'}`;
}

export function problem(step: 'check' | 'import', error: ApiError): string {
  if (error.details.some((detail) => detail.row !== undefined)) return 'Nothing was imported. Correct the file and check it again.';
  if (error.details.length) return 'Nothing was imported.';
  if (error.code === 'unreadable') return 'The file could not be read. Choose it again.';
  if (error.code === 'too_large') return 'The file is larger than 256 KB. Nothing was imported.';
  if (step === 'import' && (error.status === 0 || error.status >= 500)) return 'We could not tell whether the chart was imported. Look at the list, then check the file again.';
  if (error.status === 0) return 'The app is not answering. Check your connection and try again.';
  return 'Something went wrong on our side. Nothing was imported. Try again.';
}
