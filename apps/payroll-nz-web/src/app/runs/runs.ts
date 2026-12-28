import type { runPage, runsPage } from '../../../../payroll-nz/src/views/pay-runs.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { showHours, type Wire } from '../days.ts';

export type Runs = Wire<ReturnType<typeof runsPage>>;
export type Run = Wire<ReturnType<typeof runPage>>;
export type Summary = Run['run'];

export const frequencyNames: Readonly<Record<Summary['frequency'], string>> = {
  weekly: 'Weekly',
  fortnightly: 'Every two weeks',
  'four-weekly': 'Every four weeks',
  monthly: 'Monthly',
};

export type Calculation = {
  frequency: string;
  from: string;
  payDate: string;
  anniversaryDayInPeriod: boolean;
  replaces?: string;
};

export function calculationOf(typed: Calculation): Calculation | string {
  if (!typed.from) return 'Choose the first day of the period.';
  return typed.payDate ? typed : 'Choose the pay date.';
}

export const again = ({ id, frequency, from, payDate }: Summary): Calculation => ({
  frequency,
  from,
  payDate,
  anniversaryDayInPeriod: false,
  replaces: id,
});

export const money = ({ minor }: { minor: string }) => `$${formatFigure(minor, 2)}`;

export function worked(minutes: string): string {
  const hundredths = (BigInt(minutes) * 100n + 30n) / 60n;
  return `${showHours(String(hundredths))} ${hundredths === 100n ? 'hour' : 'hours'}`;
}

export function standingOf({ approvedBy, replaced, corrects }: Pick<Summary, 'approvedBy' | 'replaced' | 'corrects'>): string {
  if (replaced) return 'Replaced';
  if (approvedBy !== null) return 'Approved';
  return corrects === null ? 'Waiting' : 'Correction, waiting';
}

export const bringUpToDate = (approved: boolean) =>
  approved
    ? 'To bring the pay up to date, calculate a correction. It is made beside this run, and nothing changes until you approve it.'
    : 'Calculate it again to bring the pay up to date.';

export const correctionNote = (run: { correction: string | null; inCorrection: boolean }) => {
  if (run.correction === null) return 'calculate';
  return run.inCorrection ? 'in_hand' : 'behind';
};

export function changeSaid({ minor }: { minor: string }): string {
  if (minor === '0') return money({ minor });
  return minor.startsWith('-') ? `−${money({ minor: minor.slice(1) })}` : `+${money({ minor })}`;
}

export function settlingSaid(name: string, { minor }: { minor: string }, draft: boolean): string | null {
  if (minor === '0') return null;
  if (!minor.startsWith('-')) return `Still to pay: ${money({ minor })}.`;
  const back = `Paid too much: ${money({ minor: minor.slice(1) })}. This is not taken off a later pay. Agree with ${name} how it is paid back.`;
  return draft
    ? `${back} Until it is paid back, or you have agreed with ${name} that it will be, it still counts as pay for tax. If this pay has been paid, approve the correction only once one of the two is so.`
    : back;
}

export function changedSaid(changed: Summary['changed']): string {
  const altered = changed.filter(({ added }) => !added).map(({ name, role, what }) => `${what.join(' and ')} of ${name} (${role})`);
  const added = changed.filter((one) => one.added).map(({ name, role }) => `${name} (${role})`);
  return [
    altered.length ? `Changed after this run was calculated: ${altered.join('; ')}.` : '',
    added.length ? `Not in this run: ${added.join('; ')}, added after it was calculated.` : '',
  ].filter(Boolean).join(' ');
}

export const belowMinimum = ({ amount, minimum }: Run['pays'][number]['notices'][number]) =>
  `${money(amount)} is paid for time whose minimum wage is ${money(minimum)}. Check it before you approve.`;

export const paidWithoutOvertime = (dates: readonly string[]) =>
  `Paid without overtime: ${dates.join(', ')}. Overtime was worked in the four weeks before. If they would have worked overtime then, give the hours under “Would the day have been worked?” and calculate the run again.`;

export function reasonSaid(reason: string, people: Runs['people'], year: number): string {
  const [, code, role, rest] = /^(.+?) as (.+?): (.*)$/.exec(reason) ?? [];
  const text = (rest ?? reason).replace(/\d{4}-\d{2}-\d{2}/g, (date) => formatDay(date, year));
  const sentence = /[.?!]$/.test(text) ? text : `${text}.`;
  const who = code && `${people.find(({ employee }) => employee === code)?.name ?? code} (${role})`;
  if (who && /^(has|had|is|takes|changes|was) /.test(sentence)) return `${who} ${sentence}`;
  const capital = sentence.charAt(0).toUpperCase() + sentence.slice(1);
  return who ? `${who}: ${capital}` : capital;
}

const refusals: Readonly<Record<string, string>> = {
  not_worked_out: 'This run cannot be worked out yet.',
  already_paid: 'A run already pays some of these for those days. Open that run and calculate it again.',
  unknown_run: 'There is no such run.',
  not_current: 'This run has been replaced, or a correction of it is waiting. Look again.',
  other_period: 'A run is replaced by one for the same pay cycle and period.',
  would_drop: 'Someone the old run pays is not in the new one, and a run cannot take a pay back yet. The old run stands.',
  not_waiting: 'This run no longer waits for approval. Look again.',
  not_a_draft: 'Only a correction that is not approved can be thrown away. Look again.',
  changed: 'The records have changed since this was calculated. Calculate it again.',
  own_entry: 'Another owner has to approve a run you calculated.',
  unreachable: 'The app is not answering. It may still have been done: look before you do it again.',
  forbidden: 'Only an owner may see or do this.',
};

export type Problem = { readonly problem: string; readonly reasons: readonly string[] };

type Failure = { code: string; details: readonly { code: string; value?: string }[]; requestId: string };

export function payProblem({ code, details, requestId }: Failure): Problem {
  const reason = details[0]?.code ?? code;
  const reasons = details.flatMap(({ value }) => (value === undefined ? [] : [value]));
  if (Object.hasOwn(refusals, reason)) return { problem: refusals[reason]!, reasons };
  return { problem: requestId ? `That did not work. Try again. Reference: ${requestId}` : 'That did not work. Try again.', reasons };
}
