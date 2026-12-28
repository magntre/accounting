import { readTime, showTime } from '../../../payroll-nz/src/views/time.ts';

export type Wire<T> = T extends string | bigint ? string : T extends readonly (infer Item)[] ? Wire<Item>[] : T extends object ? { [Key in keyof T]: Wire<T[Key]> } : T;

export const approvable = (ids: readonly string[]) => ids.slice(0, 500);

export const showHours = (seconds: string) => showTime(BigInt(seconds));

export function readHours(typed: string): string | undefined {
  const read = readTime(typed);
  return read && 'seconds' in read ? String(read.seconds) : undefined;
}

export function unreadHours(...typed: readonly string[]): string {
  for (const one of typed) {
    const read = readTime(one);
    if (read && 'near' in read) return `${one.trim()} hours is not a whole minute. Type ${read.near.join(' or ')}.`;
  }
  return 'Type hours from 0 to 24, such as 7.5 or 7:20.';
}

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
  not_whole_minutes: () => 'Hours are kept in whole minutes.',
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
