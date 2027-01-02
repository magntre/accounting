import type { peoplePage, personPage } from '../../../../payroll-nz/src/views/people.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { money } from '../runs/runs.ts';
import type { Wire } from '../days.ts';

export type People = Wire<ReturnType<typeof peoplePage>>;
export type Person = Wire<NonNullable<ReturnType<typeof personPage>>>;
export type Role = Person['employments'][number];

export type Held = { state: 'given-and-valid'; lastDigits: string; reference: string } | { state: 'not-given' };
export type NewPerson = { code: string; name: string; born: string; ird: Held; bank: Held };
export type NewRole = { code: string; role: string; start: string; end: null };
export type End = { code: string; role: string; start: string; end: string | null; endReason: string | null };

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

export function endOf(code: string, { role, start }: Role, fields: Fields): End | string {
  const end = fields['end'] ?? '';
  const endReason = (fields['endReason'] ?? '').trim();
  if (!end || !endReason) return 'Give the last day and why they left.';
  return end < start ? 'The last day is on or after the first day.' : { code, role, start, end, endReason };
}

export const noEnd = (code: string, { role, start }: Role): End => ({ code, role, start, end: null, endReason: null });

export type TouchedRun = { run: string; from: string; to: string; payDate: string };

export const oldestFirst = (runs: readonly unknown[]) => (runs.length > 1 ? ' Correct the oldest first.' : '');

export function touchedSaid({ from, to, payDate }: TouchedRun, year: number): string {
  return `${formatDay(from, year)} to ${formatDay(to, year)}, pay date ${formatDay(payDate, year)}`;
}

export function bornSinceSaid({ bornSince }: Pick<Person, 'bornSince'>, year: number) {
  return bornSince.map(({ from, to, run, correction }, at) => {
    const approved = `The pay for ${formatDay(from, year)} to ${formatDay(to, year)} was approved on the old date of birth, and the new one gives a different age for a pay check.`;
    const next = correction
      ? 'A correction of that pay run is waiting for approval.'
      : `Calculate a correction of that pay run.${at === 0 ? oldestFirst(bornSince) : ''}`;
    return { run: correction ?? run, said: `${approved} ${next}`, open: correction ? 'Open the correction' : 'Open the pay run' };
  });
}

export function paidAfterSaid({ end, paidAfter: paid }: Role, year: number) {
  if (end === null) return [];
  return paid.map(({ from, to, run, correction, kept }) => {
    if (kept !== undefined) {
      const said = `In the pay for ${formatDay(from, year)} to ${formatDay(to, year)}, paid ${money({ minor: kept })} before tax for days after their last day; not repaid and no agreement.`;
      return { run, said, open: 'Open the pay run', lasting: true };
    }
    const approved = `The pay for ${formatDay(from, year)} to ${formatDay(to, year)} was approved before this last day was recorded`;
    const open = correction ? 'A correction of that pay run is waiting for approval.' : 'If the day is right, calculate a correction of that pay run.';
    return {
      run: correction ?? run,
      said:
        from <= end
          ? `${approved}, so it has no final pay, such as holiday pay owed. ${open}`
          : `${approved}, and is for days after it. If the day is wrong, correct it. If it is right, ${correction ? 'the correction waiting for approval brings this pay to $0.00.' : 'calculate a correction of that pay run: it brings this pay to $0.00.'}`,
      open: correction ? 'Open the correction' : 'Open the pay run',
      lasting: false,
    };
  });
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
  end: 'Last day',
  end_reason: 'Why they left',
};

const noEmployer =
  'No employer is set up for this payroll yet, so nothing can be saved. The person who runs your server does it, with the payroll command “setup”.';

const reasonSaid = (reason: string) => (reason === 'set up the employer first' ? noEmployer : `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`);

export function codeTaken(people: People['people'], code: string): string | undefined {
  const holder = people.find((person) => person.code === code);
  return holder && `This code is already used by ${holder.name}.`;
}

type Failure = { readonly requestId: string; readonly details: readonly { readonly code: string; readonly column?: string }[] };

export function peopleProblem({ requestId, details }: Failure): string {
  const said = details.flatMap(({ column, code }) => {
    if (!column || !Object.hasOwn(columns, column)) return [];
    return [column === 'employee' && code === 'is already used' ? 'This code is already used.' : `${columns[column]}: ${code}.`];
  });
  const year = new Date().getFullYear();
  if (said.length) return said.join(' ').replace(/\d{4}-\d{2}-\d{2}/g, (day) => formatDay(day, year));
  if (details.length) return details.map(({ code }) => reasonSaid(code)).join(' ');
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
