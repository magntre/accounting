import type { hoursPage } from '../../../../payroll-nz/src/views/hours.ts';

type Wire<T> = T extends string | bigint ? string : T extends readonly (infer Item)[] ? Wire<Item>[] : T extends object ? { [Key in keyof T]: Wire<T[Key]> } : T;

export type Week = Wire<ReturnType<typeof hoursPage>>;
export type Row = Week['rows'][number];
export type Cell = Row['cells'][number];

export type Entry = {
  employmentId: string;
  date: string;
  ordinaryHundredths: string;
  overtimeHundredths: string;
  replaces?: string;
};

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const approvable = (ids: readonly string[]) => ids.slice(0, 500);

export function showHours(hundredths: string): string {
  const value = BigInt(hundredths);
  const fraction = String(value % 100n).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${value / 100n}.${fraction}` : String(value / 100n);
}

export function readHours(typed: string): string | undefined {
  const found = /^(\d{0,2})(?:\.(\d{0,2}))?$/.exec(typed.trim());
  if (!found || typed.trim() === '.') return undefined;
  const value = BigInt(found[1] || '0') * 100n + BigInt((found[2] ?? '').padEnd(2, '0'));
  return value <= 2400n ? String(value) : undefined;
}

export function entryOf(employmentId: string, { date, record }: Pick<Cell, 'date' | 'record'>, ordinary: string, overtime: string): Entry | undefined {
  const ordinaryHundredths = readHours(ordinary);
  const overtimeHundredths = readHours(overtime);
  if (ordinaryHundredths === undefined || overtimeHundredths === undefined) return undefined;
  return { employmentId, date, ordinaryHundredths, overtimeHundredths, ...(record && { replaces: record.id }) };
}

const refusals: Readonly<Record<string, string>> = {
  future_date: 'Hours are entered once worked, not ahead.',
  bad_hours: 'A day holds 0 to 24 hours, ordinary and overtime together.',
  not_employed: 'The day is outside the employment.',
  before_switch: 'The day is before the switch to this system.',
  already_entered: 'The day has hours already. Look at the week again and change them.',
  no_hours: 'Enter the hours.',
  not_current: 'These hours have been changed since. Look at the week again.',
  own_entry: 'Another owner has to approve what you entered.',
  unreachable: 'The app is not answering. Check your connection and try again.',
  forbidden: 'You may not do that.',
};

export function hoursProblem({ code, details, requestId }: { code: string; details: readonly { code: string }[]; requestId: string }): string {
  const reason = details[0]?.code ?? code;
  if (Object.hasOwn(refusals, reason)) return refusals[reason]!;
  return requestId ? `That did not work. Try again. Reference: ${requestId}` : 'That did not work. Try again.';
}
