import { dayAfter } from '../dates.ts';

export type BalanceMonth = { startsOn: string; balanceMonth: number };

const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

export function yearStart(day: string, history: readonly BalanceMonth[]): string {
  let year = Number(day.slice(0, 4));
  let month = Number(day.slice(5, 7));
  for (;;) {
    month -= 1;
    if (!month) [year, month] = [year - 1, 12];
    const end = monthEnd(year, month);
    const held = history.findLast(({ startsOn }) => startsOn <= end) ?? history[0];
    if (held.balanceMonth === month) return dayAfter(end);
  }
}
