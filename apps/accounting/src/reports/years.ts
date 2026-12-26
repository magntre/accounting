import { dayAfter } from '../dates.ts';

export type BalanceMonth = { startsOn: string; balanceMonth: number };

const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

export const monthOn = (day: string, history: readonly BalanceMonth[]) =>
  (history.findLast(({ startsOn }) => startsOn <= day) ?? history[0])?.balanceMonth;

export function yearEnd(day: string, history: readonly BalanceMonth[]): string {
  let year = Number(day.slice(0, 4));
  let month = Number(day.slice(5, 7));
  for (;;) {
    const end = monthEnd(year, month);
    if (monthOn(end, history) === month) return end;
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

export function yearStart(day: string, history: readonly BalanceMonth[]): string {
  let year = Number(day.slice(0, 4));
  let month = Number(day.slice(5, 7));
  for (;;) {
    month -= 1;
    if (!month) [year, month] = [year - 1, 12];
    const end = monthEnd(year, month);
    if (monthOn(end, history) === month) return dayAfter(end);
  }
}
