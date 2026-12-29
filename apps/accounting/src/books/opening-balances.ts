import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { readCsv, type CsvRow } from '../csv.ts';
import { isTenant, type Database } from '../database/database.ts';
import { dayAfter, earliest, isDate, today } from '../dates.ts';
import { atMost, foreignCurrencies, parseAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { noRole } from '../tax/missing-role.ts';
import { openingRows, type OpeningMapping, type Read } from './own-columns.ts';
import { notInUse } from './not-in-use.ts';

export const openingFile = {
  header: ['code', 'debit', 'credit'],
  optional: ['currency', 'home_value'],
  maxBytes: 256 * 1024,
  maxRows: 500,
};
export const openingKey = (number: number) => `acc:opening/${number}`;
export const addedPrefix = 'acc:opening-added/';

export type Side = 'debit' | 'credit';
export type Held = { code: string; home: bigint; owed?: true };
export type OpeningLine = { account: string; side: Side; amount: bigint; currency?: string; held?: Held };
export type Opening = {
  date: string;
  country: string;
  currency: string;
  timeZone: string;
  ledger: string;
  lines: OpeningLine[];
  debits: bigint;
  credits: bigint;
  difference: bigint;
  left?: number[];
  unused?: string[];
};

export type Books = { country: string; currency: string; timeZone: string; ledger: string };
export type Account = { id: string; code: string; role: string | null; foreignCurrency?: string | null; stopped?: boolean };

const foreignCurrency = `(SELECT x.currency FROM bank_accounts x JOIN books k ON k.tenant_id = x.tenant_id
  WHERE x.tenant_id = a.tenant_id AND x.account_id = a.id AND x.currency <> k.home_currency)`;
const oneSide = 'a row has a debit or a credit, not both';
const inItsCurrency = (currency: string) =>
  `this account is in ${currency}: write ${currency} in the currency column and its value in home_value`;

export function judgeDate(date: string, timeZone: string, now: Date): Refusal | undefined {
  if (isDate(date) && date <= today(timeZone, now)) return undefined;
  return { code: 'bad_date', message: `the date must be a date from ${earliest} to today, written YYYY-MM-DD` };
}

type Fields = CsvRow['fields'];
type Wrong = { column: string; code: string; message: string; value?: string };
type Judged = { line?: OpeningLine; wrong?: Wrong[] };
const no = (column: string, code: string, message: string): Judged => ({ wrong: [{ column, code, message }] });

function foreignRow(fields: Fields, account: Account, side: Side, home: string): Judged {
  const currency = fields.currency;
  if (account.foreignCurrency && currency !== account.foreignCurrency) {
    return no('currency', 'currency', inItsCurrency(account.foreignCurrency));
  }
  const owed = account.role === 'receivable' || account.role === 'payable';
  if (!account.foreignCurrency && !owed && account.role !== 'gateway_clearing') {
    if (!foreignCurrencies.includes(currency)) return no('currency', 'currency', `this account is kept in ${home}`);
    const message = `this account is kept in ${home}: if it holds ${currency}, add it as a ${currency} bank account first`;
    return { wrong: [{ column: 'currency', code: 'foreign_bank_first', message, value: currency }] };
  }
  if (!foreignCurrencies.includes(currency)) {
    return no('currency', 'currency', `the currency is ${foreignCurrencies.join(' or ')}`);
  }
  if (side !== (account.role === 'payable' ? 'credit' : 'debit')) {
    return no(side, 'not-built', 'an opening balance below zero in another currency is not built');
  }
  const amount = parseAmount(fields[side], currency);
  if (amount === undefined) return no(side, 'bad_amount', `an amount is digits with at most the decimals of ${currency}, ${atMost(currency)}`);
  if (!amount) return {};
  const value = parseAmount(fields.home_value ?? '', home);
  if (!value) return no('home_value', 'bad_amount', `the value in ${home} from the old books is needed, above zero`);
  const held: Held = { code: account.code, home: value, ...(owed && { owed }) };
  return { line: { account: account.id, side, amount, currency, held } };
}

function homeRow(fields: Fields, account: Account, home: string): Judged {
  const amounts: { side: Side; amount: bigint }[] = [];
  const wrong: Wrong[] = [];
  for (const side of ['debit', 'credit'] as const) {
    const amount = fields[side] ? parseAmount(fields[side], home) : 0n;
    const message = `an amount is digits with at most the decimals of the currency, ${atMost(home)}`;
    if (amount === undefined) wrong.push({ column: side, code: 'bad_amount', message });
    else if (amount) amounts.push({ side, amount });
  }
  if (amounts.length > 1) return { wrong: [...wrong, ...no('credit', 'both_sides', oneSide).wrong!] };
  if (wrong.length || !amounts.length) return { wrong };
  if (account.foreignCurrency) return no('currency', 'currency', inItsCurrency(account.foreignCurrency));
  if (fields.home_value) return no('home_value', 'bad_amount', 'home_value is for a row in another currency');
  if (account.role === 'fx_clearing') {
    const message = 'the fx_clearing account takes no opening balance: it moves only with money in another currency';
    return no('code', 'account', message);
  }
  return { line: { account: account.id, ...amounts[0]! } };
}

function amountRow(fields: Fields, account: Account, home: string): Judged {
  if (account.role === 'money_held') {
    return no('code', 'not-built', 'money held for customers is brought in customer by customer, which is not built yet');
  }
  if (!fields.currency || fields.currency === home) return homeRow(fields, account, home);
  const sides = (['debit', 'credit'] as const).filter((side) => fields[side] && parseAmount(fields[side], home) !== 0n);
  if (sides.length > 1) return no('credit', 'both_sides', oneSide);
  return sides.length ? foreignRow(fields, account, sides[0]!, home) : {};
}

function judgeRow(fields: Fields, account: Account, home: string): Judged {
  const judged = amountRow(fields, account, home);
  const unused = fields.home_value && parseAmount(fields.home_value, home) !== 0n;
  if (judged.line || judged.wrong?.length || !unused) return judged;
  return no('home_value', 'bad_amount', 'home_value is given on a row with no amount');
}

const pairOf = (account: string, currency: string, owed: boolean) => (owed ? `${account} ${currency}` : currency);

function cleared(lines: OpeningLine[], clearing: string): OpeningLine[] {
  const pairs = new Map<string, { side: Side; currency: string; amount: bigint; home: bigint }>();
  for (const { account, side, currency, amount, held } of lines) {
    if (!currency || !held) continue;
    const key = pairOf(account, currency, !!held.owed);
    const pair = pairs.get(key) ?? { side, currency, amount: 0n, home: 0n };
    pairs.set(key, { ...pair, amount: pair.amount + amount, home: pair.home + held.home });
  }
  return [...pairs.values()].flatMap(({ side, currency, amount, home }): OpeningLine[] => [
    { account: clearing, side: side === 'debit' ? 'credit' : 'debit', amount, currency },
    { account: clearing, side, amount: home },
  ]);
}

export type BookedOpening = { entry?: string; account: string; role: string | null; side: Side; amount: bigint; currency: string };

export function carriedIn<T extends BookedOpening>(lines: T[], home: string) {
  const owed = (role: string | null) => role === 'receivable' || role === 'payable';
  const foreign = lines.filter(({ role, currency }) => role !== 'fx_clearing' && currency !== home);
  const keyOf = ({ entry, account, currency, role }: BookedOpening) => `${entry} ${pairOf(account, currency, owed(role))}`;
  const keys = [...new Set(foreign.map(keyOf))];
  const values = lines.filter(({ role, currency }) => role === 'fx_clearing' && currency === home);
  return foreign.map((line) => ({
    ...line,
    pairHome: values[keys.indexOf(keyOf(line))]!.amount,
  }));
}

export function judgeOpening(rows: CsvRow[], accounts: Account[], currency: string) {
  const problems: Refusal[] = [];
  const lines: OpeningLine[] = [];
  const known = new Map(accounts.map((account) => [account.code, account]));
  const seen = new Set<string>();
  for (const { row, fields } of rows) {
    const bad = (column: string, code: string, message: string) => problems.push({ code, row, column, message });
    const account = known.get(fields.code);
    const perCurrency = ['gateway_clearing', 'receivable', 'payable'].includes(account?.role ?? '');
    const one = perCurrency ? `${fields.code} ${fields.currency || currency}` : fields.code;
    if (seen.has(one)) {
      const value = account && fields.code;
      const message = value ? `the code ${value} is in the file twice` : 'the code is in the file twice';
      problems.push({ code: 'repeated_code', row, column: 'code', message, value });
    }
    else if (!account) bad('code', 'unknown_account', 'no account has this code');
    else if (account.stopped) bad('code', 'account_stopped', notInUse);
    seen.add(one);
    const { line, wrong = [] } = judgeRow(fields, account ?? { id: '', code: fields.code, role: null }, currency);
    for (const one of wrong) problems.push({ ...one, row });
    if (line && account) lines.push(line);
  }
  const clearing = accounts.find(({ role }) => role === 'fx_clearing')?.id;
  if (lines.some((line) => line.currency)) {
    if (!clearing) {
      problems.push(noRole('fx_clearing'));
    } else lines.push(...cleared(lines, clearing));
  }
  return { problems, lines };
}

export function balance(lines: OpeningLine[], balancing: string) {
  const home = lines.filter((line) => !line.currency);
  const total = (side: Side) => home.reduce((sum, line) => (line.side === side ? sum + line.amount : sum), 0n);
  const debits = total('debit');
  const credits = total('credit');
  const difference = debits - credits;
  if (!difference) return { lines, debits, credits, difference };
  const last: OpeningLine =
    difference > 0n
      ? { account: balancing, side: 'credit', amount: difference }
      : { account: balancing, side: 'debit', amount: -difference };
  return { lines: [...lines, last], debits, credits, difference };
}

export async function openingChart(database: Database, tenant: string): Promise<{ books?: Books; accounts: Account[] }> {
  return database.withTenant(tenant, async (client) => ({
    books: (
      await client.query<Books>(
        `SELECT country, home_currency AS currency, time_zone AS "timeZone", ledger_id AS ledger
         FROM books WHERE tenant_id = $1`,
        [tenant],
      )
    ).rows[0],
    accounts: await openingAccounts(client, tenant),
  }));
}

export async function openingAccounts(client: PoolClient, tenant: string): Promise<Account[]> {
  const { rows } = await client.query<Account>(
    `SELECT id, code, role, ${foreignCurrency} AS "foreignCurrency", stopped_at IS NOT NULL AS stopped FROM accounts a WHERE tenant_id = $1`,
    [tenant],
  );
  return rows;
}

export async function planOpening(
  database: Database,
  tenant: string,
  { date, bytes, now, mapping }: { date: string; bytes: Uint8Array; now: Date; mapping?: OpeningMapping },
): Promise<Opening | Refused> {
  if (!isTenant(tenant)) return refused({ code: 'tenant', message: 'the tenant is not a tenant id' });
  const { books, accounts } = await openingChart(database, tenant);
  if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
  const file: Read | Refused = mapping ? openingRows(bytes, mapping, books.currency, openingFile) : readCsv(bytes, openingFile);
  if ('refused' in file) return file;
  const { problems, lines } = judgeOpening(file.rows, accounts, books.currency);
  const dated = judgeDate(date, books.timeZone, now);
  if (dated) problems.unshift(dated);
  if (!problems.length && !lines.length) {
    problems.push({ code: 'nothing_to_book', message: 'the file has no amount to book' });
  }
  if (problems.length) return refused(...problems);
  const clash = await database.withTenant(tenant, async (client) =>
    (await standingOpenings(client, tenant)).length ? undefined : dateProblem(client, tenant, date),
  );
  if (clash) return refused(clash);
  const balancing = accounts.find(({ role }) => role === 'opening_balances')!.id;
  return { date, ...books, ...balance(lines, balancing), ...(mapping && { left: file.left, unused: file.unused }) };
}

export async function lockPostings(client: PoolClient, tenant: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [tenant]);
}

export async function openingDate(client: PoolClient, tenant: string): Promise<string | undefined> {
  const { rows } = await client.query<{ date: string }>(
    `SELECT posting_date::text AS date FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening'
       AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant],
  );
  return rows.at(0)?.date;
}

export async function saveOpening(
  database: Database,
  tenant: string,
  opening: Opening,
  by: Actor,
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const standing = await standingOpenings(client, tenant);
    const first = standing.find(({ added }) => !added);
    if (first) return sameOpening(first, opening);
    if (standing.length) {
      const message = 'an added opening entry stands: reverse it before the opening balances are booked again';
      return refused({ code: 'opening_added', message });
    }
    const unfitting =
      (await foreignBankProblem(client, tenant, opening.lines)) ?? (await dateProblem(client, tenant, opening.date));
    if (unfitting) return refused(unfitting);
    return insertOpening(client, tenant, opening, by);
  });
}

export async function insertOpening(
  client: PoolClient,
  tenant: string,
  opening: Pick<Opening, 'date' | 'currency' | 'lines'>,
  by: Actor,
  added = false,
): Promise<string> {
  const earlier = await client.query<{ last: number }>(
    `SELECT coalesce(max(substring(external_id from '[0-9]+$')::int), 0) AS last FROM postings WHERE tenant_id = $1 AND kind = 'opening' AND (state <> 'refused' OR $3)
       AND starts_with(external_id, $2) = $3`,
    [tenant, addedPrefix, added],
  );
  const id = randomUUID();
  const number = earlier.rows[0].last + 1;
  const { rowCount } = await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', $3, $4)
     ON CONFLICT (tenant_id, external_id) WHERE state <> 'refused' DO NOTHING`,
    [tenant, id, added ? `${addedPrefix}${number}` : openingKey(number), opening.date],
  );
  if (!rowCount) throw new Error('the key of the opening entry is taken');
  for (const [position, { account, side, amount, currency, held }] of opening.lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, position + 1, account, side, String(amount), currency ?? opening.currency],
    );
    if (!held || held.owed) continue;
    await client.query(
      `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, account, currency, opening.date, String(amount), String(held.home)],
    );
  }
  await record(client, { tenant, at: new Date(), by, action: 'opening_submitted', subject: id });
  return id;
}

export async function dateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  return (
    (await bankDateProblem(client, tenant, date)) ??
    (await payRunDateProblem(client, tenant, date)) ??
    (await journalDateProblem(client, tenant, date)) ??
    (await historyProblem(client, tenant, date))
  );
}

async function historyProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ end: string }>(
    `SELECT ends_on::text AS end FROM history_imports
     WHERE tenant_id = $1 AND withdrawn_at IS NULL AND ends_on > $2 ORDER BY ends_on DESC LIMIT 1`,
    [tenant, date],
  );
  if (!rows.length) return undefined;
  const message = `an earlier year is imported up to ${rows[0].end}: withdraw it, or open on or after that day`;
  return { code: 'history_covers', message };
}

async function bankDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    'SELECT min(first_date)::text AS first FROM bank_accounts WHERE tenant_id = $1',
    [tenant],
  );
  const { first } = rows[0];
  if (!first || dayAfter(date) === first) return undefined;
  const message = `a bank account starts on ${first}, so the opening balances are those at the end of the day before`;
  return { code: 'bank_first_date', message };
}

export async function foreignBankProblem(client: PoolClient, tenant: string, lines: OpeningLine[]): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ currency: string }>(
    `SELECT ${foreignCurrency} AS currency FROM accounts a
     WHERE a.tenant_id = $1 AND a.id = ANY($2::uuid[]) AND ${foreignCurrency} IS NOT NULL`,
    [tenant, lines.filter((line) => !line.currency).map(({ account }) => account)],
  );
  const clashing = rows.at(0);
  return clashing && { code: 'currency', message: inItsCurrency(clashing.currency) };
}

async function payRunDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    `SELECT min(posting_date)::text AS first FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'pay_run'
       AND p.state <> 'refused' AND p.posting_date <= $2 AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant, date],
  );
  const { first } = rows[0]!;
  if (!first) return undefined;
  const message = `a pay run paid on ${first} is in the journal, so the opening balances are those of an earlier day`;
  return { code: 'pay_run_date', message };
}

async function journalDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    `SELECT min(posting_date)::text AS first FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'journal'
       AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant],
  );
  const { first } = rows[0];
  if (!first || first > date) return undefined;
  const message = `there is a journal dated ${first}: undo it or date the opening balances before it`;
  return { code: 'journal_before_opening', message };
}

export type Standing = { id: string; date: string; state: string; added: boolean; content: string; held: string[]; reversing: boolean };

export async function standingOpenings(client: PoolClient, tenant: string): Promise<Standing[]> {
  const { rows } = await client.query<Standing>(
    `SELECT p.id, p.posting_date::text AS date, p.state, starts_with(p.external_id, $2) AS added, p.posting_date::text || ' ' ||
       string_agg(concat_ws(' ', l.account_id, l.side, l.amount, l.currency), ' ' ORDER BY l.position) AS content,
       ARRAY(SELECT concat_ws(' ', m.account_id, m.currency, m.home_amount) FROM money_movements m
         WHERE m.tenant_id = p.tenant_id AND m.posting_id = p.id) AS held,
       EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND (r.state IN ('pending', 'conflicted') OR r.refusal LIKE 'ALREADY_REVERSED%')) AS reversing
     FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused' AND NOT EXISTS (
       SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked'
     ) GROUP BY p.tenant_id, p.id ORDER BY p.created_at, p.id`,
    [tenant, addedPrefix],
  );
  return rows;
}

export const reversalPending = () =>
  refused({ code: 'reversal_pending', message: 'the opening entry has a reversal that is not booked: see outbox list' });

export function hasContent(standing: Standing, opening: Opening): boolean {
  const given = opening.lines.map(
    ({ account, side, amount, currency }) => `${account} ${side} ${amount} ${currency ?? opening.currency}`,
  );
  const values = opening.lines.flatMap(({ account, currency, held }) => (held && !held.owed ? [`${account} ${currency} ${held.home}`] : []));
  return standing.content === `${opening.date} ${given.join(' ')}` && standing.held.toSorted().join() === values.toSorted().join();
}

function sameOpening(standing: Standing, opening: Opening): string | Refused {
  if (standing.reversing) return reversalPending();
  if (hasContent(standing, opening)) return standing.id;
  return refused({ code: 'opening_exists', message: 'there is an opening entry with another date or other lines' });
}
