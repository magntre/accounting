import { unanswered, type ApiError } from '../api.ts';
import type { ReportLineAccounts } from './report-lines-api.ts';

type Held = ReportLineAccounts['accounts'][number];
type Line = ReportLineAccounts['lines'][number];

export const lineLabel = ({ name, box }: Line) => (box ? `${name}, box ${box}` : name);

export const labelOf = (lines: readonly Line[], key: string) => {
  const line = lines.find((each) => each.key === key);
  return line ? lineLabel(line) : key;
};

export function emptyLabel(account: Held, lines: readonly Line[]): string {
  if (account.chosen) return 'Take the choice off';
  if (account.given) return `By its use: ${labelOf(lines, account.line)}`;
  return 'Not chosen';
}

export const offerLabel = (account: Held, offer: { verb: string; line: string }, lines: readonly Line[]) =>
  account.fromName ? offer.verb : `${offer.verb} ${labelOf(lines, offer.line)}`;

export function withoutWords(count: number): string {
  if (!count) return 'No account is waiting for a line.';
  return count === 1 ? '1 account has no line chosen. It is listed first.' : `${count} accounts have no line chosen. They are listed first.`;
}

export const saveLabel = (count: number) => (count === 0 ? 'Save' : count === 1 ? 'Save 1 line' : `Save ${count} lines`);

export const savedWords = (count: number) => (count === 1 ? 'Saved 1 line.' : `Saved ${count} lines.`);

export function lineProblem(code: string, error: ApiError): string {
  if (error.status === 403) return 'You are not allowed to change these.';
  if (unanswered(error)) return `We could not tell whether the line of account ${code} was saved. What is still picked below is not saved yet: press Save again.`;
  return `The line of account ${code} was not saved. What is still picked below is not saved yet.`;
}
