import type { PoolClient } from 'pg';
import type { Corrected, Money, OpeningCorrection, OpeningCorrectionPlan } from '../../../../libs/api/src/routes.ts';
import { readCsv } from '../csv.ts';
import type { Database } from '../database/database.ts';
import { earliest, isDate } from '../dates.ts';
import { compared } from '../documents/compared.ts';
import { itemTotals } from '../documents/open-items.ts';
import { openingTotals } from '../documents/items.ts';
import { atTheStart } from '../documents/opening-gst.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { finalThrough } from '../reports/year-end-kept.ts';
import { record } from '../users/events.ts';
import { closedThrough, laterLock } from './closes.ts';
import type { Late } from './first-open-day.ts';
import { mostReason, printable } from './journal.ts';
import {
  addedPrefix,
  balance,
  carriedIn,
  dateProblem,
  foreignBankProblem,
  insertOpening,
  judgeDate,
  judgeOpening,
  lockPostings,
  openingAccounts,
  openingFile,
  reversalPending,
  standingOpenings,
  type Account,
  type BookedOpening,
  type Books,
  type OpeningLine,
  type Side,
} from './opening-balances.ts';
import { insertReversal } from './reversal.ts';

export type Figure = { account: string; currency: string; amount: bigint; value: bigint };
export type Change = { account: string; currency: string; before: Figure; after: Figure };
export type EntryLine = BookedOpening & { entry: string; key: string; added: boolean; held: string | null };
export type Entry = { id: string; key: string; date: string };
export type Later = { account: string; currency: string; date: string; kind: string };

const signed = (side: Side, amount: bigint) => (side === 'debit' ? amount : -amount);
const keyOf = ({ account, currency }: Pick<Figure, 'account' | 'currency'>) => `${account} ${currency}`;

export function movesIn(lines: EntryLine[]): Set<string> {
  return new Set(lines.filter(({ added, role }) => added && role === 'tax_pending').map(({ entry }) => entry));
}

function summed(figures: Figure[]): Figure[] {
  const sums = new Map<string, Figure>();
  for (const figure of figures) {
    const sum = sums.get(keyOf(figure)) ?? { ...figure, amount: 0n, value: 0n };
    sums.set(keyOf(figure), { ...sum, amount: sum.amount + figure.amount, value: sum.value + figure.value });
  }
  return [...sums.values()];
}

export function bookedFigures(lines: EntryLine[], home: string): Figure[] {
  const abroadLines = carriedIn(lines, home);
  const atHome = lines
    .filter(({ role, currency }) => currency === home && role !== 'fx_clearing')
    .map(({ account, currency, side, amount }) => ({ account, currency, amount: signed(side, amount), value: 0n }));
  const abroad = abroadLines.map(
    ({ account, currency, side, amount, held, pairHome }) => ({
      account,
      currency,
      amount: signed(side, amount),
      value: signed(side, held === null ? pairHome : BigInt(held)),
    }),
  );
  return summed([...atHome, ...abroad]);
}

export function typedFigures(lines: OpeningLine[], accounts: Account[], home: string): Figure[] {
  const clearing = accounts.find(({ role }) => role === 'fx_clearing')?.id;
  return summed(
    lines
      .filter(({ account }) => account !== clearing)
      .map(({ account, side, amount, currency, held }) => ({
        account,
        currency: currency ?? home,
        amount: signed(side, amount),
        value: held ? signed(side, held.home) : 0n,
      })),
  );
}

export function changesOf(before: Figure[], after: Figure[]): Change[] {
  const none = ({ account, currency }: Figure) => ({ account, currency, amount: 0n, value: 0n });
  const was = new Map(before.map((figure) => [keyOf(figure), figure]));
  const is = new Map(after.map((figure) => [keyOf(figure), figure]));
  return [...new Set([...was.keys(), ...is.keys()])].flatMap((key) => {
    const either = (was.get(key) ?? is.get(key))!;
    const [one, other] = [was.get(key) ?? none(either), is.get(key) ?? none(either)];
    if (one.amount === other.amount && one.value === other.value) return [];
    return [{ account: either.account, currency: either.currency, before: one, after: other }];
  });
}

export const resting = (changes: Change[], home: string) => changes.filter(({ currency }) => currency !== home);

const owedRoles = ['receivable', 'payable'];
const mostNamed = 5;

export function restingOnIt(abroad: Change[], later: Later[], accounts: Account[]): Refusal[] {
  return abroad.flatMap(({ account, currency }) => {
    const { code, role } = accounts.find(({ id }) => id === account)!;
    const after = later.filter(
      (one) => one.account === account && (!owedRoles.includes(role ?? '') || one.currency === currency),
    );
    if (!after.length) return [];
    const named = [...new Map(after.map((one) => [`${one.date} ${one.kind}`, one])).values()];
    return named.slice(0, mostNamed).map(({ date, kind }) => {
      const message =
        `${code} has a ${kind} on ${date} that rests on the ${currency} it held on the opening day: take it back, ` +
        'correct the opening balances, then book it again';
      return { code: 'rests_on_it', message, value: `${code} ${kind}`, on: date };
    });
  });
}

async function standingLines(client: PoolClient, tenant: string): Promise<(EntryLine & { date: string })[]> {
  const { rows } = await client.query<Omit<EntryLine, 'amount'> & { date: string; amount: string }>(
    `SELECT p.id AS entry, p.external_id AS key, p.posting_date::text AS date, starts_with(p.external_id, $2) AS added,
       a.id AS account, a.role, l.side, l.amount::text AS amount, l.currency, m.home_amount::text AS held
     FROM postings p
     JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     LEFT JOIN money_movements m ON m.tenant_id = l.tenant_id AND m.posting_id = l.posting_id
       AND m.account_id = l.account_id AND m.currency = l.currency
     WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused' AND NOT EXISTS (
       SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
     ORDER BY p.created_at, p.id, l.position`,
    [tenant, addedPrefix],
  );
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
}

async function standing(client: PoolClient, tenant: string) {
  const openings = await standingOpenings(client, tenant);
  const first = openings.find(({ added }) => !added);
  if (!first) return refused({ code: 'no_opening', message: 'there are no opening balances to correct' });
  if (openings.some(({ reversing }) => reversing)) return reversalPending();
  if (openings.some(({ state }) => state !== 'booked')) {
    return refused({ code: 'opening_unbooked', message: 'an opening entry is not booked yet: see outbox list' });
  }
  return { first, lines: await standingLines(client, tenant) };
}

function locked(date: string, { lockedThrough }: Late): Refused | undefined {
  if (!lockedThrough || date > lockedThrough) return undefined;
  const message =
    `the books are locked through ${lockedThrough} and the opening balances are dated ${date}: reopen them to before ` +
    'that day in Settings, Close the books, or put the difference right with a journal';
  return refused({ code: 'period_locked', message, value: lockedThrough });
}

const booksOf = `SELECT country, home_currency AS currency, time_zone AS "timeZone", ledger_id AS ledger
  FROM books WHERE tenant_id = $1`;

export async function corrections(database: Database, tenant: string): Promise<Corrected[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ by: string; at: Date; reason: string }>(
      `SELECT u.name AS by, c.at, c.reason FROM opening_corrections c
       JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
       WHERE c.tenant_id = $1 ORDER BY c.at DESC, c.posting_id`,
      [tenant],
    );
    return rows.map(({ by, at, reason }) => ({ by, at: at.toISOString(), reason }));
  });
}

export async function correctable(database: Database, tenant: string, late: Late): Promise<OpeningCorrection | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await standing(client, tenant);
    if ('refused' in found) return found;
    const shut = locked(found.first.date, late);
    if (shut) return shut;
    const { currency: home } = (await client.query<Books>(booksOf, [tenant])).rows[0]!;
    const accounts = await openingAccounts(client, tenant);
    const moves = movesIn(found.lines);
    const figures = bookedFigures(found.lines.filter(({ entry }) => !moves.has(entry)), home);
    const rows = figures.flatMap(({ account, currency, amount, value }) => {
      const { code, role } = accounts.find(({ id }) => id === account)!;
      if (role === 'opening_balances' || (!amount && !value)) return [];
      const money = (of: bigint, unit: string): Money => ({ amount: String(of < 0n ? -of : of), currency: unit });
      const side: Side = amount < 0n ? 'credit' : 'debit';
      return [{ code, side, amount: money(amount, currency), ...(currency !== home && { home: money(value, home) }) }];
    });
    return { date: found.first.date, replaces: found.first.id, rows };
  });
}

export type Asked = { date: string; bytes: Uint8Array; now: Date; late: Late };

type Correction = {
  currency: string;
  date: string;
  replaces: string;
  entries: Entry[];
  lines: OpeningLine[];
  accounts: Account[];
  changes: Change[];
  moved: boolean;
  was: string;
  unbalanced: boolean;
};

async function laterOn(client: PoolClient, tenant: string, accounts: string[]): Promise<Later[]> {
  if (!accounts.length) return [];
  const { rows } = await client.query<Later>(
    `SELECT account, currency, date::text AS date, kind FROM (
       SELECT found.*, row_number() OVER (PARTITION BY account, currency ORDER BY date, kind) AS place FROM (
         SELECT DISTINCT l.account_id AS account, l.currency, p.posting_date AS date,
           CASE p.kind WHEN 'bank' THEN 'bank line' WHEN 'journal' THEN 'journal' WHEN 'pay_run' THEN 'pay run'
             WHEN 'paid_other' THEN 'bill payment' WHEN 'set_off' THEN 'set-off' ELSE replace(p.kind, '_', ' ') END AS kind
         FROM posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
         WHERE l.tenant_id = $1 AND l.account_id = ANY($2::uuid[]) AND p.state <> 'refused'
           AND p.kind NOT IN ('opening', 'reversal') AND NOT EXISTS (SELECT FROM postings r
             WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
       ) AS found
     ) AS placed WHERE place <= $3 ORDER BY placed.date, kind`,
    [tenant, accounts, mostNamed],
  );
  return rows;
}

async function anythingElse(client: PoolClient, tenant: string): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT FROM postings p WHERE p.tenant_id = $1 AND p.state <> 'refused' AND p.kind NOT IN ('opening', 'reversal')
       AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked') LIMIT 1`,
    [tenant],
  );
  return rows.length > 0;
}

async function otherDate(
  client: PoolClient,
  tenant: string,
  { date, was, moved }: { date: string; was: string; moved: boolean },
): Promise<Refusal | undefined> {
  const fixed = (code: string, message: string) => ({ code, message: `the date stays ${was}: ${message}` });
  if (await anythingElse(client, tenant)) return fixed('date_booked_since', 'other entries are booked');
  if (moved) return fixed('opening_gst_moved', 'take the move of the unpaid GST back first');
  const later = await client.query(
    `SELECT FROM documents d WHERE d.tenant_id = $1 AND d.kind IN ('invoice', 'bill') AND d.removed_at IS NULL
       AND d.document_date > $2 AND d.document_date <= $3 AND ${atTheStart} LIMIT 1`,
    [tenant, date, was],
  );
  if (later.rows.length) return fixed('items_after', 'an unpaid item carried in is dated after the new date');
  return dateProblem(client, tenant, date);
}

async function judged(client: PoolClient, tenant: string, { date, bytes, now, late }: Asked): Promise<Correction | Refused> {
  const file = readCsv(bytes, openingFile);
  if ('refused' in file) return file;
  const found = await standing(client, tenant);
  if ('refused' in found) return found;
  const was = found.first.date;
  const shut = locked(isDate(date) && date >= earliest && date < was ? date : was, late);
  if (shut) return shut;
  const { currency: home, timeZone } = (await client.query<Books>(booksOf, [tenant])).rows[0]!;
  const moves = movesIn(found.lines);
  const replaced = found.lines.filter(({ entry }) => !moves.has(entry));
  const before = bookedFigures(replaced, home);
  const accounts = await openingAccounts(client, tenant);
  const stopped = new Set(accounts.filter((account) => account.stopped).map(({ id }) => id));
  const opened = new Set(before.map(({ account }) => account));
  const judgedRows = judgeOpening(
    file.rows,
    accounts.map((account) => (opened.has(account.id) ? { ...account, stopped: false } : account)),
    home,
  );
  const problems = [...judgedRows.problems];
  const dated = judgeDate(date, timeZone, now);
  if (dated) problems.unshift(dated);
  if (!problems.length && !judgedRows.lines.length) {
    problems.push({ code: 'nothing_to_book', message: 'there is no amount to book' });
  }
  if (problems.length) return refused(...problems);
  const balancing = accounts.find(({ role }) => role === 'opening_balances')!.id;
  const { lines, difference } = balance(judgedRows.lines, balancing);
  const changes = changesOf(before, typedFigures(lines, accounts, home));
  if (!changes.length && date === was) return refused({ code: 'unchanged', message: 'nothing is changed' });

  for (const { account } of changes) {
    const { code } = accounts.find(({ id }) => id === account)!;
    if (stopped.has(account) && !problems.some(({ value }) => value === code)) {
      problems.push({ code: 'account_stopped', message: `${code} is not in use, so its opening balance stays`, value: code });
    }
  }
  const abroad = resting(changes, home);
  problems.push(...restingOnIt(abroad, await laterOn(client, tenant, abroad.map(({ account }) => account)), accounts));
  const pending = accounts.find(({ role }) => role === 'tax_pending')?.id;
  if (moves.size && changes.some(({ account }) => account === pending)) {
    const message = 'the unpaid GST was moved by what these figures were: take that move back first';
    problems.push({ code: 'opening_gst_moved', message });
  }
  const unfit =
    (await foreignBankProblem(client, tenant, lines)) ??
    (date === was ? undefined : await otherDate(client, tenant, { date, was, moved: moves.size > 0 }));
  if (unfit) problems.push(unfit);
  if (problems.length) return refused(...problems);
  const entries = [...new Map(replaced.map((line) => [line.entry, { id: line.entry, key: line.key, date: was }])).values()];
  return { currency: home, date, was, replaces: found.first.id, entries, lines, accounts, changes, moved: moves.size > 0, unbalanced: difference !== 0n };
}

async function reconciledSince(client: PoolClient, tenant: string, accounts: string[], date: string) {
  if (!accounts.length) return [];
  const { rows } = await client.query<{ code: string; date: string }>(
    `SELECT a.code, r.day::text AS date FROM bank_reconciled r
     JOIN bank_accounts x ON x.tenant_id = r.tenant_id AND x.id = r.bank_account_id
     JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
     WHERE r.tenant_id = $1 AND x.account_id = ANY($2::uuid[]) AND r.day >= $3
       AND NOT EXISTS (SELECT FROM bank_reconciled_take_backs t WHERE t.tenant_id = r.tenant_id AND t.reconciled_id = r.id)
     ORDER BY a.code, r.day`,
    [tenant, accounts, date],
  );
  return rows;
}

async function described(client: PoolClient, tenant: string, found: Correction): Promise<OpeningCorrectionPlan> {
  const { currency: home, date, was, replaces, changes, accounts, lines } = found;
  const money = (amount: bigint, currency: string): Money => ({ amount: String(amount), currency });
  const beside = (before: bigint, after: bigint, currency: string) => ({
    before: money(before, currency),
    after: money(after, currency),
    difference: money(after - before, currency),
  });
  const items = await itemTotals(client, tenant, date, home);
  const typed = lines.map((line) => ({
    account: line.account,
    role: accounts.find(({ id }) => id === line.account)!.role,
    side: line.side,
    amount: line.amount,
    currency: line.currency ?? home,
  }));
  const final = (await finalThrough(client, tenant)) ?? '';
  return {
    date,
    replaces,
    ...(found.unbalanced && { unbalanced: true as const }),
    changes: changes.map(({ account, currency, before, after }) => ({
      code: accounts.find(({ id }) => id === account)!.code,
      ...beside(before.amount, after.amount, currency),
      ...(currency !== home && { home: beside(before.value, after.value, home) }),
    })),
    ...(items && { sides: compared({ totals: items, opening: openingTotals(typed, home), currency: home }) }),
    reconciled: await reconciledSince(client, tenant, changes.map(({ account }) => account), was),
    ...(final >= was && { final }),
  };
}

export async function planCorrection(database: Database, tenant: string, asked: Asked): Promise<OpeningCorrectionPlan | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await judged(client, tenant, asked);
    return 'refused' in found ? found : described(client, tenant, found);
  });
}

export function judgeReason(reason: unknown): string | Refused {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text && [...text].length <= mostReason && printable.test(text)) return text;
  return refused({ code: 'bad_reason', message: `say why, in 1 to ${mostReason} characters` });
}

export async function saveCorrection(
  database: Database,
  tenant: string,
  asked: Asked & { replaces: string; reason: string; user: string },
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const lockedThrough = laterLock(await closedThrough(client, tenant), asked.late.lockedThrough ?? '');
    const found = await judged(client, tenant, { ...asked, late: { ...asked.late, ...(lockedThrough && { lockedThrough }) } });
    if ('refused' in found) return found;
    if (found.replaces !== asked.replaces) {
      return refused({ code: 'opening_changed', message: 'the opening balances are not the ones that were shown: look again' });
    }
    for (const entry of found.entries) await insertReversal(client, tenant, entry);
    const { date, currency, lines } = found;
    const { user, reason, now } = asked;
    const id = await insertOpening(client, tenant, { date, currency, lines }, { user });
    await client.query(
      'INSERT INTO opening_corrections (tenant_id, posting_id, reason, user_id, at) VALUES ($1, $2, $3, $4, $5)',
      [tenant, id, reason, user, now],
    );
    await record(client, { tenant, at: now, by: { user }, action: 'opening_corrected', subject: id });
    return id;
  });
}
