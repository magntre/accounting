import { addedSince, additions, tickReads, type Levels } from '../../../../../libs/api/src/assistant-ticks.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import { codeProblem } from '../settings/authenticator-texts.ts';
import type { AssistantScope } from './assistants-api.ts';

const reads = (tick: AssistantScope) => [tickReads[tick], ...additions.filter((added) => added.tick === tick).map(({ words }) => words)].join(' ');

export const offered: readonly { scope: AssistantScope; label: string; reads: string; warning?: string; ticked: boolean }[] = [
  {
    scope: 'books.reports',
    label: 'Reports and the chart of accounts',
    reads: reads('books.reports'),
    ticked: true,
  },
  {
    scope: 'books.bank',
    label: 'Bank lines and the text on invoices and bills',
    reads: reads('books.bank'),
    warning: 'Other people wrote much of this text. It can name people and bank accounts, and can hold instructions written to steer an assistant.',
    ticked: false,
  },
  {
    scope: 'books.prepare',
    label: 'Prepare bookings for you to confirm',
    reads: reads('books.prepare'),
    ticked: false,
  },
];

export const mayRead = (scopes: readonly AssistantScope[]) =>
  offered.filter(({ scope }) => scope !== 'books.prepare' && scopes.includes(scope)).map(({ label }) => label).join('; ') || 'Nothing yet';

export const mayPrepare = (scopes: readonly AssistantScope[]) => scopes.includes('books.prepare');

export const newSince = (scopes: readonly AssistantScope[], levels: Levels, list = additions) => addedSince(levels, scopes, list).map(({ words }) => words);

export const hostOf = (client: string) => (URL.canParse(client) ? new URL(client).host : client);

export function dayOf(instant: string, timeZone: string): string {
  return formatDay(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(instant)), 0);
}

export function consentProblem(error: ApiError, timeZone: string): string {
  if (error.status === 404) return 'This request has ended, or this server takes no assistants. Start again from your assistant.';
  if (error.details[0]?.code === 'too_many_connections') return 'You already have five assistants connected. End one under Settings, Assistants, then start again.';
  return codeProblem(error, timeZone);
}
