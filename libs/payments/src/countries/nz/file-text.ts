import { type WageFileField, WageFileRefused } from '../../wage-file.ts';

const macron = /\u0304/g;
const allowed = /^[A-Za-z0-9 '&/#?:_.-]*$/;

export function fileText(value: string, field: WageFileField, longest: number, row?: number): string {
  const text = value.normalize('NFD').replace(macron, '');
  if (!allowed.test(text) || text !== text.trim() || text.startsWith('-') || text.length > longest) {
    throw new WageFileRefused(
      'invalid-text',
      field,
      `The ${field} takes up to ${longest} of the letters a to z, digits, spaces and - ' & / # ? : _ . ` +
        'with no space at either end and no hyphen at the start.',
      row,
    );
  }
  return text;
}

export function requiredFileText(value: string, field: WageFileField, longest: number, row?: number): string {
  const text = fileText(value, field, longest, row);
  if (text === '') throw new WageFileRefused('invalid-text', field, `The ${field} is missing.`, row);
  return text;
}
