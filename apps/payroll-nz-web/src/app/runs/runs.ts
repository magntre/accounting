import type { MarkKind, runPage, runsPage } from '../../../../payroll-nz/src/views/pay-runs.ts';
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
  replaces?: string;
  leaveOut?: readonly { readonly employment: string; readonly note: string; readonly paidElsewhere?: boolean }[];
};

export function calculationOf(typed: Calculation): Calculation | string {
  if (!typed.from) return 'Choose the first day of the period.';
  return typed.payDate ? typed : 'Choose the pay date.';
}

const stillLeftOut = ({ employmentId, note, paidElsewhere }: Summary['leftOut'][number]) => ({
  employment: employmentId,
  note: note ?? '',
  ...(paidElsewhere && { paidElsewhere }),
});

export const toPayElsewhere = (leftOut: Summary['leftOut']) => leftOut.some((one) => !one.paidElsewhere && !one.takenBack && !one.recorded);

export function pastLastDaySaid(
  { name, role, lastDay }: Run['afterLastDay'][number],
  { from, to, approvedBy, correction, changed }: Pick<Summary, 'from' | 'to' | 'approvedBy' | 'correction' | 'changed'>,
  day: (date: string) => string,
): string {
  const who = `${name} (${role}):`;
  if (approvedBy === null) {
    const told = changed.some((one) => one.name === name && one.role === role);
    return `${who} the last day, ${day(lastDay)}, was recorded after this run was calculated.${told ? '' : ' Calculate it again before you approve it.'}`;
  }
  const approved = `${who} the pay for ${day(from)} to ${day(to)} was approved before the last day, ${day(lastDay)}, was recorded`;
  if (from > lastDay) return `${approved}, and is for days after it. If the day is wrong, correct it. If it is right, ${correction === null ? 'calculate a correction: it' : 'the correction waiting for approval'} brings this pay to $0.00.`;
  const next = correction === null ? ' If the day is right, calculate a correction.' : '';
  return `${approved}, so it has no final pay, such as holiday pay owed.${next}`;
}

export function bornChangedSaid(
  { name, role }: Run['bornChanged'][number],
  { approvedBy, correction, changed }: Pick<Summary, 'approvedBy' | 'correction' | 'changed'>,
): string {
  const who = `${name} (${role}):`;
  if (approvedBy === null) {
    const told = changed.some((one) => one.name === name && one.role === role);
    return `${who} the date of birth was corrected after this run was calculated.${told ? '' : ' Calculate it again before you approve it.'}`;
  }
  const next = correction === null ? ' Calculate a correction.' : '';
  return `${who} this pay was approved on the old date of birth, and the new one gives a different age for a pay check.${next}`;
}

export type Elsewhere = Readonly<Record<string, boolean>>;

export const answeredSo = (elsewhere: Elsewhere, so: boolean) => Object.keys(elsewhere).filter((id) => elsewhere[id] === so);

export const carried = ({ approvedBy, leftOut }: Pick<Summary, 'approvedBy' | 'leftOut'>): Summary['leftOut'] =>
  approvedBy ? leftOut.map((one) => ({ ...one, paidElsewhere: false })) : leftOut;

export const again = ({ id, frequency, from, payDate, ...run }: Summary): Calculation => ({
  frequency,
  from,
  payDate,
  replaces: id,
  ...(run.leftOut.length && { leaveOut: carried(run).map(stillLeftOut) }),
});

export const money = ({ minor }: { minor: string }) => `$${formatFigure(minor, 2)}`;

export function worked(minutes: string): string {
  return `${showHours(String(BigInt(minutes) * 60n))} ${minutes === '60' ? 'hour' : 'hours'}`;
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

export type OverpaymentAnswer = NonNullable<Run['overpaid'][number]['answer']>;

const directlyPaid = ({ earlier }: Pick<Run, 'earlier'>) => (earlier.paid?.direct ? earlier.paid.on : null);

export function answersToGive(name: string, run: Pick<Run, 'earlier'>): readonly { readonly answer: OverpaymentAnswer; readonly label: string }[] {
  const answers = [
    { answer: 'not-paid', label: 'Not paid out yet' },
    { answer: 'paid-back', label: 'Paid back' },
    { answer: 'agreed', label: `${name} has agreed to pay it back` },
    { answer: 'neither', label: 'Neither' },
  ] as const;
  return directlyPaid(run) === null ? answers : answers.filter(({ answer }) => answer !== 'not-paid');
}

export function markedPaidSaid(run: Pick<Run, 'earlier'>, day: (date: string) => string): string | null {
  const on = directlyPaid(run);
  return on === null
    ? null
    : `The run this one corrects is marked paid on ${day(on)}, so “Not paid out yet” is not offered. If that pay has not gone out, the date is wrong: put it right on that run first.`;
}

const inTheBooks = (name: string, owed: string) =>
  `Where runs are booked in accounting, the account for pay owed to employees holds the ${owed} that ${name} owes the business until the bank line of the repayment is coded to it.`;

export function settlingSaid(name: string, { minor }: { minor: string }, draft: boolean, answer: OverpaymentAnswer | null = null): string | null {
  if (minor === '0') return null;
  if (!minor.startsWith('-')) return `Still to pay: ${money({ minor })}.`;
  const owed = money({ minor: minor.slice(1) });
  const over = `Paid too much: ${owed}.`;
  if (answer === 'not-paid') return `${over} It had not been paid out, so the lower pay stands.`;
  if (answer === 'paid-back') return `${over} It has been paid back. Where runs are booked in accounting, code the bank line of the repayment to the account for pay owed to employees. Until then that account still shows the ${owed} as owed.`;
  const back = `${over} This is not taken off a later pay.`;
  if (answer === 'agreed') return `${back} ${name} has agreed to pay it back. ${inTheBooks(name, owed)}`;
  const how = `${back} Agree with ${name} how it is paid back.`;
  return draft ? `${how} Until it is paid back, or you have agreed with ${name} that it will be, it still counts as pay for tax.` : how;
}

export const keptSaid = ({ minor }: { minor: string }) =>
  `Paid ${money({ minor })} more than worked out. It still counts as pay for tax.`;

export const keptOnSlip = ({ minor }: { minor: string }) =>
  `After deductions ${money({ minor })} more reached your account than was worked out. It still counts as pay for tax.`;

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
  cannot_pay: 'This run cannot be worked out with everyone in it.',
  cannot_correct: 'This run cannot be worked out with everyone in it.',
  unconfirmed: 'Tick each person who is not in this run, then approve.',
  unconfirmed_hours: 'Tick each person under “No hours entered”, then approve.',
  already_paid: 'A run already pays some of these for those days. Open that run and calculate it again.',
  unknown_run: 'There is no such run.',
  not_current: 'This run has been replaced, or a correction of it is waiting. Look again.',
  other_period: 'A run is replaced by one for the same pay cycle and period.',
  would_drop: 'Someone the old run pays is not in the new one. The old run stands.',
  not_approved: 'Only an approved run can be marked. Look again.',
  future_date: 'Choose today or an earlier day.',
  unanswered: 'Say for each person paid too much what has happened to the money.',
  marked_paid: 'The run this one corrects is marked paid, so it cannot be “Not paid out yet”. Either that date or the answer is wrong.',
  unasked: 'Answer for each person whether they were paid for this period another way. Where the answer is yes, calculate again first.',
  not_left_out: 'Only someone the corrected run left out can stay out as paid another way. Look again.',
  not_waiting: 'This run no longer waits for approval. Look again.',
  not_a_draft: 'Only a correction that is not approved can be thrown away. Look again.',
  changed: 'The records have changed since this was calculated. Calculate it again.',
  own_entry: 'Another owner has to approve a run you calculated.',
  unreachable: 'The app is not answering. It may still have been done: look before you do it again.',
  forbidden: 'Only an owner may see or do this.',
  invalid_record: 'That was not accepted. Check each date and amount, and that the day it was paid is not before the period or after today.',
};

export type Cannot = { readonly employmentId: string; readonly reason: string; readonly paid?: true };

export type Problem = { readonly problem: string; readonly reasons: readonly string[]; readonly cannot: readonly Cannot[] };

type Failure = { code: string; details: readonly { code: string; value?: string }[]; requestId: string };

export function payProblem({ code, details, requestId }: Failure): Problem {
  const reason = details[0]?.code ?? code;
  const named = (kind: string) => kind === 'cannot_pay' || kind === 'cannot_correct';
  const reasons = details.flatMap(({ code: kind, value }) => (named(kind) || value === undefined ? [] : [value]));
  const cannot = details.flatMap(({ code: kind, value }) => {
    const [, employmentId, said] = (named(kind) && /^(\S+) (.*)$/.exec(value ?? '')) || [];
    return employmentId ? [{ employmentId, reason: said!, ...(kind === 'cannot_correct' && { paid: true as const }) }] : [];
  });
  if (Object.hasOwn(refusals, reason)) return { problem: refusals[reason]!, reasons, cannot };
  return { problem: requestId ? `That did not work. Try again. Reference: ${requestId}` : 'That did not work. Try again.', reasons, cannot };
}

export type Ticked = Readonly<Record<string, string>>;

export function toggled(ticked: Ticked, employmentId: string): Ticked {
  const { [employmentId]: was, ...rest } = ticked;
  return was === undefined ? { ...rest, [employmentId]: '' } : rest;
}

export const canTick = (cannot: readonly Cannot[]) => cannot.filter(({ paid }) => !paid);

export const leaveOutOf = (cannot: readonly Cannot[], ticked: Ticked, already: Summary['leftOut'] = [], paid: readonly string[] = []) => [
  ...already.filter(({ employmentId }) => !cannot.some((one) => one.employmentId === employmentId)).map(stillLeftOut),
  ...canTick(cannot).flatMap(({ employmentId }) => (Object.hasOwn(ticked, employmentId) ? [{ employment: employmentId, note: ticked[employmentId]! }] : [])),
  ...paid.map((employment) => ({ employment, note: '', paidElsewhere: true })),
];

export type { MarkKind };

export const marksOn = ({ marks }: Pick<Run, 'marks'>) => [
  { kind: 'paid' as const, label: 'Paid on', on: marks.paidOn },
  { kind: 'filed' as const, label: 'Filed with Inland Revenue on', on: marks.filedOn },
];

type Told = Pick<Run, 'marks' | 'earlier'> & { readonly run: Pick<Summary, 'approvedBy' | 'payDate'> };

export function paidSaid({ marks, earlier }: Told, day: (date: string) => string): string | null {
  if (marks.paidOn !== null) return null;
  if (!earlier.paid) return 'If that run has been paid, pay only what is still to pay.';
  if (earlier.paid.direct) return `That run was paid on ${day(earlier.paid.on)}. Pay only what is still to pay.`;
  return `An earlier run of this pay was paid on ${day(earlier.paid.on)}, and the run this one corrects is not marked paid. Check what each person has had before you pay any difference.`;
}

export function filedSaid({ marks, earlier, run }: Told, day: (date: string) => string): string | null {
  if (marks.filedOn !== null || !earlier.filed) return null;
  const approve = run.approvedBy === null ? 'After you approve this correction, amend' : 'Amend';
  return `This pay day was filed with Inland Revenue on ${day(earlier.filed.on)}. ${approve} that filing in myIR: open the return for pay date ${day(run.payDate)} in your payroll account, and give each person who differs the figures on their payslip below, not the differences. Use “Add employee” for a person the return does not have, and “Remove employee: Yes” for one whose pay is now nothing, unless they keep money they were paid too much. Then record on this correction the day you did it.`;
}

type Person = { readonly employmentId: string; readonly name: string; readonly role: string };
type Unworked = Person & { readonly none: boolean; readonly days: readonly string[]; readonly leave: readonly string[] };

const together = new Intl.ListFormat('en-NZ');

export const saidNotPaidApart = (withoutHours: readonly Person[], unworked: readonly Person[]) =>
  withoutHours.filter(({ employmentId }) => !unworked.some((one) => one.employmentId === employmentId));

export function unworkedSaid(
  { employmentId, name, role, none, days, leave }: Unworked,
  { from, to }: { readonly from: string; readonly to: string },
  day: (date: string) => string,
  withoutHours: readonly Person[],
) {
  const who = `${name} (${role})`;
  const unpaid = withoutHours.some((one) => one.employmentId === employmentId);
  if (none) {
    const only = leave.length ? `, only leave on ${together.format(leave.map(day))}` : '';
    const so = unpaid ? ', so they are not paid in this run' : '';
    return { found: `No hours are entered for them in this period${only}${so}.`, tick: `${who} did not work at all from ${day(from)} to ${day(to)}` };
  }
  const dates = together.format(days.map(day));
  const so = unpaid ? ' They are not paid in this run.' : '';
  return { found: `No hours or leave are entered for ${dates}, though their terms say they work then.${so}`, tick: `${who} did not work on ${dates}` };
}
