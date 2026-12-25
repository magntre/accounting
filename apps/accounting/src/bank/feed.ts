import { isDate } from '../dates.ts';
import { classify, type Stored } from './duplicates.ts';
import type { Line } from './statement.ts';

export const feedLimits = { lines: 1000, aheadMs: 5 * 60_000 };

type Money = { amount: string; currency: string } | null;
export type ImportRequest = {
  bank_account_id: string;
  from_date: string;
  to_date: string;
  pulled_at: string;
  lines: { id: string; previous_id?: string; date: string; amount: Money; description: string }[];
};

export type FeedLine = Line & { id: string; previous?: string; currency: string };
export type Pull = { account: string; pulledAt: Date; lines: FeedLine[] };
export type Status = 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'FAILED_PRECONDITION';
type At = { line: number; field: string };
export type FeedRefusal = { refusal: { status: Status; reason: string; message: string; at?: At } };
export type Counts = { added: number; known: number; changed: number; held: number; before_start: number; gone: number };
export type Sorting = { counts: Counts; add: (FeedLine & { held: boolean })[]; aliases: { id: string; line: string }[] };

export const refusedFeed = (status: Status, reason: string, message: string): FeedRefusal => ({
  refusal: { status, reason, message },
});

export const refusedLine = (status: Status, reason: string, line: number, field: string): FeedRefusal => ({
  refusal: { status, reason, message: `line ${line}: ${field}`, at: { line, field } },
});

const invalid = (reason: string, message: string) => refusedFeed('INVALID_ARGUMENT', reason, message);
const badLine = (reason: string, line: number, field: string) =>
  refusedLine('INVALID_ARGUMENT', reason, line, field);

const identifier = /^[\x20-\x7e]{1,128}$/;
const amountText = /^-?(0|[1-9]\d{0,18})$/;
const instant = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function amountOf(money: Money): bigint | undefined {
  if (!money || !amountText.test(money.amount)) return undefined;
  const amount = BigInt(money.amount);
  return amount !== 0n && amount === BigInt.asIntN(64, amount) ? amount : undefined;
}

function badField(line: ImportRequest['lines'][number], from: string, to: string): string | undefined {
  if (!identifier.test(line.id)) return 'id';
  if (line.previous_id && !identifier.test(line.previous_id)) return 'previous_id';
  if (!isDate(line.date) || line.date < from || line.date > to) return 'date';
  if (amountOf(line.amount) === undefined) return 'amount';
  if (!/^\P{Cc}{0,500}$/u.test(line.description)) return 'description';
  return undefined;
}

export function readPull(request: ImportRequest, now: Date): Pull | FeedRefusal {
  const { from_date: from, to_date: to, pulled_at, lines } = request;
  if (!isDate(from) || !isDate(to) || from > to) return invalid('BAD_REQUEST', 'from_date and to_date are dates, in order');
  const pulledDate = instant.exec(pulled_at)?.[1];
  if (!pulledDate || !isDate(pulledDate)) return invalid('BAD_REQUEST', 'pulled_at is an RFC 3339 time');
  const pulledAt = new Date(pulled_at);
  if (pulledAt.getTime() > now.getTime() + feedLimits.aheadMs) {
    return refusedFeed('FAILED_PRECONDITION', 'CLOCK_AHEAD', 'pulled_at is ahead of this clock');
  }
  if (lines.length > feedLimits.lines) return invalid('TOO_MANY_LINES', `a request holds at most ${feedLimits.lines} lines`);
  const read: FeedLine[] = [];
  const ids = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const field = badField(line, from, to);
    if (field) return badLine('BAD_LINE', index, field);
    if (ids.has(line.id)) return badLine('SAME_ID_TWICE', index, 'id');
    ids.add(line.id);
    read.push({
      row: index,
      id: line.id,
      previous: line.previous_id || undefined,
      date: line.date,
      amount: amountOf(line.amount)!,
      description: line.description,
      currency: line.amount!.currency,
    });
  }
  return { account: request.bank_account_id, pulledAt, lines: read };
}

const inOrder = (a: FeedLine, b: FeedLine) => (a.date + a.id < b.date + b.id ? -1 : 1);

export function sortPull(
  lines: FeedLine[],
  stored: { ids: Map<string, string>; candidates: Stored[] },
  firstDate: string,
): Sorting {
  const unknown = lines.filter((line) => !stored.ids.has(line.id));
  const claimed = new Set(lines.flatMap((line) => stored.ids.get(line.id) ?? []));
  const aliases: Sorting['aliases'] = [];
  const fresh: FeedLine[] = [];
  let early = 0;
  for (const line of unknown.toSorted(inOrder)) {
    const previous = line.previous === undefined ? undefined : stored.ids.get(line.previous);
    if (previous !== undefined && !claimed.has(previous)) {
      claimed.add(previous);
      aliases.push({ id: line.id, line: previous });
    } else if (line.date < firstDate) early += 1;
    else fresh.push(line);
  }
  const verdicts = classify(fresh, stored.candidates, 'feed');
  const add = fresh.map((line, index) => ({ ...line, held: verdicts[index] !== 'new' }));
  const held = add.filter((line) => line.held).length;
  return {
    counts: {
      added: add.length - held,
      known: lines.length - fresh.length - early,
      changed: 0,
      held,
      before_start: early,
      gone: 0,
    },
    add,
    aliases,
  };
}
