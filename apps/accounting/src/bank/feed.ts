import { isDate } from '../dates.ts';
import type { Line } from './statement.ts';

export const feedLimits = { lines: 1000, pending: 500, aheadMs: 5 * 60_000 };

type Money = { amount: string; currency: string } | null;
export type ImportRequest = {
  bank_account_id: string;
  from_date: string;
  to_date: string;
  pulled_at: string;
  lines: { id: string; previous_id?: string; date: string; amount: Money; description: string }[];
  pending?: { lines: { date: string; amount: Money; description: string }[] } | null;
  balance?: { amount: Money; as_of: string } | null;
};

export type FeedLine = Line & { id: string; previous?: string; currency: string };
export type PendingLine = Line & { currency: string };
export type Balance = { amount: bigint; currency: string; at: Date };
export type Pull = {
  account: string;
  from: string;
  to: string;
  pulledAt: Date;
  lines: FeedLine[];
  pending?: PendingLine[];
  balance?: Balance;
};
export type Status = 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'FAILED_PRECONDITION';
type At = { line?: number; field: string };
export type FeedRefusal = { refusal: { status: Status; reason: string; message: string; at?: At } };
export type Counts = { added: number; known: number; changed: number; held: number; before_start: number; gone: number };
export type Kept = {
  line: string;
  version: number;
  date: string;
  amount: bigint;
  description: string;
  own: boolean;
  held: boolean;
  gone: boolean;
  matched: boolean;
};
export type Version = { line: string; number: number; date: string; amount: bigint; description: string };
export type Sorting = {
  counts: Counts;
  add: (FeedLine & { held: boolean })[];
  aliases: { id: string; line: string }[];
  versions: Version[];
  gone: string[];
  back: string[];
};

export const refusedFeed = (status: Status, reason: string, message: string): FeedRefusal => ({
  refusal: { status, reason, message },
});

export const refusedLine = (status: Status, reason: string, line: number, field: string): FeedRefusal => ({
  refusal: { status, reason, message: `line ${line}: ${field}`, at: { line, field } },
});

export const refusedBalance = (status: Status, reason: string, field: string): FeedRefusal => ({
  refusal: { status, reason, message: `balance: ${field}`, at: { field } },
});

const invalid = (reason: string, message: string) => refusedFeed('INVALID_ARGUMENT', reason, message);
const badLine = (reason: string, line: number, field: string) =>
  refusedLine('INVALID_ARGUMENT', reason, line, field);

const identifier = /^[\x20-\x7e]{1,128}$/;
const amountText = /^-?(0|[1-9]\d{0,18})$/;
const instant = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function minorUnits(money: Money): bigint | undefined {
  if (!money || !amountText.test(money.amount)) return undefined;
  const amount = BigInt(money.amount);
  return amount === BigInt.asIntN(64, amount) ? amount : undefined;
}

const amountOf = (money: Money) => minorUnits(money) || undefined;
const describes = (text: string) => /^\P{Cc}{0,500}$/u.test(text);
const tooAhead = (time: Date, now: Date) => time.getTime() > now.getTime() + feedLimits.aheadMs;

function timeOf(text: string): Date | undefined {
  const date = instant.exec(text)?.[1];
  return date && isDate(date) ? new Date(text) : undefined;
}

function badField(line: ImportRequest['lines'][number], from: string, to: string): string | undefined {
  if (!identifier.test(line.id)) return 'id';
  if (line.previous_id && !identifier.test(line.previous_id)) return 'previous_id';
  if (!isDate(line.date) || line.date < from || line.date > to) return 'date';
  if (amountOf(line.amount) === undefined) return 'amount';
  if (!describes(line.description)) return 'description';
  return undefined;
}

function readPending({ pending }: ImportRequest): PendingLine[] | FeedRefusal | undefined {
  if (!pending) return undefined;
  if (pending.lines.length > feedLimits.pending) {
    return invalid('TOO_MANY_LINES', `a request holds at most ${feedLimits.pending} pending lines`);
  }
  const read: PendingLine[] = [];
  for (const [row, { date, amount, description }] of pending.lines.entries()) {
    const minor = amountOf(amount);
    const field = !isDate(date) ? 'date' : minor === undefined ? 'amount' : !describes(description) ? 'description' : null;
    if (field) return badLine('BAD_PENDING', row, field);
    read.push({ row, date, amount: minor!, description, currency: amount!.currency });
  }
  return read;
}

function readBalance({ balance }: ImportRequest, now: Date): Balance | FeedRefusal | undefined {
  if (!balance) return undefined;
  const amount = minorUnits(balance.amount);
  if (amount === undefined) return refusedBalance('INVALID_ARGUMENT', 'BAD_BALANCE', 'amount');
  const at = timeOf(balance.as_of);
  if (!at || tooAhead(at, now)) return refusedBalance('INVALID_ARGUMENT', 'BAD_BALANCE', 'as_of');
  return { amount, currency: balance.amount!.currency, at };
}

export function readPull(request: ImportRequest, now: Date): Pull | FeedRefusal {
  const { from_date: from, to_date: to, pulled_at, lines } = request;
  if (!isDate(from) || !isDate(to) || from > to) return invalid('BAD_REQUEST', 'from_date and to_date are dates, in order');
  const pulledAt = timeOf(pulled_at);
  if (!pulledAt) return invalid('BAD_REQUEST', 'pulled_at is an RFC 3339 time');
  if (tooAhead(pulledAt, now)) {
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
  const pending = readPending(request);
  if (pending && 'refusal' in pending) return pending;
  const balance = readBalance(request, now);
  if (balance && 'refusal' in balance) return balance;
  return { account: request.bank_account_id, from, to, pulledAt, lines: read, pending, balance };
}

const inOrder = (a: FeedLine, b: FeedLine) => (a.date + a.id < b.date + b.id ? -1 : 1);

const heldDays = 3;

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

function named(lines: FeedLine[], ids: Map<string, string>) {
  const claimed = new Set(lines.flatMap((line) => ids.get(line.id) ?? []));
  const found: { line: FeedLine; key: string }[] = [];
  const aliases: Sorting['aliases'] = [];
  const unknown: FeedLine[] = [];
  for (const line of lines.toSorted(inOrder)) {
    const direct = ids.get(line.id);
    const previous = line.previous === undefined ? undefined : ids.get(line.previous);
    if (direct !== undefined) found.push({ line, key: direct });
    else if (previous !== undefined && !claimed.has(previous)) {
      claimed.add(previous);
      aliases.push({ id: line.id, line: previous });
      found.push({ line, key: previous });
    } else unknown.push(line);
  }
  return { found, aliases, unknown };
}

function changes(found: { line: FeedLine; key: string }[], stored: Map<string, Kept>): Version[] {
  const first = new Map<string, FeedLine>();
  for (const { line, key } of found) if (!first.has(key)) first.set(key, line);
  return [...first].flatMap(([key, { date, amount, description }]) => {
    const kept = stored.get(key)!;
    const same = kept.date === date && kept.amount === amount && kept.description === description;
    return same ? [] : [{ line: key, number: kept.version + 1, date, amount, description }];
  });
}

type Wanted = { date: string; amount: bigint };

const isFiled = (line: Kept) => !line.own && !line.held && (!line.gone || line.matched);
const isMoved = (line: Kept) => line.own && !line.held && line.matched && line.gone;
const sameDay = (wanted: Wanted) => (line: Kept) => line.date === wanted.date && line.amount === wanted.amount;
const near = (wanted: Wanted) => (line: Kept) =>
  line.amount === wanted.amount && daysApart(line.date, wanted.date) <= heldDays;

export const mayBeSame = (wanted: Wanted, line: Kept) =>
  (isFiled(line) && sameDay(wanted)(line)) || (isMoved(line) && near(wanted)(line));

function heldOnes(fresh: FeedLine[], stored: Kept[]): Set<FeedLine> {
  const filed = stored.filter(isFiled);
  const moved = stored.filter(isMoved);
  const take = (from: Kept[], fits: (line: Kept) => boolean) => {
    const found = from.findIndex(fits);
    if (found >= 0) from.splice(found, 1);
    return found >= 0;
  };
  const waiting = stored.filter((line) => line.own && line.held && !line.gone).filter((line) => !take(filed, sameDay(line)));
  const held = new Set<FeedLine>();
  for (const line of fresh) if (take(filed, sameDay(line))) held.add(line);
  const taken = new Map<Kept, Wanted>();
  const place = (wanted: Wanted, tried = new Set<Kept>()): boolean =>
    moved.filter(near(wanted)).some((line) => {
      if (tried.has(line)) return false;
      tried.add(line);
      const other = taken.get(line);
      if (other && !place(other, tried)) return false;
      taken.set(line, wanted);
      return true;
    });
  for (const line of waiting) place(line);
  for (const line of fresh) if (!held.has(line) && place(line)) held.add(line);
  return held;
}

export function sortPull(
  { from, to, lines }: Pick<Pull, 'from' | 'to' | 'lines'>,
  stored: { ids: Map<string, string>; lines: Kept[] },
  firstDate: string,
): Sorting {
  const { found, aliases, unknown } = named(lines, stored.ids);
  const byKey = new Map(stored.lines.map((line) => [line.line, line]));
  const present = new Set(found.map(({ key }) => key));
  const gone = stored.lines
    .filter((line) => line.own && !line.gone && line.date >= from && line.date <= to && !present.has(line.line))
    .map((line) => line.line);
  const leaving = new Set(gone);
  const after = stored.lines.map((line) => ({
    ...line,
    gone: leaving.has(line.line) || (line.gone && !present.has(line.line)),
  }));
  const fresh = unknown.filter((line) => line.date >= firstDate);
  const early = unknown.length - fresh.length;
  const held = heldOnes(fresh, after);
  const versions = changes(found, byKey);
  return {
    counts: {
      added: fresh.length - held.size,
      known: found.length - versions.length,
      changed: versions.length,
      held: held.size,
      before_start: early,
      gone: gone.length,
    },
    add: fresh.map((line) => ({ ...line, held: held.has(line) })),
    aliases,
    versions,
    gone,
    back: [...present].filter((key) => byKey.get(key)!.gone),
  };
}
