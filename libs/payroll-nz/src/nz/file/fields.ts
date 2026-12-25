import type { CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import type { Money } from '../../run/money.ts';

const printableAscii = /^[\x20-\x7e]+$/;
const notInText = /[,"[\]\\]|^[=+@-]/;

function refuse(message: string): never {
  throw new InvalidInput('invalid-file-field', message);
}

export function text(label: string, value: string, longest: number): string {
  if (value !== value.trim() || !printableAscii.test(value) || notInText.test(value) || value.length > longest) {
    refuse(
      `${label} cannot go in the file: use 1 to ${longest} letters, digits, spaces and punctuation of an English keyboard, ` +
        'with no macrons, commas, double quotes, square brackets or backslashes and no space at either end and no =, +, - or @ at the start.',
    );
  }
  return value;
}

export function phone(label: string, value: string): string {
  if (value !== value.trim() || !/^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/.test(value)) {
    refuse(`${label} cannot go in the file: use up to 12 letters, digits, spaces or hyphens, starting with a letter or digit.`);
  }
  return value;
}

export function email(label: string, value: string): string {
  if (!/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(value) || value.includes('..') || value.length > 60) {
    refuse(`${label} cannot go in the file: use an address of up to 60 letters, digits and - _ . with one @ and no two dots together.`);
  }
  return value;
}

export function date(value: CalendarDate): string {
  return value.replaceAll('-', '');
}

export function cents({ minor }: Money): string {
  return String(minor);
}

export function line(fields: readonly string[]): string {
  return `${fields.join(',')}\r\n`;
}
