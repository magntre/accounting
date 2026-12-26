import type { AuthenticatorRefusal } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';

export function clock(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-NZ', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(instant));
}

export function refusedWords({ count, last }: { count: number; last: string }, timeZone: string, thisYear = new Date().getFullYear()): string {
  const day = formatDay(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(last)), thisYear);
  const entered = count === 1 ? '1 wrong code was' : `${count} wrong codes were`;
  return `${entered} typed in for your account, the last on ${day} at ${clock(last, timeZone)}. If that was not you, tell whoever runs the server.`;
}

export const grouped = (secret: string) => secret.replace(/.{4}(?=.)/g, '$& ');

const refusals: Record<Exclude<AuthenticatorRefusal, 'code_wait'>, string> = {
  authenticator_not_set_up: 'This server is not set up for authenticator codes. Ask whoever runs it.',
  not_enrolled: 'No authenticator is set up for you. Set one up first.',
  code_wrong: 'That code is not right. Type the newest one in the app; each code works once.',
  code_refused: 'That set-up code did not work. It lasts 10 minutes and five tries. Ask for a new one.',
  not_started: 'Setting up ran out of time or tries. Start again.',
};

export function codeProblem(error: ApiError, timeZone: string): string {
  const [detail] = error.details;
  if (detail?.code === 'code_wait') {
    return `Too many wrong codes. Try again after ${detail.value ? clock(detail.value, timeZone) : 'a while'}.`;
  }
  if (detail && Object.hasOwn(refusals, detail.code)) return refusals[detail.code as keyof typeof refusals];
  if (error.status === 0) return 'The app is not answering. Check your connection and try again.';
  if (error.status === 429) return 'Too many tries. Wait a minute.';
  return `Something went wrong on our side. Try again.${error.requestId ? ` Reference: ${error.requestId}` : ''}`;
}
