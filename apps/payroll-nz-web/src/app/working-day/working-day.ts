import type { WorkingDay } from '../../../../payroll-nz/src/views/working-day.ts';
import { dayProblem, readHours, showHours, unreadHours, type Wire } from '../days.ts';

export type Found = Wire<WorkingDay>;

export type Asked = { readonly employmentId: string; readonly date: string };

export type Typed = { readonly working: string; readonly hours: string; readonly overtime: string; readonly average: boolean; readonly partDay?: string; readonly reason: string };

export type Answer = Asked & {
  working: boolean;
  reason: string;
  payHundredths?: string;
  overtimeHundredths?: string;
  averagePay?: boolean;
  partDay?: string;
  replaces?: string;
};

export function answerOf(asked: Asked, replaces: string | undefined, { working, hours, overtime, average, partDay, reason }: Typed, partWorked = false): Answer | string {
  if (working !== 'yes' && working !== 'no') return 'Choose whether the day would have been worked.';
  if (!reason.trim()) return 'Say why.';
  const answer: Answer = { ...asked, working: working === 'yes', reason, ...(replaces !== undefined && { replaces }) };
  if (!answer.working) return answer;
  if (partWorked && !partDay) return 'Choose how the rest of the day is paid.';
  if (partDay) answer.partDay = partDay;
  if (hours.trim()) {
    const payHundredths = readHours(hours);
    if (payHundredths === undefined) return unreadHours;
    answer.payHundredths = payHundredths;
  }
  if (overtime.trim()) {
    const overtimeHundredths = readHours(overtime);
    if (overtimeHundredths === undefined) return unreadHours;
    if (average) return 'Average daily pay already counts the overtime that was paid. Leave one of the two out.';
    answer.overtimeHundredths = overtimeHundredths;
  }
  if (average) answer.averagePay = true;
  return answer;
}

export function hoursLabels(partWorked: boolean, proposal: Found['proposal']) {
  if (!partWorked) return { hours: 'If yes but not actually worked: the hours it would have had', overtime: 'Overtime hours it would have had' };
  const fromTerms = 'working' in proposal && !('worked' in proposal) && proposal.working;
  return {
    hours: `Hours the whole day would have had, with those already worked${fromTerms ? '. May be left empty: the terms set them' : ''}`,
    overtime: 'Overtime hours the whole day would have had, with those already worked',
  };
}

export const partDayChoices = {
  'sick-day': 'Count it as a day of sick leave',
  paid: 'Pay the rest without taking leave',
  unpaid: 'Leave the rest unpaid',
} as const;

export const partDayNotes: Readonly<Record<keyof typeof partDayChoices, string>> = {
  'sick-day': 'Paid for the hours worked, and the rest up to relevant daily pay. One day comes off the balance.',
  paid: 'The same pay, and the balance does not change.',
  unpaid: 'Only the hours worked are paid.',
};

export function offered(sickDay: boolean) {
  return (Object.keys(partDayChoices) as (keyof typeof partDayChoices)[])
    .filter((choice) => sickDay || choice !== 'sick-day')
    .map((choice) => ({
      choice,
      name: partDayChoices[choice],
      note: choice === 'unpaid' && sickDay
        ? `${partDayNotes.unpaid} They may ask for sick leave instead, and it is their entitlement: ask them before choosing this.`
        : partDayNotes[choice],
    }));
}

export const partDaySaid = (choice: string) => `Part day: ${partDayChoices[choice as keyof typeof partDayChoices].toLowerCase()}`;

const refusals: Readonly<Record<string, string>> = {
  unknown_employment: 'There is no such employment.',
  bad_hours: 'The hours of a day are from 0.05 to 24, in steps of 0.05, and with overtime up to 24.',
  bad_reason: 'Give the reason in one line of at most 200 characters.',
  already_answered: 'The day has an answer already. Look again and change it.',
  not_part_day: 'The day no longer has hours worked beside sick leave. Look again.',
  no_sick_day: 'There is no day of sick leave left to count it as. Look again.',
};

export function problemOf(error: Parameters<typeof dayProblem>[1]): string {
  const reason = error.details[0]?.code ?? error.code;
  return Object.hasOwn(refusals, reason) ? refusals[reason]! : dayProblem('leave', error);
}

export function suggestion(proposal: Found['proposal']): string {
  if (!('working' in proposal)) return 'There is nothing to go on yet.';
  const answer = proposal.working ? 'it would have been a working day' : 'it would not have been a working day';
  if (!('worked' in proposal)) return `By the terms of employment, ${answer}.`;
  return `Worked or on paid leave on ${proposal.worked} of the last ${proposal.weeks} of these weekdays, which suggests ${answer}.`;
}

export function said({ working, payHundredths, overtimeHundredths, averagePay, partDay }: Pick<NonNullable<Found['answer']>, 'working' | 'payHundredths' | 'overtimeHundredths' | 'averagePay' | 'partDay'>): string {
  if (!working) return 'Would not have been worked';
  const hours = payHundredths === null ? '' : `, ${showHours(payHundredths)} hours`;
  const overtime = overtimeHundredths === null ? '' : `, ${showHours(overtimeHundredths)} hours of overtime`;
  return `Would have been worked${hours}${overtime}${averagePay ? ', paid at average daily pay' : ''}${partDay ? `. The rest of the part day: ${partDayChoices[partDay as keyof typeof partDayChoices].toLowerCase()}` : ''}`;
}
