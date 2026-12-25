import { type WageFileField, WageFileRefused } from '../../wage-file.ts';

const written = /^([0-9]{2})([ -]?)([0-9]{4})\2([0-9]{7})\2([0-9]{2,3})$/;

export function accountDigits(value: string, field: WageFileField, row?: number): string {
  const parts = written.exec(value);
  if (!parts) {
    throw new WageFileRefused(
      'invalid-account',
      field,
      'A bank account is 2 digits of bank, 4 of branch, 7 of account and 2 or 3 of suffix.',
      row,
    );
  }
  const [, bank, , branch, number, suffix] = parts;
  return `${bank}${branch}${number}${suffix}`;
}
