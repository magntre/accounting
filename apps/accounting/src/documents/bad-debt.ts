import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { BadDebtFields, BadDebtPlan, BadDebtPlanFields } from '../../../../libs/api/src/routes.ts';
import { bookingDay, onFirstOpenDay, type Late } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { notListed, replace } from '../menu/dealt.ts';
import { isOffered } from '../menu/refused.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { share } from '../tax/adjustment.ts';
import { creditsHeld, creditUndone } from './credited.ts';
import { adjust, atCarried, entriesOf, post, shown, standing, takenBack, unvalued, type Creditable, type CreditedLine, type Saved } from './credits.ts';

export type BadDebt = { id: string; date: string; amount: bigint; account: string; reason: string };

type Given = { today: string; openedOn?: string };

export function writable({ paid, lines, dueSinceIssue }: Pick<Creditable, 'paid' | 'lines' | 'dueSinceIssue'>) {
  const bases = lines.map((line) => ({
    gross: line.gross - line.creditedGross - (dueSinceIssue ? 0n : line.dueGross),
    tax: line.tax - line.creditedTax - (dueSinceIssue ? 0n : line.dueTax),
  }));
  const owed = lines.reduce((sum, line) => sum + line.gross - line.creditedGross, -paid);
  const whole = bases.reduce((sum, base) => ({ gross: sum.gross + base.gross, tax: sum.tax + base.tax }), { gross: 0n, tax: 0n });
  const overCredited = bases.some((base, index) => base.gross * lines[index]!.gross < 0n);
  return { bases, whole, overCredited, most: owed < whole.gross ? owed : whole.gross };
}

export function judgeBadDebt(
  { date: writeOffDate, amount, account }: Pick<BadDebt, 'date' | 'amount' | 'account'>,
  { currency, home, date, paid, released, lines, dueSinceIssue }: Creditable,
  { today, openedOn }: Given,
): CreditedLine[] | Refused {
  const no = (code: string, message: string, most?: bigint) =>
    refused({ code, message, ...(most !== undefined && { value: String(most) }) });
  if (writeOffDate < date || writeOffDate > today || (openedOn !== undefined && writeOffDate <= openedOn)) {
    const from = openedOn !== undefined && openedOn >= date ? `after the opening date ${openedOn}` : `not before the invoice date ${date}`;
    return no('write_off_date', `the date of a write-off is ${from}, and not after today`);
  }
  if (unvalued({ currency, home, lines })) {
    return no('not-built', 'writing off a foreign invoice that holds no value in the books\' currency is not built yet');
  }
  if (lines.some((line) => line.pending)) {
    return no('not_booked', 'the books have not booked a payment of this invoice: try again shortly');
  }
  const { bases, whole, overCredited, most } = writable({ paid, lines, dueSinceIssue });
  if (most <= 0n) return no('write_off_amount', 'nothing is owed on this invoice', 0n);
  if (overCredited) {
    return no('not-built', 'writing off an invoice with a line credited for more than was unpaid on it is not built yet');
  }
  if (amount <= 0n || amount > most) {
    return no('write_off_amount', `at most ${formatAmount(most, currency)} can be written off`, most);
  }
  const running = { gross: 0n, tax: 0n };
  const part = (of: bigint) => (of * amount) / whole.gross;
  const credited = bases.flatMap((base, index) => {
    const before = { gross: part(running.gross), tax: part(running.tax) };
    running.gross += base.gross;
    running.tax += base.tax;
    const gross = part(running.gross) - before.gross;
    const tax = part(running.tax) - before.tax;
    return gross || tax ? [{ line: index + 1, account, net: gross - tax, tax, gross, excess: 0n }] : [];
  });
  return currency === home ? credited : atCarried(lines, credited, paid, released);
}

async function addLines(client: PoolClient, tenant: string, id: string, invoice: string, credited: readonly CreditedLine[]) {
  for (const { line, net, tax, gross, home } of credited) {
    const inHome = home ? [home.net, home.tax, home.gross].map(String) : [null, null, null];
    await client.query(
      `INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [tenant, id, invoice, line, String(net), String(tax), String(gross), ...inHome],
    );
  }
}

async function storedWriteOff(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ content: unknown }>(
    `SELECT json_build_array(c.kind, c.document_id, c.credit_date, c.reason,
       (SELECT sum(l.gross)::text FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id),
       (SELECT a.code FROM posting_lines p JOIN accounts a ON a.tenant_id = p.tenant_id AND a.id = p.account_id
        WHERE p.tenant_id = c.tenant_id AND p.posting_id = c.posting_id AND a.type = 'expense' LIMIT 1)) AS content
     FROM credit_notes c WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenant, id],
  );
  return rows[0]?.content;
}

type Asked = Pick<BadDebt, 'date' | 'account'> & { amount?: bigint };

async function judged(client: PoolClient, tenant: string, invoice: string, { date, amount, account }: Asked, now: Date) {
  const held = await standing(client, tenant, invoice, 'invoice');
  if (!held || 'refused' in held) return held;
  const expense = await client.query<{ id: string }>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = $2 AND type = 'expense' AND stopped_at IS NULL`,
    [tenant, account],
  );
  if (!expense.rowCount) {
    return refused({ code: 'write_off_account', message: 'a bad debt is written off to an expense account in use' });
  }
  const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  const given = { today: today(rows[0]!.zone, now), openedOn: await openingDate(client, tenant) };
  const { most } = writable(held);
  const credited = judgeBadDebt({ date, amount: amount ?? most, account: expense.rows[0]!.id }, held, given);
  if ('refused' in credited) return credited;
  const moved = held.dueSinceIssue ? credited.map((line) => takenBack(line, held.currency)) : [];
  return { held, most, credited, moved };
}

export async function planBadDebt(
  database: Database,
  tenant: string,
  invoice: string,
  { date, amount, account }: BadDebtPlanFields,
  { now, ...late }: { now: Date } & Late,
): Promise<BadDebtPlan | Refused | undefined> {
  if (!isUuid(invoice)) return undefined;
  const asked = { date, account, ...(amount !== undefined && { amount: BigInt(amount) }) };
  const planned = (late: Late) => database.withTenant(tenant, async (client) => {
    const found = await judged(client, tenant, invoice, asked, now);
    if (!found) return { plan: undefined };
    if ('refused' in found) return found;
    const { held, most, credited, moved } = found;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, held, { credited, given: [], moved });
    if ('refused' in entries) return entries;
    const { rows } = await client.query<{ id: string; code: string; name: string }>(
      'SELECT id, code, name FROM accounts WHERE tenant_id = $1 AND id = ANY($2)',
      [tenant, entries.map(([id]) => id)],
    );
    const money = (value: bigint, currency = held.currency) => ({ amount: String(value), currency });
    const sum = (of: 'gross' | 'tax') => credited.reduce((total, line) => total + line[of], 0n);
    const claimed = moved.reduce((total, line) => total - line.inHome.tax, 0n);
    const plan: BadDebtPlan = {
      most: money(most),
      entries: entries.map(([id, side, value, currency]) => {
        const { code, name } = rows.find((row) => row.id === id)!;
        return { account: { code, name }, side, amount: money(value, currency) };
      }),
      gross: money(sum('gross')),
      tax: money(sum('tax')),
      gstClaimed: money(claimed, held.home),
    };
    return { plan, booking };
  });
  const done = await onFirstOpenDay(late, planned);
  if ('refused' in done) return done;
  if (!done.plan) return undefined;
  const { plan, booking } = done;
  if (!booking.trueDate) return plan;
  const gstDue = plan.gstClaimed.amount !== '0' ? booking.trueDate : undefined;
  return { ...plan, moved: await movedPlan(database, tenant, booking, true, gstDue) };
}

export function readBadDebtPlan(given: unknown): BadDebtPlanFields | undefined {
  const { date, amount, account } = (given ?? {}) as Partial<Record<keyof BadDebtPlanFields, unknown>>;
  if (typeof date !== 'string' || !isDate(date) || typeof account !== 'string' || !/^\P{Cc}{1,20}$/u.test(account)) return undefined;
  if (amount !== undefined && (typeof amount !== 'string' || !/^[1-9][0-9]{0,14}$/.test(amount))) return undefined;
  return { date, account, ...(amount !== undefined && { amount }) };
}

export function readBadDebt(given: unknown): BadDebt | undefined {
  const { id, reason } = (given ?? {}) as Partial<Record<keyof BadDebtFields, unknown>>;
  const planned = readBadDebtPlan(given);
  if (typeof id !== 'string' || !isUuid(id) || !shown(reason, 500) || planned?.amount === undefined) return undefined;
  return { id, date: planned.date, account: planned.account, reason, amount: BigInt(planned.amount) };
}

export async function writeOffDebt(
  database: Database,
  tenant: string,
  invoice: string,
  { id, date, amount, account, reason }: BadDebt,
  { by, now, replaces, ...late }: { by: Actor; now: Date; replaces?: { posting: string; user: string } } & Late,
): Promise<Saved | Refused | undefined> {
  if (!isUuid(invoice) || !isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const stored = await storedWriteOff(client, tenant, id);
    if (stored !== undefined) {
      if (isDeepStrictEqual(stored, ['bad_debt', invoice, date, reason, String(amount), account])) return 'unchanged';
      return refused({ code: 'write_off_exists', message: 'a write-off with this id is stored with other content' });
    }
    if (replaces && !(await isOffered(client, tenant, replaces.posting))) return notListed();
    const found = await judged(client, tenant, invoice, { date, amount, account }, now);
    if (!found || 'refused' in found) return found;
    const { held, credited, moved } = found;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, held, { credited, given: [], moved });
    if ('refused' in entries) return entries;
    const posting = await post(client, tenant, { id, ...booking }, entries);
    await client.query(
      `INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason, kind)
       VALUES ($1, $2, $3, $4, 'bad debt', $5, $6, 'bad_debt')`,
      [tenant, id, invoice, posting, date, reason],
    );
    await adjust(client, tenant, { document: invoice, posting, date }, { given: [], moved }, 'bad_debt');
    await addLines(client, tenant, id, invoice, credited);
    await record(client, { tenant, at: now, by, action: 'debt_written_off', subject: id });
    if (replaces) await replace(client, tenant, { ...replaces, again: posting, now });
    return 'saved';
  });
}

export type Recovery = { id: string; writeOff: string; date: string; amount: bigint };
export type WrittenOff = { date: string; currency: string; lines: { line: number; account: string; gross: bigint; tax: bigint; home?: { gross: bigint; tax: bigint } }[] };

export function judgeRecovery(
  { date, amount }: Pick<Recovery, 'date' | 'amount'>,
  { date: writtenOn, currency, lines }: WrittenOff,
  { today }: Pick<Given, 'today'>,
): CreditedLine[] | Refused {
  if (date < writtenOn || date > today) {
    const message = `the date of a recovery is not before the write-off date ${writtenOn}, and not after today`;
    return refused({ code: 'recovery_date', message });
  }
  const left = lines.reduce((sum, { gross }) => sum + gross, 0n);
  if (amount <= 0n || amount > left) {
    const message = `at most ${formatAmount(left, currency)} of this write-off is left to recover`;
    return refused({ code: 'recovery_amount', message, value: String(left) });
  }
  const part = (of: bigint) => (of < 0n ? -share(-of, amount, left) : share(of, amount, left));
  const running = { gross: 0n, tax: 0n, homeGross: 0n, homeTax: 0n };
  const taken = (column: keyof typeof running, held: bigint) => {
    const before = part(running[column]);
    running[column] += held;
    return before - part(running[column]);
  };
  const recovering = lines.map(({ line, account, gross: held, tax: heldTax, home }) => {
    const [gross, tax] = [taken('gross', held), taken('tax', heldTax)];
    const [homeGross, homeTax] = [taken('homeGross', home?.gross ?? 0n), taken('homeTax', home?.tax ?? 0n)];
    const inHome = home && { home: { net: homeGross - homeTax, tax: homeTax, gross: homeGross } };
    return { line, account, net: gross - tax, tax, gross, excess: 0n, ...inHome };
  });
  return carryingDropped(recovering);
}

function carryingDropped(all: CreditedLine[]) {
  const kept = all.filter(({ gross, tax }) => gross || tax);
  const { home, ...last } = kept.at(-1)!;
  if (!home) return kept;
  const dropped = all.filter(({ gross, tax }) => !gross && !tax);
  const over = (column: 'net' | 'tax' | 'gross') => dropped.reduce((sum, line) => sum + line.home![column], home[column]);
  return [...kept.slice(0, -1), { ...last, home: { net: over('net'), tax: over('tax'), gross: over('gross') } }];
}

async function writtenOff(client: PoolClient, tenant: string, invoice: string, id: string) {
  const { rows } = await client.query<{ date: string; booked: boolean; account: string }>(
    `SELECT c.credit_date::text AS date, p.state = 'booked' AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'pending') AS booked,
       (SELECT x.account_id FROM posting_lines x JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
        WHERE x.tenant_id = c.tenant_id AND x.posting_id = c.posting_id AND a.type = 'expense' LIMIT 1) AS account
     FROM credit_notes c JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id AND p.state <> 'refused' AND NOT ${creditUndone('p')}
     WHERE c.tenant_id = $1 AND c.document_id = $2 AND c.id = $3 AND c.kind = 'bad_debt'`,
    [tenant, invoice, id],
  );
  if (!rows[0]) return undefined;
  const { date, booked, account } = rows[0];
  const lines = await client.query<{ line: number; gross: string; tax: string; homeGross: string | null; homeTax: string | null }>(
    `SELECT h.position AS line, sum(h.gross)::text AS gross, sum(h.tax)::text AS tax,
       sum(h.home_gross)::text AS "homeGross", sum(h.home_tax)::text AS "homeTax"
     FROM (${creditsHeld}) h JOIN credit_notes n ON n.tenant_id = h.tenant_id AND n.id = h.id
     WHERE n.tenant_id = $1 AND n.document_id = $3 AND h.document_id = $3 AND (n.id = $2 OR n.recovers = $2)
     GROUP BY h.position ORDER BY h.position`,
    [tenant, id, invoice],
  );
  return {
    date,
    booked,
    lines: lines.rows.map(({ line, gross, tax, homeGross, homeTax }) => ({
      line,
      account,
      gross: BigInt(gross),
      tax: BigInt(tax),
      ...(homeGross !== null && { home: { gross: BigInt(homeGross), tax: BigInt(homeTax!) } }),
    })),
  };
}

async function storedRecovery(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ content: unknown }>(
    `SELECT json_build_array(c.kind, c.document_id, c.recovers, c.credit_date,
       (SELECT (-sum(l.gross))::text FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id)) AS content
     FROM credit_notes c WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenant, id],
  );
  return rows[0]?.content;
}

export async function recoverDebt(
  database: Database,
  tenant: string,
  invoice: string,
  { id, writeOff, date, amount }: Recovery,
  { by, now, replaces, ...late }: { by: Actor; now: Date; replaces?: { posting: string; user: string } } & Late,
): Promise<Saved | Refused | undefined> {
  if (!isUuid(invoice) || !isUuid(id) || !isUuid(writeOff)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const stored = await storedRecovery(client, tenant, id);
    if (stored !== undefined) {
      if (isDeepStrictEqual(stored, ['recovery', invoice, writeOff, date, String(amount)])) return 'unchanged';
      return refused({ code: 'recovery_exists', message: 'a recovery with this id is stored with other content' });
    }
    if (replaces && !(await isOffered(client, tenant, replaces.posting))) return notListed();
    const held = await standing(client, tenant, invoice, 'invoice');
    if (!held || 'refused' in held) return held;
    const written = await writtenOff(client, tenant, invoice, writeOff);
    if (!written) return undefined;
    if (!written.booked) return refused({ code: 'not_booked', message: 'the books have not booked this write-off: try again shortly' });
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const credited = judgeRecovery({ date, amount }, { ...written, currency: held.currency }, { today: today(rows[0]!.zone, now) });
    if ('refused' in credited) return credited;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const moved = held.dueSinceIssue ? credited.map((line) => takenBack(line, held.currency)) : [];
    const entries = await entriesOf(client, tenant, held, { credited, given: [], moved });
    if ('refused' in entries) return entries;
    const posting = await post(client, tenant, { id, ...booking }, entries);
    await client.query(
      `INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason, kind, recovers)
       VALUES ($1, $2, $3, $4, 'bad debt recovered', $5, 'bad debt recovered', 'recovery', $6)`,
      [tenant, id, invoice, posting, date, writeOff],
    );
    await adjust(client, tenant, { document: invoice, posting, date }, { given: [], moved }, 'recovery');
    await addLines(client, tenant, id, invoice, credited);
    await record(client, { tenant, at: now, by, action: 'debt_recovered', subject: id });
    if (replaces) await replace(client, tenant, { ...replaces, again: posting, now });
    return 'saved';
  });
}
