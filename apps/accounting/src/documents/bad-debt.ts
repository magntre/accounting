import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { notListed, replace } from '../menu/dealt.ts';
import { isOffered } from '../menu/refused.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { adjust, entriesOf, post, standing, takenBack, type Creditable, type CreditedLine, type Saved } from './credits.ts';

export type BadDebt = { id: string; date: string; amount: bigint; account: string; reason: string };

type Given = { today: string; openedOn?: string };

export function judgeBadDebt(
  { date: writeOffDate, amount, account }: Pick<BadDebt, 'date' | 'amount' | 'account'>,
  { currency, home, date, paid, lines, dueSinceIssue }: Creditable,
  { today, openedOn }: Given,
): CreditedLine[] | Refused {
  const no = (code: string, message: string, most?: bigint) =>
    refused({ code, message, ...(most !== undefined && { value: String(most) }) });
  if (writeOffDate < date || writeOffDate > today || (openedOn !== undefined && writeOffDate <= openedOn)) {
    const from = openedOn !== undefined && openedOn >= date ? `after the opening date ${openedOn}` : `not before the invoice date ${date}`;
    return no('write_off_date', `the date of a write-off is ${from}, and not after today`);
  }
  if (currency !== home) return no('not-built', 'writing off a foreign invoice is not built yet');
  if (lines.some((line) => line.pending)) {
    return no('not_booked', 'the books have not booked a payment of this invoice: try again shortly');
  }
  const bases = lines.map((line) => ({
    gross: line.gross - line.creditedGross - (dueSinceIssue ? 0n : line.dueGross),
    tax: line.tax - line.creditedTax - (dueSinceIssue ? 0n : line.dueTax),
  }));
  const owed = lines.reduce((sum, line) => sum + line.gross - line.creditedGross, -paid);
  const whole = bases.reduce((sum, base) => ({ gross: sum.gross + base.gross, tax: sum.tax + base.tax }), { gross: 0n, tax: 0n });
  const most = owed < whole.gross ? owed : whole.gross;
  if (most <= 0n) return no('write_off_amount', 'nothing is owed on this invoice', 0n);
  if (amount <= 0n || amount > most) {
    return no('write_off_amount', `at most ${formatAmount(most, currency)} can be written off`, most);
  }
  const running = { gross: 0n, tax: 0n };
  const part = (of: bigint) => (of * amount) / whole.gross;
  return bases.flatMap((base, index) => {
    const before = { gross: part(running.gross), tax: part(running.tax) };
    running.gross += base.gross;
    running.tax += base.tax;
    const gross = part(running.gross) - before.gross;
    const tax = part(running.tax) - before.tax;
    return gross || tax ? [{ line: index + 1, account, net: gross - tax, tax, gross, excess: 0n }] : [];
  });
}

async function storedWriteOff(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ content: unknown }>(
    `SELECT json_build_array(c.kind, c.document_id, c.credit_date, c.reason,
       (SELECT sum(l.gross)::text FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id),
       (SELECT p.account_id FROM posting_lines p JOIN accounts a ON a.tenant_id = p.tenant_id AND a.id = p.account_id
        WHERE p.tenant_id = c.tenant_id AND p.posting_id = c.posting_id AND a.type = 'expense' LIMIT 1)) AS content
     FROM credit_notes c WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenant, id],
  );
  return rows[0]?.content;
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
    await lockPostings(client, tenant);
    const stored = await storedWriteOff(client, tenant, id);
    if (stored !== undefined) {
      if (isDeepStrictEqual(stored, ['bad_debt', invoice, date, reason, String(amount), account])) return 'unchanged';
      return refused({ code: 'write_off_exists', message: 'a write-off with this id is stored with other content' });
    }
    if (replaces && !(await isOffered(client, tenant, replaces.posting))) return notListed();
    const held = await standing(client, tenant, invoice, 'invoice');
    if (!held || 'refused' in held) return held;
    const expense = await client.query(
      `SELECT FROM accounts WHERE tenant_id = $1 AND id = $2 AND type = 'expense' AND stopped_at IS NULL`,
      [tenant, account],
    );
    if (!expense.rowCount) {
      return refused({ code: 'write_off_account', message: 'a bad debt is written off to an expense account in use' });
    }
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const given = { today: today(rows[0]!.zone, now), openedOn: await openingDate(client, tenant) };
    const credited = judgeBadDebt({ date, amount, account }, held, given);
    if ('refused' in credited) return credited;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const moved = held.dueSinceIssue ? credited.map((line) => takenBack(line, held.currency)) : [];
    const entries = await entriesOf(client, tenant, held, { credited, given: [], moved });
    if ('refused' in entries) return entries;
    const posting = await post(client, tenant, { id, ...booking }, entries);
    await client.query(
      `INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason, kind)
       VALUES ($1, $2, $3, $4, 'bad debt', $5, $6, 'bad_debt')`,
      [tenant, id, invoice, posting, date, reason],
    );
    await adjust(client, tenant, { document: invoice, posting, date }, { given: [], moved }, 'bad_debt');
    for (const { line, net, tax, gross } of credited) {
      await client.query(
        `INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, invoice, line, String(net), String(tax), String(gross)],
      );
    }
    await record(client, { tenant, at: now, by, action: 'debt_written_off', subject: id });
    if (replaces) await replace(client, tenant, { ...replaces, again: posting, now });
    return 'saved';
  });
}
