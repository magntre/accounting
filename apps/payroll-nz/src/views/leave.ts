import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { allowed } from '../access/permissions.ts';
import { isSensitive, leaveKinds, shownAs, type Recorded } from '../leave-days/rules.ts';
import type { ChangedRun } from '../runs/read.ts';
import { approval, beforeSwitch, employedWithin, outOfDateRuns, mondayOf, type Viewing } from './shared.ts';

const weeksShown = 8;

export function periodShown(day: CalendarDate) {
  const from = mondayOf(day);
  const days = weeksShown * 7;
  return { from, to: addDays(from, days - 1), previous: addDays(from, -days), next: addDays(from, days) };
}

export function leavePage(viewing: Viewing & { readonly day: CalendarDate; readonly records: readonly Recorded[]; readonly runs: readonly ChangedRun[] }) {
  const { day, records, employments, viewer, runs } = viewing;
  const period = periodShown(day);
  const seesSensitive = allowed(viewer.role, 'leave.sensitive');
  const enters = allowed(viewer.role, 'leave.enter') && !beforeSwitch(viewing, period.to);
  const byId = new Map(employments.map((employment) => [employment.id, employment]));
  const shown = records
    .filter(({ date }) => date >= period.from && date <= period.to)
    .map((record) => (record.kind === 'for-owner' ? record : shownAs(record, seesSensitive)));
  const entries = shown.map((record) => {
    const { id, employmentId, employee, role, date } = record;
    const listed = { id, employmentId, employee, name: byId.get(employmentId)?.name ?? '', role, date };
    if (record.kind === 'for-owner') return { ...listed, leave: undefined, mayCorrect: false, mayApprove: false };
    const { kind, hoursHundredths, corrects, partDay } = record;
    const { mayApprove, ...who } = approval(viewing, 'leave.approve', record);
    return {
      ...listed,
      leave: { kind, hoursHundredths, corrects, ...(partDay && { partDay }), ...who },
      mayCorrect: enters && !beforeSwitch(viewing, date),
      mayApprove,
    };
  });
  const earliest = viewing.switchesOn && beforeSwitch(viewing, period.from) ? viewing.switchesOn : period.from;
  return {
    ...period,
    entries,
    outOfDate: outOfDateRuns(viewing, runs),
    mayApprove: entries.filter((entry) => entry.mayApprove).map(({ id }) => id),
    entry: enters
      ? {
          earliest,
          kinds: leaveKinds.filter((kind) => seesSensitive || !isSensitive(kind)),
          employments: employments.filter((employment) => employedWithin(employment, period.from, period.to)),
        }
      : undefined,
  };
}
