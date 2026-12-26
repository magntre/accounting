import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CreditNoteFields, CreditPlan, CreditPlanFields } from '../../../../libs/api/src/routes.ts';
import { bookingDay, onFirstOpenDay, type Booking, type Late } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { billKey } from '../invoices/booking.ts';
import { claimedTax } from '../tax/adjustment.ts';
import { writeOffStands } from '../tax/written-off.ts';
import { record, type Actor } from '../users/events.ts';
import { creditsHeld } from './credited.ts';

export type CreditableLine = { account: string; code: string; tax: bigint; gross: bigint; creditedTax: bigint; creditedGross: bigint; dueGross: bigint; dueTax: bigint; claimable: boolean; pending: boolean };
export type Credited = 'invoice' | 'bill';
export type Creditable = { of: Credited; currency: string; home: string; date: string; paid: bigint; lines: CreditableLine[] };
export type CreditedLine = { line: number; account: string; net: bigint; tax: bigint; gross: bigint; excess: bigint };

type Given = { date: string; openedOn?: string; today: string };

const total = (amounts: bigint[]) => amounts.reduce((sum, amount) => sum + amount, 0n);
const share = (part: bigint, of: bigint, whole: bigint) => (2n * part * of + whole) / (2n * whole);

export function judgeCredit(
  wanted: { line: number; gross: bigint }[],
  { of, currency, home, date, paid, lines }: Creditable,
  { date: creditDate, openedOn, today }: Given,
): CreditedLine[] | Refused {
  const no = (code: string, message: string, line?: number, most?: bigint) =>
    refused({ code, message, ...(line && { row: line }), ...(most !== undefined && { value: String(most) }) });
  if (currency !== home) return no('not-built', 'a credit note in a foreign currency is not built yet');
  if (creditDate < date || creditDate > today || (openedOn !== undefined && creditDate <= openedOn)) {
    const from = openedOn !== undefined && openedOn >= date ? `after the opening date ${openedOn}` : `not before the ${of} date ${date}`;
    return no('credit_date', `the date of a credit note is ${from}, and not after today`);
  }
  const seen = new Set<number>();
  const twice = wanted.find(({ line }) => seen.size === seen.add(line).size);
  if (!wanted.length || twice) {
    return no('credit_lines', 'name each credited line once, with its amount', twice?.line);
  }
  const owing = total(lines.map((each) => each.gross - each.creditedGross)) - paid;
  const open = owing > 0n ? owing : 0n;
  const credited: CreditedLine[] = [];
  let paidMoney = false;
  for (const { line, gross } of wanted) {
    const held = lines[line - 1];
    if (!held) return no('credit_lines', `the ${of} has no line ${line}`, line);
    const holds = held.gross - held.creditedGross;
    const unpaid = holds - held.dueGross;
    const most = holds > 0n ? holds : 0n;
    if (gross <= 0n || gross > most) {
      return no('credit_amount', `line ${line} takes a credit of at most ${formatAmount(most, currency)}`, line, most);
    }
    const tax =
      gross <= unpaid
        ? share(held.tax - held.creditedTax - held.dueTax, gross, unpaid)
        : share(held.tax - held.creditedTax, gross, holds);
    const claimed = held.dueTax - (held.tax - held.creditedTax - tax);
    const excess = of === 'bill' && claimed > 0n ? claimed : 0n;
    if (of === 'bill' && gross > unpaid) {
      paidMoney = true;
      if (held.tax && !held.claimable) {
        const message = `line ${line} has tax that cannot be claimed yet or is written off: crediting money paid on it is not built yet`;
        return no('not-built', message, line);
      }
    }
    if (excess && held.pending) {
      return no('not_booked', `the books have not booked a payment of line ${line}: try again shortly`, line);
    }
    credited.push({ line, account: held.account, net: gross - tax, tax, gross, excess });
  }
  const taken = total(credited.map(({ gross }) => gross));
  if (of === 'bill' && (paidMoney || taken > open) && stillToFallDue(lines, credited, paid)) {
    return no('not-built', 'a credit of money paid on a bill that still owes money is not built yet');
  }
  if (miscounts(of, lines, credited, paid)) {
    const kept = of === 'bill' ? 'purchases' : 'sales';
    const message = `a credit that leaves nothing owed on this ${of}, with other ${kept} or tax due than it keeps, is not built yet`;
    return no('not-built', message);
  }
  return credited;
}

const owingAfter = (lines: readonly CreditableLine[], credited: readonly CreditedLine[], paid: bigint) =>
  total(lines.map((held) => held.gross - held.creditedGross)) - total(credited.map(({ gross }) => gross)) - paid;

function stillToFallDue(lines: readonly CreditableLine[], credited: readonly CreditedLine[], paid: bigint): boolean {
  if (owingAfter(lines, credited, paid) <= 0n) return false;
  return lines.some((held, index) => {
    const taken = credited.find(({ line }) => line === index + 1);
    return held.gross - held.creditedGross - (taken?.gross ?? 0n) !== held.dueGross;
  });
}

function miscounts(of: Credited, lines: readonly CreditableLine[], credited: readonly CreditedLine[], paid: bigint): boolean {
  const owing = owingAfter(lines, credited, paid);
  if (of === 'invoice' ? owing !== 0n : owing > 0n) return false;
  const uncounted = new Map<string, { gross: bigint; tax: bigint }>();
  for (const [index, held] of lines.entries()) {
    if (!held.code) continue;
    const taken = credited.find(({ line }) => line === index + 1);
    const sum = uncounted.get(held.code) ?? { gross: 0n, tax: 0n };
    uncounted.set(held.code, {
      gross: sum.gross + held.gross - held.creditedGross - (taken?.gross ?? 0n) - held.dueGross,
      tax: sum.tax + held.tax - held.creditedTax - (taken?.tax ?? 0n) - held.dueTax + (taken?.excess ?? 0n),
    });
  }
  return [...uncounted.values()].some(({ gross, tax }) => tax !== 0n || (owing === 0n ? gross !== 0n : gross > 0n));
}

export function creditable({ currency, home, lines }: Creditable): boolean {
  return currency === home && lines.some((held) => held.gross > held.creditedGross);
}

export const owedBack = ({ of, currency, home, paid, lines }: Creditable) =>
  of === 'invoice' && currency === home && paid > total(lines.map((held) => held.gross - held.creditedGross));

export type Saved = 'saved' | 'unchanged';

const shown = (value: unknown, longest: number): value is string =>
  typeof value === 'string' && new RegExp(`^\\P{Cc}{1,${longest}}$`, 'u').test(value);

export function readCreditPlan(given: unknown): CreditPlanFields | undefined {
  const { date, lines } = (given ?? {}) as Partial<Record<keyof CreditPlanFields, unknown>>;
  if (typeof date !== 'string' || !isDate(date) || !Array.isArray(lines) || lines.length > 1000) return undefined;
  const read = (lines as Partial<Record<'line' | 'gross', unknown>>[]).map((each) => {
    const { line, gross } = each ?? {};
    const fits = Number.isInteger(line) && (line as number) > 0 && typeof gross === 'string' && /^[1-9][0-9]{0,14}$/.test(gross);
    return fits ? { line: line as number, gross: gross as string } : undefined;
  });
  return read.every((line) => line !== undefined) ? { date, lines: read } : undefined;
}

export function readCredit(given: unknown): CreditNoteFields | undefined {
  const { id, number, reason } = (given ?? {}) as Partial<Record<keyof CreditNoteFields, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || !shown(number, 50) || !shown(reason, 500)) return undefined;
  const planned = readCreditPlan(given);
  return planned && { id, number, date: planned.date, reason, lines: planned.lines };
}

export async function standing(client: PoolClient, tenant: string, document: string, of: Credited): Promise<Creditable | Refused | undefined> {
  const { rows } = await client.query<Record<'currency' | 'home' | 'date' | 'paid', string> & Record<'openItem' | 'unbooked', boolean>>(
    `SELECT d.currency, b.home_currency AS home, d.document_date::text AS date,
       d.kind = 'bill' AND NOT EXISTS (SELECT FROM bill_drafts a
         WHERE a.tenant_id = d.tenant_id AND a.id = d.id AND a.approved_at IS NOT NULL) AS "openItem",
       d.kind = 'bill' AND NOT EXISTS (SELECT FROM postings k
         WHERE k.tenant_id = d.tenant_id AND k.external_id = $4 AND k.state IN ('pending', 'booked')) AS unbooked,
       ((SELECT coalesce(sum(a.amount), 0) FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)
        + (SELECT coalesce(sum(i.amount), 0) FROM invoice_payments i
          WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND NOT EXISTS (SELECT FROM postings p
            WHERE p.tenant_id = i.tenant_id AND p.id = i.posting_id AND p.state = 'refused')
          AND NOT EXISTS (SELECT FROM postings r
            WHERE r.tenant_id = i.tenant_id AND r.reverses_posting_id = i.posting_id AND r.state = 'booked')))::text AS paid
     FROM documents d JOIN books b ON b.tenant_id = d.tenant_id
     WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = $3 AND d.removed_at IS NULL`,
    [tenant, document, of, billKey(document)],
  );
  if (!rows.length) return undefined;
  if (rows[0]!.openItem) return refused({ code: 'open_item', message: 'a credit note is taken only on a bill approved here' });
  if (rows[0]!.unbooked) return refused({ code: 'not_booked', message: 'the books do not hold this bill: see how its booking stands' });
  const lines = await client.query<Record<'account' | 'code' | 'tax' | 'gross' | 'creditedTax' | 'creditedGross' | 'dueGross' | 'dueTax', string> & { claimable: boolean; pending: boolean }>(
    `SELECT l.account_id AS account, coalesce((SELECT min(t.code) FROM tax_rows t WHERE t.tenant_id = l.tenant_id
         AND t.document_id = l.document_id AND t.position = l.position), '') AS code, l.tax::text, l.gross::text, coalesce(c.tax, 0)::text AS "creditedTax",
       coalesce(c.gross, 0)::text AS "creditedGross", coalesce(u.gross, 0)::text AS "dueGross",
       coalesce(u.tax, 0)::text AS "dueTax", coalesce(u.pending, false) AS pending, NOT EXISTS (SELECT FROM tax_rows t
         LEFT JOIN supply_information s ON s.tenant_id = t.tenant_id AND s.document_id = t.document_id
         WHERE t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
           AND (t.supply_info <> 'held' AND s.held_on IS NULL
             OR EXISTS (SELECT FROM tax_dues g WHERE g.tenant_id = t.tenant_id AND g.tax_row_id = t.id
               AND ${writeOffStands('g')}))) AS claimable
     FROM document_lines l
     LEFT JOIN LATERAL (SELECT sum(c.tax) AS tax, sum(c.gross) AS gross FROM (${creditsHeld}) c
       WHERE c.tenant_id = l.tenant_id AND c.document_id = l.document_id AND c.position = l.position) c ON true
     LEFT JOIN LATERAL (SELECT sum(x.gross) FILTER (WHERE x.kind = 'ordinary') AS gross, sum(${claimedTax('x')}) AS tax,
         bool_or(EXISTS (SELECT FROM postings q WHERE q.tenant_id = x.tenant_id AND q.id = x.posting_id AND q.state <> 'booked')) AS pending
       FROM tax_rows t
       JOIN tax_dues x ON x.tenant_id = t.tenant_id AND x.tax_row_id = t.id
       WHERE t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
         AND NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = x.tenant_id AND p.id = x.posting_id
           AND (p.state = 'refused' AND p.kind IN ('payment', 'bank', 'paid_other', 'reversal', 'refund', 'credit')
             OR p.state = 'conflicted' AND p.kind = 'reversal'))) u ON true
     WHERE l.tenant_id = $1 AND l.document_id = $2 ORDER BY l.position`,
    [tenant, document],
  );
  const { currency, home, date, paid } = rows[0]!;
  return {
    of,
    currency,
    home,
    date,
    paid: BigInt(paid),
    lines: lines.rows.map((line) => ({
      account: line.account,
      code: line.code,
      tax: BigInt(line.tax),
      gross: BigInt(line.gross),
      creditedTax: BigInt(line.creditedTax),
      creditedGross: BigInt(line.creditedGross),
      dueGross: BigInt(line.dueGross),
      dueTax: BigInt(line.dueTax),
      claimable: line.claimable,
      pending: line.pending,
    })),
  };
}

async function contentOf(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ content: unknown }>(
    `SELECT json_build_array(c.document_id, c.number, c.credit_date, c.reason,
       (SELECT json_agg(json_build_array(l.position, l.gross::text) ORDER BY l.position)
        FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id)) AS content
     FROM credit_notes c WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenant, id],
  );
  return rows[0]?.content;
}

const ordered = (lines: CreditNoteFields['lines']) =>
  lines.map(({ line, gross }) => ({ line, gross: BigInt(gross) })).toSorted((a, b) => a.line - b.line);

const packed = (column: string) => `lower(regexp_replace(${column}, '\\s', '', 'g'))`;

async function numbered(client: PoolClient, tenant: string, of: Credited, document: string, number: string): Promise<boolean> {
  const same =
    of === 'invoice'
      ? 'c.number = $2'
      : `${packed('c.number')} = ${packed('$2::text')} AND d.contact_id = mine.contact_id`;
  const { rowCount } = await client.query(
    `SELECT FROM (${creditsHeld}) c
     JOIN documents d ON d.tenant_id = c.tenant_id AND d.id = c.document_id AND d.kind = $3
     JOIN documents mine ON mine.tenant_id = c.tenant_id AND mine.id = $4
     WHERE c.tenant_id = $1 AND ${same} LIMIT 1`,
    [tenant, number, of, document],
  );
  return Boolean(rowCount);
}

async function judged(
  client: PoolClient,
  tenant: string,
  held: Creditable,
  wanted: { line: number; gross: bigint }[],
  { date, now }: { date: string; now: Date },
) {
  const zone = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  const given = { date, openedOn: await openingDate(client, tenant), today: today(zone.rows[0]!.zone, now) };
  return judgeCredit(wanted, held, given);
}

type Entry = [string, 'debit' | 'credit', bigint];

async function entriesOf(client: PoolClient, tenant: string, of: Credited, lines: CreditedLine[]) {
  const named = of === 'bill' ? 'payable' : 'receivable';
  const roles = await client.query<{ role: string; id: string }>(
    `SELECT role, id FROM accounts WHERE tenant_id = $1 AND role IN ($2, 'tax_pending', 'tax')`,
    [tenant, named],
  );
  const account = (role: string) => roles.rows.find((row) => row.role === role)?.id;
  const [control, taxPending] = [account(named), account('tax_pending')];
  const tax = total(lines.map((line) => line.tax));
  const excess = total(lines.map((line) => line.excess));
  if (!control || ((tax || excess) && !taxPending) || (excess && !account('tax'))) {
    return refused({ code: 'no_role', message: `an account has no role ${named}, tax or tax_pending: run accounts role first` });
  }
  const nets = new Map<string, bigint>();
  for (const line of lines) nets.set(line.account, (nets.get(line.account) ?? 0n) + line.net);
  const [undone, owed] = of === 'bill' ? (['credit', 'debit'] as const) : (['debit', 'credit'] as const);
  const taken: Entry[] = [...nets].map(([held, net]) => [held, undone, net]);
  if (tax) taken.push([taxPending!, undone, tax]);
  const off: Entry = [control, owed, total(lines.map((line) => line.gross))];
  if (excess) taken.push([taxPending!, 'debit', excess], [account('tax')!, 'credit', excess]);
  const entries = of === 'bill' ? [off, ...taken] : [...taken, off];
  return entries.filter(([, , amount]) => amount !== 0n);
}

export async function planCredit(
  database: Database,
  tenant: string,
  of: Credited,
  document: string,
  { date, lines }: CreditPlanFields,
  { now, ...late }: { now: Date } & Late,
): Promise<CreditPlan | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  const planned = (late: Late) => database.withTenant(tenant, async (client) => {
    const held = await standing(client, tenant, document, of);
    if (!held) return { plan: undefined };
    if ('refused' in held) return held;
    const wanted = ordered(lines);
    const credited = await judged(client, tenant, held, wanted, { date, now });
    if ('refused' in credited) return credited;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, of, credited);
    if ('refused' in entries) return entries;
    const { rows } = await client.query<{ id: string; code: string; name: string }>(
      'SELECT id, code, name FROM accounts WHERE tenant_id = $1 AND id = ANY($2)',
      [tenant, entries.map(([account]) => account)],
    );
    const money = (amount: bigint) => ({ amount: String(amount), currency: held.currency });
    const plan: CreditPlan = {
      entries: entries.map(([id, side, amount]) => {
        const { code, name } = rows.find((row) => row.id === id)!;
        return { account: { code, name }, side, amount: money(amount) };
      }),
      gross: money(total(credited.map((line) => line.gross))),
      tax: money(total(credited.map((line) => line.tax))),
      warnings: await alike(client, tenant, of, document, wanted),
    };
    return { plan, booking };
  });
  const done = await onFirstOpenDay(late, planned);
  if ('refused' in done) return done;
  if (!done.plan) return undefined;
  const { plan, booking } = done;
  if (!booking.trueDate) return plan;
  return { ...plan, moved: await movedPlan(database, tenant, booking, true, undefined) };
}

async function alike(client: PoolClient, tenant: string, of: Credited, document: string, wanted: { line: number; gross: bigint }[]) {
  const { rows } = await client.query<{ number: string }>(
    `SELECT c.number FROM (${creditsHeld}) c WHERE c.tenant_id = $1 AND c.document_id = $2
     GROUP BY c.id, c.number HAVING array_agg(c.position || ':' || c.gross ORDER BY c.position) = $3::text[]
     ORDER BY c.number`,
    [tenant, document, wanted.map(({ line, gross }) => `${line}:${gross}`)],
  );
  return rows.map(({ number }) => ({
    code: 'likely_credit',
    value: number,
    message: `credit note ${number} of this ${of} has the same lines and amounts`,
  }));
}

async function post(
  client: PoolClient,
  tenant: string,
  { id, date, trueDate, currency }: { id: string; currency: string } & Booking,
  entries: Entry[],
) {
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'credit', $3, $4, $5)`,
    [tenant, posting, `acc:credit/${id.replaceAll('-', '')}/1`, date, trueDate],
  );
  for (const [index, [held, side, amount]] of entries.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, index + 1, held, side, String(amount), currency],
    );
  }
  return posting;
}

async function adjust(
  client: PoolClient,
  tenant: string,
  { document, posting, date }: { document: string; posting: string; date: string },
  credited: CreditedLine[],
) {
  for (const { line, excess } of credited) {
    if (!excess) continue;
    await client.query(
      `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, kind, net, tax, gross, home_net, home_tax, home_gross)
       SELECT tenant_id, gen_random_uuid(), id, $4, $5, 'adjustment', 0, $6, $6, 0, $6, $6
       FROM tax_rows WHERE tenant_id = $1 AND document_id = $2 AND position = $3`,
      [tenant, document, line, posting, date, String(excess)],
    );
  }
}

export async function addCredit(
  database: Database,
  tenant: string,
  of: Credited,
  document: string,
  { id, number, date, reason, lines }: CreditNoteFields,
  { by, now, ...late }: { by: Actor; now: Date } & Late,
): Promise<Saved | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const wanted = ordered(lines);
    const stored = await contentOf(client, tenant, id);
    if (stored !== undefined) {
      const given = [document, number, date, reason, wanted.map(({ line, gross }) => [line, String(gross)])];
      if (isDeepStrictEqual(stored, given)) return 'unchanged';
      return refused({ code: 'credit_exists', message: 'a credit note with this id is stored with other content' });
    }
    const held = await standing(client, tenant, document, of);
    if (!held || 'refused' in held) return held;
    if (await numbered(client, tenant, of, document, number)) {
      return refused({ code: 'credit_number', message: `there is a credit note with the number ${number} already` });
    }
    const credited = await judged(client, tenant, held, wanted, { date, now });
    if ('refused' in credited) return credited;
    const booking = bookingDay(date, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, of, credited);
    if ('refused' in entries) return entries;
    const posting = await post(client, tenant, { id, ...booking, currency: held.currency }, entries);
    await client.query(
      `INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, document, posting, number, date, reason],
    );
    await adjust(client, tenant, { document, posting, date }, credited);
    for (const { line, net, tax, gross } of credited) {
      await client.query(
        `INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, document, line, String(net), String(tax), String(gross)],
      );
    }
    await record(client, { tenant, at: now, by, action: 'credit_noted', subject: id });
    return 'saved';
  });
}
