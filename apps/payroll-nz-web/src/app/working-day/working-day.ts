import type { WorkingDay } from '../../../../payroll-nz/src/views/working-day.ts';
import { dayProblem, readHours, showHours, unreadHours, type Wire } from '../days.ts';

export type Found = Wire<WorkingDay>;

export type Asked = { readonly employmentId: string; readonly date: string };

export type Typed = { readonly working: string; readonly hours: string; readonly average: boolean; readonly reason: string };

export type Answer = Asked & {
  working: boolean;
  reason: string;
  payHundredths?: string;
  averagePay?: boolean;
  replaces?: string;
};

export function answerOf(asked: Asked, replaces: string | undefined, { working, hours, average, reason }: Typed): Answer | string {
  if (working !== 'yes' && working !== 'no') return 'Choose whether the day would have been worked.';
  if (!reason.trim()) return 'Say why.';
  const answer: Answer = { ...asked, working: working === 'yes', reason, ...(replaces !== undefined && { replaces }) };
  if (!answer.working) return answer;
  if (hours.trim()) {
    const payHundredths = readHours(hours);
    if (payHundredths === undefined) return unreadHours;
    answer.payHundredths = payHundredths;
  }
  if (average) answer.averagePay = true;
  return answer;
}

const refusals: Readonly<Record<string, string>> = {
  unknown_employment: 'There is no such employment.',
  bad_hours: 'The hours of a day are from 0.05 to 24, in steps of 0.05.',
  bad_reason: 'Give the reason in one line of at most 200 characters.',
  already_answered: 'The day has an answer already. Look again and change it.',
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

export function said({ working, payHundredths, averagePay }: Pick<NonNullable<Found['answer']>, 'working' | 'payHundredths' | 'averagePay'>): string {
  if (!working) return 'Would not have been worked';
  const hours = payHundredths === null ? '' : `, ${showHours(payHundredths)} hours`;
  return `Would have been worked${hours}${averagePay ? ', paid at average daily pay' : ''}`;
}
