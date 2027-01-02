import type { PoolClient } from 'pg';
import type { AccountType } from '../countries/report.ts';
import type { CodingPlan, TransferSuggestions, WaitingTransfer } from '../../../../libs/api/src/routes.ts';
import { addDays, today } from '../dates.ts';
import type { Database } from '../database/database.ts';
import { share } from '../fx/carried.ts';
import { formatAmount } from '../money.ts';
import { noRole } from '../tax/missing-role.ts';
import { refused, type Refused } from '../refusal.ts';
import { daysApart } from './duplicates.ts';
import type { Account, CodedPart, Part } from './parts.ts';
import { signedAmount } from './statement.ts';

const apartDays = 5;
const listed = 200;
const spoken = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'long', timeZone: 'UTC' });

export type Waiting = {
  posting: string;
  line: string;
  account: string;
  other: string;
  date: string;
  amount: string;
  value?: string | null;
};

type Moving = { account: string; other: string; date: string; amount: bigint };

export type Transfer = {
  named: string;
  to: Account;
  other: string;
  answers?: string;
  moves?: { amount: bigint; value?: bigint };
  shown: NonNullable<CodingPlan['transfer']>;
};

export function fitting(waiting: Waiting[], { account, other, date, amount }: Moving, named?: string): Waiting[] {
  const between = waiting.filter(
    (side) =>
      side.account === other &&
      side.other === account &&
      (named === undefined ? daysApart(side.date, date) <= apartDays : side.line === named.toLowerCase()),
  );
  const whole = between.filter((side) => BigInt(side.amount) === -amount);
  return whole.length ? whole : between.filter((side) => side.value && amount > 0n && BigInt(side.amount) < -amount);
}

export function arriving({ amount, value }: { amount: string; value: string }, arrived: bigint) {
  const left = -BigInt(amount);
  const worth = BigInt(value);
  return { value: share(worth, arrived, left), still: left - arrived };
}

export function answeredBy(waiting: Waiting[], moving: Moving, named?: string): Waiting | Refused | undefined {
  const found = fitting(waiting, moving, named);
  if (named !== undefined && !found.length) {
    return refused({ code: 'no_other_side', message: 'the line named as the other side is not waiting for this one' });
  }
  if (found.length > 1) {
    const asked = found.map(({ date, line }) => {
      const message = `more than one transfer waits for this side, say which: ${date} (${line})`;
      return { code: 'which_side', message, value: line };
    });
    return refused(...asked);
  }
  return found[0];
}

const live = `
  WITH live AS NOT MATERIALIZED (
    SELECT t.posting_id, t.answers_posting_id, t.other_bank_account_id, m.line_id, v.bank_account_id, v.line_date,
      coalesce(-c.foreign_amount, v.amount) AS amount, abs(c.home_amount) AS value
    FROM bank_transfers t
    JOIN bank_matches m ON m.tenant_id = t.tenant_id AND m.posting_id = t.posting_id AND m.released_at IS NULL
    JOIN postings p ON p.tenant_id = t.tenant_id AND p.id = t.posting_id AND p.state NOT IN ('refused', 'conflicted')
    JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
    LEFT JOIN accounts r ON r.tenant_id = t.tenant_id AND r.role = 'transfers'
    LEFT JOIN money_movements c ON c.tenant_id = t.tenant_id AND c.posting_id = t.posting_id AND c.account_id = r.id
    WHERE t.tenant_id = $1)`;

type Sought = { amount?: string; orMore?: boolean; into?: string; before?: string; limit?: number };

async function waitingSides(client: PoolClient, tenant: string, { amount, orMore, into, before, limit }: Sought): Promise<Waiting[]> {
  const { rows } = await client.query<Waiting>(
    `${live}
     SELECT l.posting_id AS posting, l.line_id AS line, l.bank_account_id AS account, l.other_bank_account_id AS other,
       l.line_date::text AS date, (l.amount + a.amount)::text AS amount, (l.value - a.value)::text AS value
     FROM live l
     CROSS JOIN LATERAL (SELECT count(*) AS sides, coalesce(sum(o.amount), 0)::bigint AS amount,
         coalesce(sum(o.value), 0)::bigint AS value
       FROM live o WHERE o.answers_posting_id = l.posting_id) a
     WHERE NOT EXISTS (SELECT FROM live o WHERE o.posting_id = l.answers_posting_id)
       AND ($2::bigint IS NULL OR l.amount = $2 OR $5 AND l.amount < $2)
       AND (a.sides = 0 OR l.value IS NOT NULL AND l.amount < 0 AND l.amount + a.amount < 0)
       AND ($2::bigint IS NULL OR l.amount + a.amount = $2 OR $5 AND l.amount + a.amount < $2)
       AND ($3::date IS NULL OR l.line_date < $3) AND ($6::uuid IS NULL OR l.other_bank_account_id = $6)
     ORDER BY l.line_date, l.line_id LIMIT $4`,
    [tenant, amount, before, limit, orMore ?? false, into],
  );
  return rows;
}

type BankSide = { id: string; code: string; name: string; currency: string };

export async function bankSides(client: PoolClient, tenant: string): Promise<BankSide[]> {
  const { rows } = await client.query<BankSide>(
    `SELECT b.id, a.code, a.name, b.currency
     FROM bank_accounts b JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
     WHERE b.tenant_id = $1 ORDER BY a.code`,
    [tenant],
  );
  return rows;
}

type Movable = {
  line: { date: string; amount: string; currency: string; home: string; account: string };
  parts: Part[];
  accounts: (Account & { code: string })[];
};

export async function transferOf(
  client: PoolClient,
  tenant: string,
  { line, parts, accounts }: Movable,
): Promise<Transfer | Refused | undefined> {
  const banks = new Map(accounts.filter(({ bank }) => bank).map((account) => [account.code, account]));
  const [first, ...rest] = parts;
  const named = parts.find((part): part is CodedPart => part.account !== undefined && banks.has(part.account));
  const problem = (code: string, message: string) => refused({ code, message });
  if (!named) {
    const stray = parts.some((part) => 'other' in part);
    return stray ? problem('bad_parts', 'other goes with a part that names another of your bank accounts') : undefined;
  }
  const foreign = line.currency !== line.home;
  const fees = new Set(accounts.filter((account) => account.type === ('expense' satisfies AccountType)).map(({ code }) => code));
  if (!foreign && (first !== named || rest.length)) return problem('bad_parts', 'money moved to another of your accounts is the whole line');
  if (first !== named || rest.some((part) => part.account === undefined || !fees.has(part.account))) {
    return problem('only_fee', 'the money moved is the first part, and only a bank fee on an expense account may go beside it');
  }
  const sides = await bankSides(client, tenant);
  const other = sides.find(({ code }) => code === named.account)!;
  if (other.id === line.account) return problem('same_account', 'the line is of this account: name the other one');
  if (other.currency !== line.currency) {
    return problem('other_currency', 'the two accounts have different currencies: record it as a conversion');
  }
  const to = accounts.find(({ role }) => role === 'transfers');
  if (!to) return refused(noRole('transfers'));
  const amount = foreign ? signedAmount(named.amount, line.currency) : BigInt(line.amount);
  const net = BigInt(line.amount);
  if (!net) return problem('no_amount', 'a line of zero moved no money, so it takes no coding');
  const lineIn = net > 0n;
  if (!amount) return problem('bad_amount', 'the amount moved is not zero, with no more decimals than the currency has');
  if (amount > 0n !== lineIn) {
    return problem('wrong_way', 'the amount moved goes the same way as the line');
  }
  const moving = { account: line.account, other: other.id, date: line.date, amount };
  const leaving = foreign && amount < 0n;
  if (leaving && named.other !== undefined) {
    return problem('left_first', 'the side that left is coded first: it names no line of the other account');
  }
  const waiting = leaving ? [] : await waitingSides(client, tenant, { amount: String(-amount), orMore: foreign, into: line.account });
  const side = answeredBy(waiting, moving, named.other);
  if (side && 'refused' in side) return side;
  if (foreign && !leaving && !side) {
    const [from, until] = [addDays(line.date, -apartDays), addDays(line.date, apartDays)];
    const day = (date: string) => spoken.format(new Date(date));
    const value = `${line.currency} ${formatAmount(amount, line.currency)} from ${other.code} ${other.name}, between ${day(from)} and ${day(until)}`;
    return refused({ code: 'side_not_coded', message: `code the side that left first: ${value}`, value });
  }
  const part = foreign && side?.value ? arriving({ amount: side.amount, value: side.value }, amount) : undefined;
  return {
    named: named.account,
    to,
    other: other.id,
    ...(side && { answers: side.posting }),
    ...(foreign && { moves: { amount, ...(part && { value: part.value }) } }),
    shown: {
      ...{ code: other.code, name: other.name },
      ...(side && { otherSide: side.date }),
      ...(part?.still && { stillOnTheWay: { amount: String(part.still), currency: line.currency } }),
    },
  };
}

type OtherLine = {
  line: string;
  account: string;
  date: string;
  amount: string;
  coded: boolean;
  code: string | null;
  name: string | null;
  type: string | null;
  spread: number | null;
};

type Across = { accounts: string[]; amounts: string[]; from: string; to: string };

async function linesAcross(client: PoolClient, tenant: string, { accounts, amounts, from, to }: Across): Promise<OtherLine[]> {
  const { rows } = await client.query<OtherLine>(
    `SELECT v.line_id AS line, v.bank_account_id AS account, v.line_date::text AS date, v.amount::text AS amount,
       m.id IS NOT NULL AS coded, e.code, e.name, e.type, e.spread
     FROM bank_line_versions v
     JOIN bank_lines n ON n.tenant_id = v.tenant_id AND n.id = v.line_id AND n.excluded_reason IS NULL AND NOT n.held AND n.removed_at IS NULL AND n.gone_at IS NULL
     LEFT JOIN bank_matches m ON m.tenant_id = v.tenant_id AND m.line_id = v.line_id AND m.released_at IS NULL
     LEFT JOIN LATERAL (
       SELECT a.code, a.name, a.type, (count(*) OVER ())::int AS spread FROM posting_lines l
       JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id AND b.account_id <> a.id
       WHERE l.tenant_id = m.tenant_id AND l.posting_id = m.posting_id
         AND coalesce(a.role, '') NOT IN ('tax', 'tax_pending')
       ORDER BY l.position LIMIT 1) e ON true
     WHERE v.tenant_id = $1 AND v.bank_account_id = ANY($5::uuid[]) AND v.line_date BETWEEN $3 AND $4
       AND v.amount = ANY($2::bigint[])
       AND NOT EXISTS (SELECT FROM bank_line_versions w
         WHERE w.tenant_id = v.tenant_id AND w.line_id = v.line_id AND w.number > v.number)
     ORDER BY v.line_date, v.line_id`,
    [tenant, amounts, from, to, accounts],
  );
  return rows;
}

const near = (lines: OtherLine[], account: string, amount: bigint, date: string) =>
  lines.filter((line) => line.account === account && BigInt(line.amount) === -amount && daysApart(line.date, date) <= apartDays);

export async function suggestionsFor(
  client: PoolClient,
  tenant: string,
  { id, account, date, amount, currency, home }: { id: string; account: string; date: string; amount: string; currency: string; home: string },
): Promise<TransferSuggestions | undefined> {
  const sides = await bankSides(client, tenant);
  const elsewhere = sides.filter((side) => side.id !== account);
  if (!elsewhere.length) return undefined;
  const accounts = elsewhere.map(({ code, name, currency }) => ({ code, name, currency }));
  const others = currency === home ? elsewhere : elsewhere.filter((side) => side.currency === currency);
  const byId = new Map(others.map((side) => [side.id, side]));
  const opposite = String(-BigInt(amount));
  const orMore = currency !== home && BigInt(amount) > 0n;
  const waiting = (await waitingSides(client, tenant, { amount: opposite, orMore, into: account })).flatMap((side) => {
    const from = byId.get(side.account);
    const fits = from && fitting([side], { account, other: from.id, date, amount: BigInt(amount) }).length;
    return fits ? [{ line: side.line, account: from.code, date: side.date }] : [];
  });
  const across = await linesAcross(client, tenant, {
    ...{ accounts: [...byId.keys()], amounts: [opposite] },
    ...{ from: addDays(date, -apartDays), to: addDays(date, apartDays) },
  });
  const coded = others.flatMap((other) =>
    near(across, other.id, BigInt(amount), date)
      .filter((line) => line.line !== id && line.spread === 1 && (line.type === 'expense' || line.type === 'equity'))
      .map((line) => ({ line: line.line, account: other.code, date: line.date, coded: { code: line.code!, name: line.name! } })),
  );
  return { accounts, waiting, coded };
}

type Reach = { account: string; upTo: string };

export function missing(side: Waiting, lines: OtherLine[], reach: Reach[]): WaitingTransfer['missing'] {
  const found = near(lines, side.other, BigInt(side.amount), side.date);
  const open = found.find((line) => !line.coded);
  if (open) return { kind: 'uncoded', line: open.line, date: open.date };
  const coded = found.find((line) => line.code !== null);
  if (coded) return { kind: 'coded', line: coded.line, date: coded.date, coded: { code: coded.code!, name: coded.name! } };
  const upTo = reach.find(({ account }) => account === side.other)?.upTo;
  if (upTo === undefined) return { kind: 'not_taken_in' };
  return upTo < addDays(side.date, apartDays) ? { kind: 'not_taken_in', upTo } : { kind: 'not_found' };
}

export async function waitingTransfers(database: Database, tenant: string, now: Date): Promise<WaitingTransfer[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows: books } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const day = today(books[0]!.zone, now);
    const old = await waitingSides(client, tenant, { before: addDays(day, -apartDays), limit: listed });
    if (!old.length) return [];
    const sides = new Map((await bankSides(client, tenant)).map((side) => [side.id, side]));
    const accounts = [...new Set(old.map(({ other }) => other))];
    const lines = await linesAcross(client, tenant, {
      ...{ accounts, amounts: [...new Set(old.map(({ amount }) => String(-BigInt(amount))))] },
      ...{ from: addDays(old[0]!.date, -apartDays), to: addDays(old.at(-1)!.date, apartDays) },
    });
    const { rows: reach } = await client.query<Reach>(
      `SELECT o.account, v.line_date::text AS "upTo" FROM unnest($2::uuid[]) o (account)
       CROSS JOIN LATERAL (SELECT b.line_date FROM bank_line_versions b
         JOIN bank_lines n ON n.tenant_id = b.tenant_id AND n.id = b.line_id AND n.removed_at IS NULL AND n.gone_at IS NULL
         WHERE b.tenant_id = $1 AND b.bank_account_id = o.account ORDER BY b.line_date DESC LIMIT 1) v`,
      [tenant, accounts],
    );
    const shown = (id: string) => {
      const { code, name } = sides.get(id)!;
      return { code, name };
    };
    return old.map((side) => {
      const amount = BigInt(side.amount);
      const { currency } = sides.get(side.account)!;
      const out = amount < 0n;
      return {
        line: side.line,
        date: side.date,
        amount: { amount: String(out ? -amount : amount), currency },
        from: shown(out ? side.account : side.other),
        to: shown(out ? side.other : side.account),
        other: shown(side.other),
        missing: missing(side, lines, reach),
      };
    });
  });
}
