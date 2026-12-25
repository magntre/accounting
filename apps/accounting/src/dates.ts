export const earliest = '1900-01-01';

export function isDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`);
  const shaped = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time);
  return shaped && text >= earliest && new Date(time).toISOString().startsWith(text);
}

export function today(timeZone: string, now: Date): string {
  const parts = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  return new Intl.DateTimeFormat('en-CA', parts).format(now);
}

export function dayAfter(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
