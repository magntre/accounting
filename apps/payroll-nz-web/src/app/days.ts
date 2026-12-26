export type Wire<T> = T extends string | bigint ? string : T extends readonly (infer Item)[] ? Wire<Item>[] : T extends object ? { [Key in keyof T]: Wire<T[Key]> } : T;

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

export const unreadHours = 'Type hours as a number from 0 to 24, such as 7.5.';

export function standing({ approvedBy, corrects }: { approvedBy: string | null; corrects: boolean }): string {
  if (approvedBy !== null) return 'Approved';
  return corrects ? 'Correction waiting' : 'Waiting';
}

export type Kept = 'hours' | 'leave';

const refusals: Readonly<Record<string, (what: Kept) => string>> = {
  future_date: () => 'Hours are entered once worked, not ahead.',
  bad_hours: () => 'A day holds 0 to 24 hours.',
  not_employed: () => 'The day is outside the employment.',
  before_switch: () => 'The day is before the switch to this system.',
  already_entered: (what) => `The day has ${what} already. Look again and change it.`,
  no_hours: () => 'Enter the hours.',
  not_current: () => 'This has been changed since. Look again.',
  not_waiting: () => 'Some of these no longer wait for approval. Look again.',
  own_entry: () => 'Another owner has to approve what you entered.',
  for_owner: () => 'This leave is for an owner to sort out.',
  unreachable: () => 'The app is not answering. Check your connection and try again.',
  forbidden: () => 'You may not do that.',
};

export function dayProblem(what: Kept, { code, details, requestId }: { code: string; details: readonly { code: string }[]; requestId: string }): string {
  const reason = details[0]?.code ?? code;
  if (Object.hasOwn(refusals, reason)) return refusals[reason]!(what);
  return requestId ? `That did not work. Try again. Reference: ${requestId}` : 'That did not work. Try again.';
}
