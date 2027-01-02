import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { bookingChanged, carryBooking } from '../assets/booked.ts';
import type { JournalChoices, JournalDetail, JournalEntry, JournalRequest } from '../../../../libs/api/src/routes.ts';
import { taxCodes } from '../bank/choices.ts';
import { accountsOf, taxOn } from '../bank/coding.ts';
import { accountProblem, entryPart, judgeTax, nameable, type Account, type EntryPart, type TaxRow } from '../bank/parts.ts';
import { noRole } from '../tax/missing-role.ts';
import type { Country } from '../countries/country.ts';
import { today } from '../dates.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { atMost, parseAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { notListed, replace, tookOff } from '../menu/dealt.ts';
import { isOffered } from '../menu/refused.ts';
import type { Dated } from '../tax/settings.ts';
import { bookingDay, type Booking, type Late } from './first-open-day.ts';
import { judgeDate, lockPostings, openingDate, type Side } from './opening-balances.ts';
import { outOfUse } from './not-in-use.ts';

type Replaces = { posting: string; user: string };

export const journalBytes = 64 * 1024;
export const mostLines = 50;
export const mostReason = 200;
export const pageJournals = 100;
export const journalKey = (id: string) => `acc:journal/${id}`;
const boxNine = 'input_adjustment';

type Line = JournalRequest['lines'][number];
export type BookedTax = Pick<TaxRow, 'position' | 'direction' | 'code' | 'tax'>;
export type Journal = JournalRequest;
export type Moved = { booking: Booking; result: boolean };
export type Judged = { lines: EntryPart[]; rows: TaxRow[] };
type Books = { currency: string; timeZone: string; opened?: string; tax?: { country: Country; settings?: Dated } };

export const printable = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;

const badJournal = () =>
  refused({
    code: 'bad_journal',
    message:
      `a journal has an id, a date, a reason of 1 to ${mostReason} characters ` +
      `and 2 to ${mostLines} lines of account, side and amount`,
  });

const isLine = (line: unknown): line is Line => {
  const { account, side, amount, tax, reason, supplyInfo } = (line ?? {}) as Record<string, unknown>;
  return (
    typeof account === 'string' &&
    typeof amount === 'string' &&
    (side === 'debit' || side === 'credit') &&
    [tax, reason, supplyInfo].every((text) => text === undefined || typeof text === 'string')
  );
};

export function journalFrom(given: unknown): Journal | Refused {
  const { id, date, reason, lines } = (given ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !isUuid(id.toLowerCase()) || typeof date !== 'string' || typeof reason !== 'string') {
    return badJournal();
  }
  const text = reason.trim();
  if (!printable.test(text) || [...text].length > mostReason) return badJournal();
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > mostLines || !lines.every(isLine)) return badJournal();
  return { id: id.toLowerCase(), date, reason: text, lines };
}

const signed = ({ side }: Line, amount: bigint) => (side === 'credit' ? amount : -amount);

function judgeBoxNine(line: Line, account: Account, { tax }: Books): Refusal[] {
  const bad = (column: string, code: string, message: string) => [{ code, column, message }];
  if (!tax?.settings) return bad('tax', 'not-registered', 'not registered for tax on this date, so no tax code applies');
  if (account.role !== 'tax') return bad('account', 'account', `the code ${boxNine} goes on a line of the account with the role tax`);
  if (line.side !== 'credit') return bad('side', 'tax_code', `the code ${boxNine} is tax to give back, a credit`);
  if (line.reason !== undefined) return bad('reason', 'tax_code', `the code ${boxNine} takes no reason on the line`);
  if (line.supplyInfo !== undefined) return bad('supplyInfo', 'tax_code', `the code ${boxNine} takes no supply information`);
  return [];
}

function soldBy(lines: Line[], { currency, tax }: Books): bigint {
  if (!tax?.settings) return 0n;
  const sales = new Set(
    tax.country.tax.codes(tax.settings).filter(({ direction }) => direction === 'sale').map(({ code }) => code),
  );
  return lines.reduce((sum, line) => (sales.has(line.tax ?? '') ? sum + (parseAmount(line.amount, currency) ?? 0n) : sum), 0n);
}

export function judgeJournal(
  { date, lines }: Journal,
  accounts: Account[],
  books: Books,
  now: Date,
): Judged | Refused {
  const { currency, timeZone, opened, tax: taxing } = books;
  const problems: Refusal[] = [];
  const dated = judgeDate(date, timeZone, now);
  if (dated) problems.push(dated);
  else if (opened && date <= opened) {
    problems.push({ code: 'before_opening', message: `the books start after ${opened}` });
  }
  const known = new Map(accounts.map((account) => [account.code, account]));
  const taxAccount = accounts.find((account) => account.role === 'tax');
  const documentGross = { minor: soldBy(lines, books), currency };
  const judged: Judged = { lines: [], rows: [] };
  let difference = 0n;
  for (const [index, line] of lines.entries()) {
    const position = index + 1;
    const bad = (column: string, code: string, message: string) =>
      problems.push({ code, row: position, column, message });
    const account = known.get(line.account);
    const coded = line.tax !== undefined || line.reason !== undefined || line.supplyInfo !== undefined;
    const adjusts = line.tax === boxNine;
    if (!account) bad('account', 'unknown_account', 'no account has this code');
    else if (account.stopped) bad('account', outOfUse.code, outOfUse.message);
    else if (account.role === 'money_held' || accountProblem(account, adjusts ? 'outside' : (line.tax ?? 'outside'), true)) {
      bad('account', 'account', 'a bank account, the opening balances, money held for customers and accounts moved by documents take no journal');
    }
    const amount = parseAmount(line.amount, currency);
    if (!amount) {
      bad('amount', 'bad_amount', `an amount is above zero, with at most the decimals of the currency, ${atMost(currency)}`);
      continue;
    }
    difference += line.side === 'debit' ? amount : -amount;
    let taxed = 0n;
    if (adjusts) {
      if (!account) continue;
      problems.push(...judgeBoxNine(line, account, books).map((problem) => ({ ...problem, row: position })));
      judged.rows.push({ position, direction: 'sale', code: boxNine, reason: null, supplyInfo: null, net: 0n, tax: amount, gross: amount });
    } else if (coded) {
      if (!taxing?.settings) {
        bad('tax', 'not-registered', 'not registered for tax on this date, so no tax code applies');
        continue;
      }
      const { country, settings } = taxing;
      const gross = { minor: signed(line, amount), currency };
      const split = judgeTax(line, { gross, documentGross, date, country, settings });
      if ('refused' in split) {
        for (const { column, code, message } of split.refused) bad(column, code, message);
        continue;
      }
      if (split.tax && !taxAccount) problems.push({ ...noRole('tax'), code: 'no_tax_account', row: position, column: 'tax' });
      taxed = split.tax;
      judged.rows.push({ position, ...split.row });
    }
    if (!account) continue;
    judged.lines.push(...entryPart(account.id, signed(line, amount) - taxed, 'credit'));
    if (taxAccount) judged.lines.push(...entryPart(taxAccount.id, taxed, 'credit'));
  }
  if (!problems.length && difference) {
    problems.push({ code: 'unbalanced', message: 'the debits and the credits are not equal' });
  }
  return problems.length ? refused(...problems) : judged;
}

type Content = (string | null)[][];

const content = ({ account, side, amount, tax, reason, supplyInfo }: Line, currency: string) => {
  const booked = [account, side, String(parseAmount(amount, currency))];
  return tax === undefined ? booked : [...booked, tax, reason ?? null, supplyInfo ?? null];
};

async function standing(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<
    { posting: string; date: string; booked: string; result: boolean; reason: string; lines: Content }
  >(
    `SELECT p.id AS posting, coalesce(p.true_date, p.posting_date)::text AS date, p.posting_date::text AS booked, j.reason,
       bool_or(a.type IN ('income', 'expense')) AS result,
       coalesce(j.asked, json_agg(json_build_array(a.code, l.side, l.amount::text) ORDER BY l.position)::jsonb) AS lines
     FROM postings p
     JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = p.id
     JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE p.tenant_id = $1 AND p.external_id = $2
     GROUP BY p.tenant_id, p.id, j.reason, j.asked`,
    [tenant, journalKey(id)],
  );
  return rows.at(0);
}

export function sameJournal(
  held: { date: string; reason: string; lines: Content },
  { date, reason, lines }: Journal,
  currency: string,
): boolean {
  const asked = lines.map((line) => content(line, currency));
  return JSON.stringify([held.date, held.reason, held.lines]) === JSON.stringify([date, reason, asked]);
}

async function bookedTax(client: PoolClient, tenant: string, posting: string): Promise<BookedTax[]> {
  const { rows } = await client.query<Omit<BookedTax, 'tax'> & { tax: string }>(
    'SELECT position, direction, code, tax::text AS tax FROM tax_rows WHERE tenant_id = $1 AND journal_posting_id = $2 ORDER BY position',
    [tenant, posting],
  );
  return rows.map(({ tax, ...row }) => ({ ...row, tax: BigInt(tax) }));
}

type Asked = { tenant: string; by: Actor; journal: Journal; now: Date; save: boolean; late?: Late; replaces?: Replaces };
type Done = { posting?: string; rows: BookedTax[]; currency: string; moved?: Moved };

export async function bookJournal(database: Database, asked: Asked): Promise<Done | Refused> {
  return database.withTenant(asked.tenant, async (client) => {
    if (asked.save) await lockPostings(client, asked.tenant);
    return journalIn(client, asked);
  });
}

export async function journalIn(client: PoolClient, { tenant, by, journal, now, save, late = {}, replaces }: Asked): Promise<Done | Refused> {
  const books = (
    await client.query<Books>(
      'SELECT home_currency AS currency, time_zone AS "timeZone" FROM books WHERE tenant_id = $1',
      [tenant],
    )
  ).rows.at(0);
  if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
  const earlier = await standing(client, tenant, journal.id);
  if (earlier) {
    const took = !replaces || (await tookOff(client, tenant, replaces.posting, earlier.posting));
    if (took && sameJournal(earlier, journal, books.currency)) {
      const { posting, booked, date, result } = earlier;
      const moved = booked === date ? {} : { moved: { booking: { date: booked, trueDate: date }, result } };
      return { posting, rows: await bookedTax(client, tenant, posting), currency: books.currency, ...moved };
    }
    return refused({ code: 'journal_exists', message: 'there is a journal with this id and other content' });
  }
  if (replaces && !(await isOffered(client, tenant, replaces.posting))) return notListed();
  const accounts = await client.query<Account & { type: string }>(
    `SELECT a.id, a.code, a.type, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
       a.stopped_at IS NOT NULL AS stopped
     FROM accounts a WHERE a.tenant_id = $1`,
    [tenant],
  );
  const opened = await openingDate(client, tenant);
  const tax = await taxOn(client, tenant, journal.date);
  if ('refused' in tax) return tax;
  const judged = judgeJournal(journal, accounts.rows, { ...books, opened, tax }, now);
  if ('refused' in judged) return judged;
  const { lines, rows } = judged;
  const booking = bookingDay(journal.date, late);
  if ('refused' in booking) return booking;
  const used = new Set(lines.map(({ account }) => account));
  const result = accounts.rows.some(({ id, type }) => used.has(id) && (type === 'income' || type === 'expense'));
  const moved = booking.trueDate ? { moved: { booking, result } } : {};
  const changed = replaces && (await bookingChanged(client, tenant, replaces.posting, booking.date, lines));
  if (changed) return changed;
  if (!save) return { rows, currency: books.currency, ...moved };
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date)
     VALUES ($1, $2, 'journal', $3, $4, $5)`,
    [tenant, posting, journalKey(journal.id), booking.date, booking.trueDate],
  );
  for (const [position, { account, side, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, side, String(amount), books.currency],
    );
  }
  const asked = rows.length ? JSON.stringify(journal.lines.map((line) => content(line, books.currency))) : null;
  await client.query(
    'INSERT INTO journals (tenant_id, posting_id, reason, user_id, operator, asked) VALUES ($1, $2, $3, $4, $5, $6)',
    [tenant, posting, journal.reason, 'user' in by ? by.user : null, 'operator' in by ? by.operator : null, asked],
  );
  await saveTaxRows(client, tenant, { posting, date: journal.date, currency: books.currency, rows, registration: tax.registration });
  await record(client, { tenant, at: now, by, action: 'journal_booked', subject: posting });
  if (replaces) {
    await replace(client, tenant, { ...replaces, again: posting, now });
    await carryBooking(client, tenant, replaces.posting, posting);
  }
  return { posting, rows, currency: books.currency, ...moved };
}

async function saveTaxRows(
  client: PoolClient,
  tenant: string,
  { posting, date, currency, rows, registration }:
    { posting: string; date: string; currency: string; rows: TaxRow[]; registration?: string },
): Promise<void> {
  for (const row of rows) {
    const id = randomUUID();
    const amounts = [row.net, row.tax, row.gross].map(String);
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, journal_posting_id, registration_id, position, direction, code, reason,
         supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $11, $12, $13)`,
      [tenant, id, posting, registration, row.position, row.direction, row.code, row.reason, row.supplyInfo, currency, ...amounts],
    );
    await client.query(
      `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $6, $7, $8)`,
      [tenant, randomUUID(), id, posting, date, ...amounts],
    );
  }
}

type Row = Omit<JournalEntry, 'lines' | 'writtenAt'> & {
  writtenAt: Date;
  lines: { code: string; name: string; side: Side; amount: string; currency: string }[];
};

export async function readJournals(
  database: Database,
  tenant: string,
  { id, before }: { id?: string; before?: string } = {},
): Promise<JournalEntry[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT split_part(p.external_id, '/', 2) AS id, coalesce(p.true_date, p.posting_date)::text AS date, j.reason, p.state,
         coalesce((SELECT u.name FROM users u WHERE u.tenant_id = j.tenant_id AND u.id = j.user_id), j.operator)
           AS "writtenBy", p.created_at AS "writtenAt",
         p.entry_id AS "entryId", p.refusal,
         (SELECT r.state FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state <> 'refused') AS undo,
         (SELECT coalesce(r.refusal, '') FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state = 'refused' AND NOT EXISTS (SELECT FROM postings l WHERE l.tenant_id = p.tenant_id
             AND l.reverses_posting_id = p.id AND l.state <> 'refused')
           ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS "undoRefusal",
         (SELECT json_agg(json_build_object('code', a.code, 'name', a.name, 'side', l.side, 'amount', l.amount::text,
             'currency', l.currency) ORDER BY l.position)
           FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS lines
       FROM postings p JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = p.id
       WHERE p.tenant_id = $1 AND ($2::text IS NULL OR (coalesce(p.true_date, p.posting_date), p.created_at, p.id) <
           (SELECT coalesce(b.true_date, b.posting_date), b.created_at, b.id FROM postings b
            WHERE b.tenant_id = $1 AND b.external_id = $2))
         AND ($4::text IS NULL OR p.external_id = $4)
       ORDER BY coalesce(p.true_date, p.posting_date) DESC, p.created_at DESC, p.id DESC LIMIT $3`,
      [tenant, before ? journalKey(before.toLowerCase()) : null, pageJournals, id ? journalKey(id) : null],
    );
    return rows.map(({ lines, writtenAt, ...journal }) => ({
      ...journal,
      writtenAt: writtenAt.toISOString(),
      lines: lines.map(({ amount, currency, ...line }) => ({ ...line, amount: { amount, currency } })),
    }));
  });
}

export async function journalChoices(database: Database, tenant: string, asked: string | undefined, now: Date): Promise<JournalChoices | Refused> {
  return database.withTenant(tenant, async (client) => {
    const books = (await client.query<{ timeZone: string }>('SELECT time_zone AS "timeZone" FROM books WHERE tenant_id = $1', [tenant])).rows.at(0);
    if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
    const tax = await taxOn(client, tenant, asked ?? today(books.timeZone, now));
    if ('refused' in tax) return tax;
    const accounts = (await accountsOf(client, tenant)).filter(nameable);
    return {
      registered: tax.settings !== undefined,
      taxCodes: tax.settings ? taxCodes(tax.country.tax, tax.settings) : [],
      accounts: accounts.map(({ code, name, type, role }) => ({ code, name, type, role })),
    };
  });
}

export async function journalDetail(database: Database, tenant: string, id: string): Promise<JournalDetail | undefined> {
  const [journal] = await readJournals(database, tenant, { id });
  if (!journal) return undefined;
  const held = await database.withTenant(tenant, (client) => standing(client, tenant, id));
  const [{ amount: { currency } }] = journal.lines as [JournalEntry['lines'][number]];
  return { journal, written: writtenLines(held!.lines, currency) };
}

export function writtenLines(held: Content, currency: string): JournalDetail['written'] {
  return held.map(([account, side, amount, tax, reason, supplyInfo]) => ({
    account: account!,
    side: side as Side,
    amount: { amount: amount!, currency },
    ...(tax != null && { tax }),
    ...(reason != null && { reason }),
    ...(supplyInfo != null && { supplyInfo }),
  }));
}
