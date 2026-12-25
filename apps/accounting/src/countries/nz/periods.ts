import { refused, type Refused } from '../../refusal.ts';
import type { Day, Period, TaxSettings } from '../tax.ts';

function day(year: number, month: number, date: number): Day {
  return new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
}

function parts(value: Day): { year: number; month: number } {
  return { year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) };
}

function monthEnd(year: number, month: number): Day {
  return day(year, month + 1, 0);
}

function dueDate(end: Day): Day {
  const { year, month } = parts(end);
  if (month === 11) return day(year + 1, 1, 15);
  if (month === 3) return day(year, 5, 7);
  return day(year, month + 1, 28);
}

function cycle(value: Day, { filingMonths, cycleEndMonth }: TaxSettings): { start: Day; end: Day } {
  const { year, month } = parts(value);
  const left = (((cycleEndMonth - month) % filingMonths) + filingMonths) % filingMonths;
  const last = month + left;
  return { start: day(year, last - filingMonths + 1, 1), end: monthEnd(year, last) };
}

function isMonth(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 12;
}

function no(code: string, message: string): Refused {
  return refused({ code, message });
}

export function checkSettings(next: TaxSettings, change?: { from: TaxSettings; startsOn: Day }): Refused | undefined {
  if (change?.from.registered && !next.registered) {
    return no('not-built', 'Cancelling a GST registration, with its final return, is not built yet.');
  }
  if (!next.registered) return undefined;
  if (next.basis !== 'payments') return no('not-built', `The ${next.basis} basis is not built yet.`);
  if (next.rounding !== 'per_line') return no('not-built', 'Rounding on the total is not built yet.');
  if (![1, 2, 6].includes(next.filingMonths)) return no('filing-months', 'A taxable period is 1, 2 or 6 months.');
  if (!isMonth(next.cycleEndMonth) || !isMonth(next.balanceMonth)) return no('month', 'A month is 1 to 12.');
  if ((next.balanceMonth - next.cycleEndMonth) % next.filingMonths !== 0) {
    return no('not-built', 'Periods that do not end on the balance date are not built yet.');
  }
  if (!change?.from.registered) return undefined;
  const { from, startsOn } = change;
  if (from.basis !== next.basis) return no('not-built', 'Changing the accounting basis is not built yet.');
  const before = day(parts(startsOn).year, parts(startsOn).month, Number(startsOn.slice(8)) - 1);
  if (cycle(before, from).end !== before || cycle(startsOn, next).start !== startsOn) {
    return no('not-built', 'A change of periods must start where an old period ends and a new one begins.');
  }
  return undefined;
}

export function periodOf(value: Day, settings: TaxSettings, registeredOn: Day): Period | Refused {
  if (!settings.registered || value < registeredOn) {
    return no('not-registered', 'Not registered for GST on this date, so it is in no taxable period.');
  }
  const { start, end } = cycle(value, settings);
  return { start: start < registeredOn ? registeredOn : start, end, due: dueDate(end) };
}
