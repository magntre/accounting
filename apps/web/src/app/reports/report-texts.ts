import type { ApiError } from '../api.ts';
import { formatFigure } from '../format.ts';
import type { Money } from '../../../../../libs/api/src/routes.ts';

export function figure(money: Money | null, decimals: number | null): string {
  return money ? formatFigure(money.amount, decimals ?? 0) : '';
}

export function today(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function reportProblem(error: ApiError): string {
  if (error.details.some(({ code }) => code === 'no_books')) return 'The books are not set up yet.';
  if (error.status === 403) return 'You are not allowed to see this report.';
  if (error.status === 503) return 'The ledger did not answer in time. Try again.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'The report could not be loaded.';
}
