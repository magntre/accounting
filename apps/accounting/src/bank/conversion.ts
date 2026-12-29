import { hash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { released } from '../fx/carried.ts';
import { heldIn } from '../fx/movements.ts';
import { toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { daysApart } from './duplicates.ts';
import { accountsOf, bankKey, codableLine, rateColumns, type By, type Line, type Rated, type Saved } from './coding.ts';
import { lockBankAccount } from './lines.ts';
import { entryPart, type EntryPart } from './parts.ts';

export const apartDays = 5;

type Side = { account: string; currency: string; amount: bigint };
type Moved = { account: string; currency: string; foreign: bigint; home: bigint; rate?: Rated };
export type Exchange = {
  home: string;
  sold: Side;
  bought: Side;
  released?: bigint;
  rated?: { value: bigint; rate: Rated };
  clearing: string;
  result?: string;
};
type Exchanged = { lines: Required<EntryPart>[]; movements: Moved[] };
export type Conversion = Exchanged &
  { date: string; booked: string; result: boolean; codes: Map<string, string>; names: Map<string, string>; rate: Rated | null; out: Line; in: Line };
export type Pair = { out: string; in: string };
export type Terms = { maxAgeDays: number; apart?: boolean; late?: Late };

export function exchange({ home, sold, bought, released, rated, clearing, result }: Exchange): Exchanged | Refused {
  const carried = sold.currency === home ? sold.amount : released!;
  const value = bought.currency === home ? bought.amount : sold.currency === home ? sold.amount : rated!.value;
  const difference = carried - value;
  if (difference && !result) {
    return refused(noRole('fx_result'));
  }
  const lines: Required<EntryPart>[] = [];
  const movements: Moved[] = [];
  const post = (currency: string, account: string, signed: bigint) =>
    lines.push(...entryPart(account, signed, 'debit').map((part) => ({ ...part, currency })));
  for (const [side, sign, worth] of [
    [sold, -1n, carried],
    [bought, 1n, value],
  ] as const) {
    const { account, currency, amount } = side;
    post(currency, account, sign * amount);
    if (currency === home) continue;
    post(currency, clearing, -sign * amount);
    post(home, clearing, sign * worth);
    movements.push({ account, currency, foreign: sign * amount, home: sign * worth, rate: sign > 0n ? rated?.rate : undefined });
  }
  post(home, result!, difference);
  return { lines, movements };
}

export function pairProblem(out: Line, into: Line, apart = false): Refused | undefined {
  const problem = (code: string, message: string) => refused({ code, message });
  if (BigInt(out.amount) >= 0n || BigInt(into.amount) <= 0n) {
    return problem('direction', 'the line given with --line is money that went out, the one given with --with money that came in');
  }
  if (out.account === into.account) return problem('same_account', 'the two lines are of one account');
  if (out.currency === into.currency) {
    return problem('same_currency', 'the two accounts have one currency: code each line to the other account');
  }
  if (!apart && daysApart(out.date, into.date) > apartDays) {
    return problem('apart', `the lines are more than ${apartDays} days apart: if they are one conversion, run this again with --apart`);
  }
}

async function plan(client: PoolClient, tenant: string, pair: Pair, { maxAgeDays, apart, late = {} }: Terms): Promise<Conversion | Refused> {
  const out = await codableLine(client, tenant, pair.out);
  if ('refused' in out) return out;
  const into = await codableLine(client, tenant, pair.in);
  if ('refused' in into) return into;
  const problem = pairProblem(out, into, apart);
  if (problem) return problem;
  const accounts = await accountsOf(client, tenant);
  const holding = (role: string) => accounts.find((account) => account.role === role)?.id;
  const clearing = holding('fx_clearing');
  if (!clearing) return refused(noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')));
  const { home } = out;
  const date = out.date > into.date ? out.date : into.date;
  const booking = bookingDay(date, late);
  if ('refused' in booking) return booking;
  const sold = { account: out.bank, currency: out.currency, amount: -BigInt(out.amount) };
  const bought = { account: into.bank, currency: into.currency, amount: BigInt(into.amount) };
  let rated: Exchange['rated'];
  if (sold.currency !== home && bought.currency !== home) {
    const rate = await rateOn(client, tenant, bought.currency, date, maxAgeDays);
    if ('refused' in rate) return rate;
    const value = toHome({ minor: bought.amount, currency: bought.currency }, rate, home)?.minor;
    if (value === undefined) return refused({ code: 'too_large', message: 'the home value of the amount is too large' });
    const { quoted, quote, date: ratedOn, source } = rate;
    rated = { value, rate: { quoted, quote, date: ratedOn, source } };
  }
  let given: bigint | undefined;
  if (sold.currency !== home) {
    const { balances, waiting } = await heldIn(client, tenant, { account: sold.account, currency: sold.currency, date: booking.date });
    if (waiting) {
      const message = 'the ledger has not taken money that came into the account by this date: send it with outbox deliver first';
      return refused({ code: 'unsettled', message });
    }
    const held = released(balances, sold.amount);
    if (held === 'overdrawn') {
      const message = `the account does not hold this much ${sold.currency} from ${booking.date} on: code the money that came in first`;
      return refused({ code: 'overdrawn', message });
    }
    given = held;
  }
  const exchanged = exchange({ home, sold, bought, released: given, rated, clearing, result: holding('fx_result') });
  if ('refused' in exchanged) return exchanged;
  const codes = new Map(accounts.map((account) => [account.id, account.code]));
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const result = exchanged.lines.some(({ account }) => account === holding('fx_result'));
  return { ...exchanged, date, booked: booking.date, result, codes, names, rate: rated?.rate ?? null, out, in: into };
}

const bothIds = ({ out, in: into }: Pair) => isUuid(out) && isUuid(into);
const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });

export async function planConversion(database: Database, tenant: string, pair: Pair, terms: Terms): Promise<Conversion | Refused> {
  if (!bothIds(pair)) return unknown;
  return database.withTenant(tenant, (client) => plan(client, tenant, pair, terms));
}

export function conversionDigest({ out, in: into }: Pair, { date, booked, lines, codes, names, rate, out: sold, in: bought }: Conversion): string {
  const shown = lines.map(({ account, side, amount, currency }) => [codes.get(account), names.get(account), side, String(amount), currency]);
  const digested = [out.toLowerCase(), into.toLowerCase(), sold.version, bought.version, date, booked, rate, shown];
  return hash('sha256', JSON.stringify(digested), 'base64url');
}

export const proposedConversion: typeof conversionDigest = (pair, planned) => conversionDigest(pair, { ...planned, booked: planned.date });

export async function saveConversion(
  database: Database,
  tenant: string,
  pair: Pair,
  { by, now, seen, within, digest = conversionDigest, ...terms }: Pick<By, 'by' | 'now' | 'seen' | 'within'> & Terms & { digest?: typeof conversionDigest },
): Promise<Saved | Refused> {
  if (!bothIds(pair)) return unknown;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const booked = await within?.(client);
    if (booked && 'refused' in booked) return booked;
    const { rows } = await client.query<{ account: string }>(
      `SELECT DISTINCT bank_account_id AS account FROM bank_lines WHERE tenant_id = $1 AND id = ANY($2::uuid[])
       ORDER BY account`,
      [tenant, [pair.out, pair.in]],
    );
    for (const { account } of rows) await lockBankAccount(client, tenant, account);
    const planned = await plan(client, tenant, pair, terms);
    if ('refused' in planned) return planned;
    if (seen !== undefined && seen !== digest(pair, planned)) {
      return refused({ code: 'plan_changed', message: 'the conversion would no longer book what was shown: plan it again' });
    }
    const saved = await savePosting(client, tenant, pair.out, planned);
    for (const [leg, line, { version }] of [
      [1, pair.out, planned.out],
      [2, pair.in, planned.in],
    ] as const) {
      await client.query(
        'INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id, leg) VALUES ($1, $2, $3, $4, $5, $6)',
        [tenant, randomUUID(), line, version, saved.id, leg],
      );
      await record(client, { tenant, at: now, by, action: 'coded', subject: line });
    }
    await booked?.(saved.id);
    return saved;
  });
}

async function savePosting(client: PoolClient, tenant: string, line: string, { date, booked, lines, movements }: Conversion): Promise<Saved> {
  const earlier = await client.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM bank_matches WHERE tenant_id = $1 AND line_id = $2',
    [tenant, line],
  );
  const id = randomUUID();
  const key = bankKey(line, earlier.rows[0].count + 1);
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'bank', $3, $4, $5)`,
    [tenant, id, key, booked, booked === date ? null : date],
  );
  for (const [position, { account, side, amount, currency }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, position + 1, account, side, String(amount), currency],
    );
  }
  for (const { account, currency, foreign, home, rate } of movements) {
    await client.query(
      `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount,
         rate_quoted, rate_quote, rate_date, rate_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ...[tenant, id, account, currency, booked, String(foreign), String(home)],
        ...rateColumns({ valued: rate && { rate, carried: home, bank: account } }),
      ],
    );
  }
  return { id, key };
}
