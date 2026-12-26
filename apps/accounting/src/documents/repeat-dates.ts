export type Schedule = { day: number; everyMonths: number; first: string; last: string | null };

const padded = (value: number) => String(value).padStart(2, '0');

export const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

export function occurrences({ day, everyMonths, first, last }: Schedule, from: string, through: string): string[] {
  const found: string[] = [];
  const until = last !== null && last < through ? last : through;
  const start = Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1;
  for (let month = start; ; month += everyMonths) {
    const year = Math.floor(month / 12);
    const inYear = (month % 12) + 1;
    const length = new Date(Date.UTC(year, inYear, 0)).getUTCDate();
    const date = `${year}-${padded(inYear)}-${padded(Math.min(day, length))}`;
    if (date > until) return found;
    if (date >= first && date >= from) found.push(date);
  }
}
