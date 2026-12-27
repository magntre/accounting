import type { ApiError } from '../api.ts';

export function downloadProblem(error: ApiError): string {
  const refused = (given: string) => error.details.some(({ code }) => code === given);
  if (error.code === 'too_large' || refused('too_large')) return 'This period has too many lines for one file. Choose a shorter period.';
  if (error.status === 429) return 'The server is busy with other downloads or requests. Try again in a minute.';
  if (error.status === 403) return 'You are not allowed to download this.';
  if (error.status === 503) return 'The ledger did not answer in time. Try again.';
  if (error.status === 0) return 'The file did not arrive. Check your connection and try again.';
  return 'The file could not be made. Try again.';
}
