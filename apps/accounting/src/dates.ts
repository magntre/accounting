export const earliest = '1900-01-01';

export function isDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`);
  const shaped = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time);
  return shaped && text >= earliest && new Date(time).toISOString().startsWith(text);
}

const instant = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

export function instantOf(text: string): bigint | undefined {
  const [, date, , fraction = ''] = instant.exec(text) ?? [];
  if (!date || !isDate(date)) return undefined;
  const nanos = BigInt(fraction.slice(1).padEnd(9, '0'));
  return BigInt(Date.parse(text.replace(fraction, ''))) * 1_000_000n + nanos;
}

const aheadNanos = 5n * 60n * 1_000_000_000n;

export function instantNotAhead(text: string, now: Date): bigint | undefined {
  const at = instantOf(text);
  return at === undefined || at > BigInt(now.getTime()) * 1_000_000n + aheadNanos ? undefined : at;
}

export function today(timeZone: string, now: Date): string {
  const parts = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  return new Intl.DateTimeFormat('en-CA', parts).format(now);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export const dayAfter = (date: string): string => addDays(date, 1);
