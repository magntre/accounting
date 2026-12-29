import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { allowed } from '../access/permissions.ts';
import type { Recorded } from '../hours/store.ts';
import type { ChangedRun } from '../runs/read.ts';
import { approval, beforeSwitch, outOfDateRuns, daysFrom, employedOn, employedWithin, mondayOf, type Viewing } from './shared.ts';

export function weekShown(day: CalendarDate) {
  const from = mondayOf(day);
  return { from, to: addDays(from, 6), previous: addDays(from, -7), next: addDays(from, 7) };
}

export function hoursPage(viewing: Viewing & { readonly day: CalendarDate; readonly records: readonly Recorded[]; readonly runs?: readonly ChangedRun[] }) {
  const { day, records, employments, viewer, today, switchesOn, runs = [] } = viewing;
  const week = weekShown(day);
  const days = daysFrom(week.from, 7);
  const enters = allowed(viewer.role, 'hours.enter');
  const seesTerms = allowed(viewer.role, 'hours.approve');
  const onDay = new Map(records.map((record) => [`${record.employmentId} ${record.date}`, record]));
  const entered = (employment: string, date: CalendarDate) => {
    const found = onDay.get(`${employment} ${date}`);
    return found !== undefined && (found.approvedBy === null || found.ordinarySeconds + found.overtimeSeconds > 0n);
  };
  const rows = employments
    .filter((employment) => employedWithin(employment, week.from, week.to) || days.some((date) => entered(employment.id, date)))
    .map((employment) => {
      const cells = days.map((date) => {
        const found = onDay.get(`${employment.id} ${date}`);
        return {
          date,
          mayEnter: enters && (employedOn(employment, date) || entered(employment.id, date)) && date <= today && !beforeSwitch(viewing, date),
          record: found && {
            id: found.id,
            ordinarySeconds: found.ordinarySeconds,
            overtimeSeconds: found.overtimeSeconds,
            corrects: found.corrects,
            ...(seesTerms && { noOvertimeRate: found.noOvertimeRate }),
            ...approval(viewing, 'hours.approve', found),
          },
        };
      });
      const total = (kind: 'ordinarySeconds' | 'overtimeSeconds') =>
        cells.reduce((sum, { record }) => sum + (record?.[kind] ?? 0n), 0n);
      const { id: employmentId, employee, name, role } = employment;
      const totals = { ordinarySeconds: total('ordinarySeconds'), overtimeSeconds: total('overtimeSeconds') };
      return { employmentId, employee, name, role, cells, totals };
    });
  const mayApprove = rows.flatMap(({ cells }) => cells.flatMap(({ record }) => (record?.mayApprove ? [record.id] : [])));
  const unrated = rows
    .filter(({ cells }) => cells.some(({ record }) => record?.noOvertimeRate))
    .map(({ name, role }) => `${name} (${role})`);
  return { ...week, days, rows, mayApprove, ...(seesTerms && { unrated }), outOfDate: outOfDateRuns(viewing, runs) };
}
