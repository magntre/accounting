import type { peoplePage, personPage } from '../../../../payroll-nz/src/views/people.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { Wire } from '../days.ts';

export type People = Wire<ReturnType<typeof peoplePage>>;
export type Person = Wire<NonNullable<ReturnType<typeof personPage>>>;
export type Role = Person['employments'][number];

export type Held = { state: 'given-and-valid'; lastDigits: string; reference: string } | { state: 'not-given' };
export type NewPerson = { code: string; name: string; born: string; ird: Held; bank: Held };
export type NewRole = { code: string; role: string; start: string; end: null };

export type Fields = Readonly<Record<string, string>>;

export const numbers = [
  { key: 'ird', label: 'IRD number', digits: 3 },
  { key: 'bank', label: 'Bank account', digits: 4 },
] as const;

function heldOf(fields: Fields, { key, label, digits }: (typeof numbers)[number]): Held | string {
  const state = fields[`${key}State`];
  if (state === 'not-given') return { state };
  if (state !== 'given-and-valid') return `${label}: say whether they have given it.`;
  const lastDigits = (fields[`${key}Digits`] ?? '').trim();
  const reference = (fields[`${key}Reference`] ?? '').trim();
  if (lastDigits.length !== digits || !/^[0-9]+$/.test(lastDigits)) return `${label}: give the last ${digits} digits only.`;
  return reference ? { state, lastDigits, reference } : `${label}: say where you keep the full number.`;
}

export function personOf(fields: Fields): NewPerson | string {
  const [code, name, born] = [fields['code'], fields['name'], fields['born']].map((value) => (value ?? '').trim());
  if (!code || !name || !born) return 'Give the code, the name and the date of birth.';
  const ird = heldOf(fields, numbers[0]);
  if (typeof ird === 'string') return ird;
  const bank = heldOf(fields, numbers[1]);
  return typeof bank === 'string' ? bank : { code, name, born, ird, bank };
}

export function roleOf(code: string, fields: Fields): NewRole | string {
  const role = (fields['role'] ?? '').trim();
  const start = fields['start'] ?? '';
  return role && start ? { code, role, start, end: null } : 'Give the role and the day they started.';
}

const columns: Readonly<Record<string, string>> = {
  employee: 'Code',
  name: 'Name',
  born: 'Date of birth',
  ird_last_digits: 'IRD number, last digits',
  ird_reference: 'IRD number, where it is kept',
  bank_last_digits: 'Bank account, last digits',
  bank_reference: 'Bank account, where it is kept',
  role: 'Role',
  start: 'First day',
};

type Failure = { readonly requestId: string; readonly details: readonly { readonly code: string; readonly column?: string }[] };

export function peopleProblem({ requestId, details }: Failure): string {
  const said = details.flatMap(({ column, code }) => (column && Object.hasOwn(columns, column) ? [`${columns[column]}: ${code}.`] : []));
  if (said.length) return said.join(' ');
  return requestId ? `That did not work. Try again. Reference: ${requestId}` : 'That did not work. Try again.';
}

export function roleSaid({ role, start, end }: { role: string; start: string; end: string | null }, year: number): string {
  return `${role}, from ${formatDay(start, year)}${end === null ? '' : ` to ${formatDay(end, year)}`}`;
}

const missing: Readonly<Record<Person['missing'][number], string>> = {
  employment: 'a role and the day they started',
  declaration: 'their tax and KiwiSaver declaration',
  terms: 'their pay terms',
};

export const missingSaid = (all: Person['missing']) => all.map((one) => missing[one]);
export const fromFile = (all: Person['missing']) => all.some((one) => one !== 'employment');
