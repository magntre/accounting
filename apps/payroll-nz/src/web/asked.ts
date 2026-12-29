import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { payCycles } from '../terms/file.ts';
import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import type { Refused } from '../../../../libs/signin/src/refused.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import type { Request } from './routes.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mostAtOnce = 500;

const unreadable = () => new ApiError('bad_request');

export function fields(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw unreadable();
  return body as Record<string, unknown>;
}

export function text(value: unknown): string {
  if (typeof value !== 'string') throw unreadable();
  return value;
}

export function id(value: unknown): string {
  if (!uuid.test(text(value))) throw unreadable();
  return value as string;
}

export function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > mostAtOnce) throw unreadable();
  return value.map(id);
}

export function date(value: unknown): CalendarDate {
  if (!text(value).startsWith('2')) throw unreadable();
  return anyDate(value);
}

export function anyDate(value: unknown): CalendarDate {
  const day = text(value);
  try {
    return parseDate(day);
  } catch (error) {
    if (error instanceof InvalidInput) throw unreadable();
    throw error;
  }
}

export function seconds(value: unknown): bigint {
  if (!/^\d{1,5}$/.test(text(value))) throw unreadable();
  return BigInt(value as string);
}

export function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw unreadable();
  return value;
}

export function frequency(value: unknown): PayFrequency {
  const cycle = payCycles.find((one) => one === value);
  if (!cycle) throw unreadable();
  return cycle;
}

export function asked(request: Request, name: string): string | undefined {
  return new URL(request.url ?? '/', 'https://unused').searchParams.get(name) ?? undefined;
}

export function dayAsked(request: Request): CalendarDate | undefined {
  const day = asked(request, 'day');
  return day === undefined ? undefined : date(day);
}

export function done<Result>(result: Result | Refused): Result {
  if (typeof result !== 'object' || result === null || !('refused' in result)) return result;
  const details = (result as Refused).refused.map(({ code }) => ({ code }));
  if (details.some(({ code }) => code === 'not_allowed')) throw new ApiError('forbidden');
  throw new ApiError('refused', { details });
}
