import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';
import type { NewRate, RateView } from './rates-api.ts';

export const written = ({ currency, quote, rate }: Pick<RateView, 'currency' | 'quote' | 'rate'>, home: string) =>
  quote === 'home_per_foreign' ? `1 ${currency} = ${rate} ${home}` : `1 ${home} = ${rate} ${currency}`;

export function unrated(details: readonly ErrorDetail[]): string[] | undefined {
  const missing = new Set(details.flatMap(({ code, value }) => (code === 'no_rate' && value ? [value] : [])));
  return missing.size ? [...missing] : undefined;
}

export function unwritten({ date, rate, source }: NewRate): string {
  if (!date) return 'Write the day.';
  if (!rate) return words['bad_rate']!;
  return source ? '' : words['bad_source']!;
}

export function added({ added, corrected }: { added: number; corrected: number }): string {
  if (!added) return 'That rate was already there.';
  return corrected ? 'Added. It replaces the rate that day had. What was booked does not change, but reports that value foreign money at that rate do.' : 'Added.';
}

const words: Readonly<Record<string, string>> = {
  bad_date: 'Write the day.',
  future_date: 'The day cannot be after today.',
  bad_rate: 'Write the rate as a number above zero, such as 1.6234, without commas.',
  bad_source: 'Say where the rate is from, in up to 200 characters.',
  rate_range: 'This is far from what that currency has been worth. Check which way round the rate is written.',
  no_range: 'Rates of this currency cannot be checked. Ask the person who runs the server.',
  no_books: 'The books are not set up yet.',
};

export const bigChange = (error: ApiError) => error.details.length > 0 && error.details.every(({ code }) => code === 'rate_change');

export function notAdded(error: ApiError): string {
  if (bigChange(error)) return 'This is a big change from the rate of the day before it. Check it.';
  const said = error.details.flatMap(({ code }) => words[code] ?? []);
  if (said.length) return [...new Set(said)].join(' ');
  if (error.status === 403) return 'You are not allowed to add rates.';
  if (error.retryable) return 'It may not have been added. Press Add rate again: the same rate is not added twice.';
  return 'It could not be added. Check the rate and its day, then press Add rate.';
}
