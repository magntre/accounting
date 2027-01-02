import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CreditNoteFields, CreditPlan, CreditPlanFields } from '../../../../libs/api/src/routes.ts';
import { bookingDay, onFirstOpenDay, type Booking, type Late } from '../books/first-open-day.ts';
import { gstPeriod, movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { atTheStart, unsettledItems } from './opening-gst.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { share as carriedShare } from '../fx/carried.ts';
import { formatAmount } from '../money.ts';
import { notListed, replace } from '../menu/dealt.ts';
import { isOffered } from '../menu/refused.ts';
import { refused, type Refused } from '../refusal.ts';
import { dueAtHome, openingGstRefusal } from '../bank/allocation.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { clamped, claimedTax, reducing, share, type Claim } from '../tax/adjustment.ts';
import type { TaxAmounts, TaxRules } from '../countries/tax.ts';
import { registration } from '../tax/settings.ts';
import { counted, notTakenBack, writeOffStands } from '../tax/written-off.ts';
import { notHeld, notInBooks } from './unheld.ts';
import { record, type Actor } from '../users/events.ts';
import { creditsHeld } from './credited.ts';
import { latestSupply, supplyInfoNow } from '../tax/supply.ts';
import { dueSinceIssue, returnedBefore } from './tax-day.ts';

export type CreditableLine = { account: string; code: string; tax: bigint; gross: bigint; creditedTax: bigint; creditedGross: bigint; dueGross: bigint; dueTax: bigint; unheld: boolean; written: boolean; pending: boolean; home?: Home };
export type Home = Record<'tax' | 'gross' | 'creditedTax' | 'creditedGross' | 'dueGross' | 'dueTax', bigint>;
export type Credited = 'invoice' | 'bill';
export type Creditable = { of: Credited; currency: string; home: string; date: string; paid: bigint; released: bigint; lines: CreditableLine[]; openItem: boolean; dueSinceIssue: boolean; number?: string; events?: number };
export type Amounts = { net: bigint; tax: bigint; gross: bigint };
export type CreditedLine = Amounts & { line: number; account: string; excess: bigint; home?: Amounts };

type Spread = TaxRules['paidInPart'];
export type Moved = TaxAmounts & { line: number };
type Given = { date: string; received?: string; openedOn?: string; today: string; spread?: Spread };

const total = (amounts: bigint[]) => amounts.reduce((sum, amount) => sum + amount, 0n);

export function judgeCredit(
  wanted: { line: number; gross: bigint }[],
  { of, currency, home, date, paid, released, lines, openItem, dueSinceIssue, number, events }: Creditable,
  { date: creditDate, received, openedOn, today, spread }: Given,
): CreditedLine[] | Refused {
  const no = (code: string, message: string, line?: number, most?: bigint) =>
    refused({ code, message, ...(line && { row: line }), ...(most !== undefined && { value: String(most) }) });
  if (creditDate < date || creditDate > today || (openedOn !== undefined && creditDate <= openedOn)) {
    const from = openedOn !== undefined && openedOn >= date ? `after the opening date ${openedOn}` : `not before the ${of} date ${date}`;
    return no('credit_date', `the date of a credit note is ${from}, and not after today`);
  }
  if (received !== undefined && (of !== 'bill' || received < creditDate || received > today)) {
    return no('received_date', `only a supplier's credit note has a date received, from its date ${creditDate} to today`);
  }
  if (unvalued({ currency, home, lines })) {
    return no('not-built', `a credit note on a foreign ${of} that holds no value in the books' currency is not built yet`);
  }
  const seen = new Set<number>();
  const twice = wanted.find(({ line }) => seen.size === seen.add(line).size);
  if (!wanted.length || twice) {
    return no('credit_lines', 'name each credited line once, with its amount', twice?.line);
  }
  const credited: CreditedLine[] = [];
  let paidMoney = false;
  for (const { line, gross } of wanted) {
    const held = lines[line - 1];
    if (!held) return no('credit_lines', `the ${of} has no line ${line}`, line);
    const holds = held.gross - held.creditedGross;
    const unpaid = holds - held.dueGross;
    const most = holds > 0n ? holds : 0n;
    const room = discounted(lines, held, credited);
    if (gross > 0n && room && room.left < most && gross > room.left) {
      const said = room.left ? `credit at most ${formatAmount(room.left, currency)}` : 'nothing more can be credited';
      const message = `the ${of} has a discount of ${formatAmount(room.discount, currency)}: ${said} on line ${line}`;
      return refused(
        { code: 'credit_discount', message, row: line, value: String(room.left) },
        { code: 'discount', message, value: String(room.discount) },
      );
    }
    if (openItem && gross > held.gross && held.gross > 0n) {
      const message = `line ${line} takes a credit of at most ${formatAmount(most, currency)}: the rest was paid before the books started here, so code its refund from the bank line`;
      return no('credit_opening', message, line, most);
    }
    if (gross <= 0n || gross > most) {
      const message = `line ${line} takes a credit of at most ${formatAmount(most, currency)}`;
      return no('credit_amount', message, line, most);
    }
    const tax =
      gross <= unpaid
        ? share(held.tax - held.creditedTax - held.dueTax, gross, unpaid)
        : share(held.tax - held.creditedTax, gross, holds);
    const claimed = held.dueTax - (held.tax - held.creditedTax - tax);
    const excess = of === 'bill' && claimed > 0n ? claimed : 0n;
    if (of === 'bill' && gross > unpaid) {
      paidMoney = true;
      if (held.tax && held.written) {
        const message = `line ${line} has tax written off: undo the write-off, enter this credit note, then write off what is left`;
        return no('not-built', message, line);
      }
    }
    if (excess && held.pending) {
      return no('not_booked', `the books have not booked a payment of line ${line}: try again shortly`, line);
    }
    credited.push({ line, account: held.account, net: gross - tax, tax, gross, excess });
  }
  const moved = freed({ of, currency, paid, lines }, credited, spread);
  if ('refused' in moved) return moved;
  if (moved.length && lines.some((held) => held.pending)) {
    return no('not_booked', `the books have not booked a payment of this ${of}: try again shortly`);
  }
  const valued = currency !== home ? atCarried(lines, credited, paid, released) : credited;
  const { closing } = adjustedAtHome({ of, currency, paid, lines, dueSinceIssue }, valued, moved);
  if (dueSinceIssue && closing.length) {
    const kept = of === 'bill' ? 'purchases' : 'sales';
    const message = `a credit that leaves nothing owed on this ${of}, with other ${kept} or tax due than it keeps, is not built yet`;
    return no('not-built', message);
  }
  const rounded = BigInt(lines.length + (events ?? 0) + 1);
  const size = (amount: bigint) => (amount < 0n ? -amount : amount);
  const beyond = ({ code, gross, tax }: { code: string; gross: bigint; tax: bigint }) => {
    const rated = lines.filter((held) => held.code === code).reduce((most, held) => (size(held.gross) > size(most.gross) ? held : most));
    return size(tax * rated.gross - gross * rated.tax) > rounded * size(rated.gross);
  };
  if ([...byCode(closing, lines, (due) => due), ...byCode(closing, lines, (due) => due.inHome)].some(beyond)) {
    const message = `the GST of ${of} ${number} is off by more than rounding, so this credit is not booked`;
    return no('gst_differs', message);
  }
  return valued;
}

export function atCarried(lines: readonly CreditableLine[], credited: readonly CreditedLine[], paid: bigint, released: bigint): CreditedLine[] {
  const valued = credited.map((taken) => {
    const held = lines[taken.line - 1]!;
    const home = held.home!;
    const holds = held.gross - held.creditedGross;
    const unpaid = holds - held.dueGross;
    const sign = holds < 0n ? -1n : 1n;
    const [ofGross, ofTax, of] = sign * taken.gross <= sign * unpaid
      ? [home.gross - home.creditedGross - home.dueGross, home.tax - home.creditedTax - home.dueTax, unpaid]
      : [home.gross - home.creditedGross, home.tax - home.creditedTax, holds];
    const carried = (ofHome: bigint) => sign * carriedShare(sign * ofHome, sign * taken.gross, sign * of || 1n);
    const [gross, tax] = [carried(ofGross), carried(ofTax)];
    return { ...taken, home: { net: gross - tax, tax, gross } };
  });
  const open = total(lines.map((held) => held.gross - held.creditedGross)) - paid;
  if (open !== total(credited.map(({ gross }) => gross))) return valued;
  const carried = total(lines.map(({ home }) => home!.gross - home!.creditedGross)) - released;
  const over = carried - total(valued.map(({ home }) => home.gross));
  const { home, ...last } = valued.at(-1)!;
  return [...valued.slice(0, -1), { ...last, home: { ...home, net: home.net + over, gross: home.gross + over } }];
}

const owingAfter = (lines: readonly CreditableLine[], credited: readonly CreditedLine[], paid: bigint) =>
  total(lines.map((held) => held.gross - held.creditedGross)) - total(credited.map(({ gross }) => gross)) - paid;

function after(of: Credited, currency: string, lines: readonly CreditableLine[], credited: readonly CreditedLine[]) {
  return lines.map((held, index) => {
    const taken = credited.find(({ line }) => line === index + 1);
    const gross = held.gross - held.creditedGross - (taken?.gross ?? 0n);
    const tax = held.tax - held.creditedTax - (taken?.tax ?? 0n);
    const dueGross = of === 'bill' ? clamped(held.dueGross, gross) : held.dueGross;
    return { currency, gross, tax, dueGross, dueTax: held.dueTax - (taken?.excess ?? 0n) };
  });
}

export function freed(
  { of, currency, paid, lines }: Pick<Creditable, 'of' | 'currency' | 'paid' | 'lines'>,
  credited: readonly CreditedLine[],
  spread?: Spread,
): Moved[] | Refused {
  if (of !== 'bill' || !spread || lines.some((held) => !held.code)) return [];
  const left = after(of, currency, lines, credited);
  const already = total(left.map((line) => line.dueGross));
  const loose = total(lines.map((held) => held.dueGross)) - already;
  const room = total(left.map((line) => line.gross)) - already;
  const moving = loose < room ? loose : room;
  if (moving <= 0n) return [];
  const moved = spread(left, { minor: already + moving, currency });
  if ('refused' in moved) return moved;
  return moved.flatMap(({ net, tax, gross }, index) => (gross || tax ? [{ line: index + 1, currency, net, tax, gross }] : []));
}

type GivenBack = { line: number; excess: bigint; inHome: bigint; unclaimed?: { gross: bigint; inHome: bigint } };
type Due = Moved & { inHome: Amounts };
export type Adjusted = { given: GivenBack[]; moved: Due[]; closing?: Due[] };

export const takenBack = ({ line, net, tax, gross, home }: CreditedLine, currency: string): Due => {
  const inHome = home ?? { net, tax, gross };
  return { line, currency, net: -net, tax: -tax, gross: -gross, inHome: { net: -inHome.net, tax: -inHome.tax, gross: -inHome.gross } };
};

export function adjustedAtHome(
  { of, currency, paid, lines, dueSinceIssue }: Pick<Creditable, 'of' | 'currency' | 'paid' | 'lines' | 'dueSinceIssue'>,
  credited: readonly CreditedLine[],
  moved: readonly Moved[],
): Required<Adjusted> {
  const left = after(of, currency, lines, credited);
  const valued = lines.map((held, index) => {
    const taken = credited.find(({ line }) => line === index + 1);
    if (!held.home) return undefined;
    const gross = held.home.gross - held.home.creditedGross - (taken?.home?.gross ?? 0n);
    const tax = held.home.tax - held.home.creditedTax - (taken?.home?.tax ?? 0n);
    const over = held.home.dueTax - tax;
    const excess = of === 'bill' && taken && over > 0n ? over : 0n;
    const dueGross = of === 'bill' ? clamped(held.home.dueGross, gross) : held.home.dueGross;
    return { gross, tax, dueGross, dueTax: held.home.dueTax - excess, excess };
  });
  const due = of === 'invoice' && dueSinceIssue
    ? credited.map((taken) => takenBack(taken, currency))
    : moved.map((due) => {
        const value = valued[due.line - 1];
        return { ...due, inHome: value ? dueAtHome(left[due.line - 1]!, value, due) : due };
      });
  const owing = owingAfter(lines, credited, paid);
  const closed = of === 'invoice' ? owing === 0n && !dueSinceIssue : owing <= 0n;
  const closing = !closed ? [] : left.flatMap((kept, index): Due[] => {
    const held = lines[index]!;
    if (!held.code || (of === 'bill' && held.tax && (held.unheld || held.written))) return [];
    const short = (now: typeof kept | NonNullable<(typeof valued)[number]>, claimed?: TaxAmounts | Amounts) => {
      const gross = now.gross - now.dueGross - (claimed?.gross ?? 0n);
      const tax = now.tax - now.dueTax - (claimed?.tax ?? 0n);
      return { net: gross - tax, tax, gross };
    };
    const claimed = due.find(({ line }) => line === index + 1);
    const own = short(kept, claimed);
    const inHome = short(valued[index] ?? kept, claimed?.inHome);
    return own.gross || own.tax || inHome.gross || inHome.tax ? [{ line: index + 1, currency, ...own, inHome }] : [];
  });
  return {
    closing,
    given: credited.map(({ line, excess }) => {
      const held = lines[line - 1]!;
      const value = valued[line - 1];
      const given = { line, excess, inHome: value?.excess ?? excess };
      if (of !== 'bill' || !held.tax || !held.unheld) return given;
      const gross = held.dueGross - left[line - 1]!.dueGross;
      return { ...given, unclaimed: { gross, inHome: value ? held.home!.dueGross - value.dueGross : gross } };
    }),
    moved: due,
  };
}

function byCode(
  closing: readonly Due[],
  lines: readonly CreditableLine[],
  valued: (due: Due) => { gross: bigint; tax: bigint },
): { code: string; gross: bigint; tax: bigint }[] {
  const sums = new Map<string, { gross: bigint; tax: bigint }>();
  for (const due of closing) {
    const { code } = lines[due.line - 1]!;
    const sum = sums.get(code) ?? { gross: 0n, tax: 0n };
    sums.set(code, { gross: sum.gross + valued(due).gross, tax: sum.tax + valued(due).tax });
  }
  return [...sums].map(([code, sum]) => ({ code, ...sum }));
}

export function closingGst({ closing = [] }: Adjusted, lines: readonly CreditableLine[]) {
  const sums = byCode(closing, lines, (due) => due.inHome);
  const tax = total(sums.map((sum) => sum.tax));
  const box = sums.some((sum) => sum.gross !== 0n);
  return box || tax ? { tax, box } : undefined;
}

const uncredited = (lines: readonly CreditableLine[]) => total(lines.map((held) => held.gross - held.creditedGross));

function discounted(lines: readonly CreditableLine[], held: CreditableLine, taken: readonly CreditedLine[]) {
  const rooms = [lines.filter((each) => each.code === held.code), lines].map((group) => {
    const here = taken.filter(({ line }) => group.includes(lines[line - 1]!));
    const left = uncredited(group) - total(here.map(({ gross }) => gross));
    const discount = -uncredited(group.filter((each) => each.gross < 0n));
    return { left: left > 0n ? left : 0n, discount };
  });
  const lowered = rooms.filter(({ discount }) => discount > 0n);
  return lowered.length ? lowered.reduce((least, room) => (room.left < least.left ? room : least)) : undefined;
}

export const unvalued = ({ currency, home, lines }: Pick<Creditable, 'currency' | 'home' | 'lines'>) =>
  currency !== home && lines.some((held) => !held.home);

export const creditable = ({ currency, home, lines }: Creditable): boolean =>
  !unvalued({ currency, home, lines }) && lines.some((held) => held.gross > held.creditedGross && discounted(lines, held, [])?.left !== 0n);

export const owedBack = ({ of, currency, home, paid, lines }: Creditable) =>
  of === 'invoice' && !unvalued({ currency, home, lines }) && paid > total(lines.map((held) => held.gross - held.creditedGross));

export type Saved = 'saved' | 'unchanged';

export const shown = (value: unknown, longest: number): value is string =>
  typeof value === 'string' && new RegExp(`^\\P{Cc}{1,${longest}}$`, 'u').test(value);

export function readCreditPlan(given: unknown): CreditPlanFields | undefined {
  const { date, received, lines } = (given ?? {}) as Partial<Record<keyof CreditPlanFields, unknown>>;
  if (typeof date !== 'string' || !isDate(date) || !Array.isArray(lines) || lines.length > 1000) return undefined;
  if (received !== undefined && (typeof received !== 'string' || !isDate(received))) return undefined;
  const read = (lines as Partial<Record<'line' | 'gross', unknown>>[]).map((each) => {
    const { line, gross } = each ?? {};
    const fits = Number.isInteger(line) && (line as number) > 0 && typeof gross === 'string' && /^[1-9][0-9]{0,14}$/.test(gross);
    return fits ? { line: line as number, gross: gross as string } : undefined;
  });
  return read.every((line) => line !== undefined) ? { date, ...(received !== undefined && { received }), lines: read } : undefined;
}

export function readCredit(given: unknown): CreditNoteFields | undefined {
  const { id, number, reason } = (given ?? {}) as Partial<Record<keyof CreditNoteFields, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || !shown(number, 50) || !shown(reason, 500)) return undefined;
  const planned = readCreditPlan(given);
  return planned && { id, number, reason, ...planned };
}

const collected = `payment_not_refused(i)
  AND NOT EXISTS (SELECT FROM postings r
    WHERE r.tenant_id = i.tenant_id AND r.reverses_posting_id = i.posting_id AND r.state = 'booked')`;

export async function standing(client: PoolClient, tenant: string, document: string, of: Credited): Promise<Creditable | Refused | undefined> {
  const { rows } = await client.query<Record<'currency' | 'home' | 'date' | 'paid' | 'fromBank' | 'fromSender' | 'unvalued', string> & Record<'openingDay' | 'unbooked' | 'dueSinceIssue' | 'returned', boolean> & { number: string; events: number }>(
    `SELECT d.currency, b.home_currency AS home, d.document_date::text AS date, d.number,
       ((SELECT count(*) FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)
        + (SELECT count(*) FROM invoice_payments i WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND ${collected})
        + (SELECT count(*) FROM (${creditsHeld}) c WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id))::int AS events,
       ${atTheStart} AS "openingDay",
       ${notInBooks('d')} AS unbooked,
       ${dueSinceIssue('d')} AS "dueSinceIssue",
       ${returnedBefore('d')} AS returned,
       (SELECT coalesce(sum(a.home_released), 0) FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)::text AS "fromBank",
       (SELECT coalesce(sum(i.home_released), 0) FROM invoice_payments i WHERE i.tenant_id = d.tenant_id
          AND i.document_id = d.id AND ${collected})::text AS "fromSender",
       (SELECT coalesce(sum(i.amount), 0) FROM invoice_payments i WHERE i.tenant_id = d.tenant_id
          AND i.document_id = d.id AND i.home_released IS NULL AND ${collected})::text AS "unvalued",
       ((SELECT coalesce(sum(a.amount), 0) FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)
        + (SELECT coalesce(sum(i.amount), 0) FROM invoice_payments i
          WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND ${collected}))::text AS paid
     FROM documents d JOIN books b ON b.tenant_id = d.tenant_id
     WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = $3 AND d.removed_at IS NULL`,
    [tenant, document, of],
  );
  if (!rows.length) return undefined;
  if (rows[0]!.unbooked) return notHeld(of);
  if ((await unsettledItems(client, tenant, [document])).length) return refused(openingGstRefusal);
  const lines = await client.query<Record<'account' | 'code' | 'tax' | 'gross' | 'creditedTax' | 'creditedGross' | 'dueGross' | 'dueTax', string>
    & Record<'homeTax' | 'homeGross', string | null> & Record<'homeCreditedTax' | 'homeCreditedGross' | 'homeDueGross' | 'homeDueTax', string>
    & { unheld: boolean; written: boolean; pending: boolean }>(
    `SELECT l.account_id AS account, coalesce((SELECT min(t.code) FROM tax_rows t WHERE t.tenant_id = l.tenant_id
         AND t.document_id = l.document_id AND t.position = l.position), '') AS code, l.tax::text, l.gross::text, coalesce(c.tax, 0)::text AS "creditedTax",
       coalesce(c.gross, 0)::text AS "creditedGross", coalesce(u.gross, 0)::text AS "dueGross",
       coalesce(u.tax, 0)::text AS "dueTax", l.home_tax::text AS "homeTax", l.home_gross::text AS "homeGross",
       coalesce(c.home_tax, 0)::text AS "homeCreditedTax", coalesce(c.home_gross, 0)::text AS "homeCreditedGross",
       coalesce(u.home_gross, 0)::text AS "homeDueGross", coalesce(u.home_tax, 0)::text AS "homeDueTax",
       coalesce(u.pending, false) AS pending, EXISTS (SELECT FROM tax_rows t
         ${latestSupply('t')}
         WHERE t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
           AND ${supplyInfoNow} <> 'held') AS unheld,
       EXISTS (SELECT FROM tax_rows t
         JOIN tax_dues g ON g.tenant_id = t.tenant_id AND g.tax_row_id = t.id
         WHERE t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
           AND ${writeOffStands('g')}) AS written
     FROM document_lines l
     LEFT JOIN LATERAL (SELECT sum(c.tax) AS tax, sum(c.gross) AS gross, sum(c.home_tax) AS home_tax,
       sum(c.home_gross) AS home_gross FROM (${creditsHeld}) c
       WHERE c.tenant_id = l.tenant_id AND c.document_id = l.document_id AND c.position = l.position) c ON true
     LEFT JOIN LATERAL (SELECT sum(x.gross) FILTER (WHERE x.kind <> 'adjustment') AS gross, sum(${claimedTax('x', 'tax')}) AS tax,
        sum(x.home_gross) FILTER (WHERE x.kind <> 'adjustment') AS home_gross, sum(${claimedTax('x')}) AS home_tax,
        bool_or(EXISTS (SELECT FROM postings q WHERE q.tenant_id = x.tenant_id AND q.id = x.posting_id AND q.state <> 'booked')) AS pending
      FROM tax_rows t
       JOIN tax_dues x ON x.tenant_id = t.tenant_id AND x.tax_row_id = t.id
       WHERE t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
         AND NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = x.tenant_id AND p.id = x.posting_id
           AND (p.state = 'refused' AND p.kind IN ('bill', 'invoice', 'payment', 'bank', 'paid_other', 'set_off', 'held_use', 'reversal', 'refund', 'credit')
             OR p.state = 'conflicted' AND p.kind = 'reversal'))) u ON true
     WHERE l.tenant_id = $1 AND l.document_id = $2 ORDER BY l.position`,
    [tenant, document],
  );
  const { currency, home, date, number, events, paid, fromBank, fromSender, unvalued, openingDay, dueSinceIssue: sinceIssue, returned } = rows[0]!;
  const opened = await openingDate(client, tenant);
  const whole = (column: 'gross' | 'homeGross') => total(lines.rows.map((line) => BigInt(line[column] ?? '0')));
  const before = (amount: string) => (returned ? BigInt(amount) : 0n);
  const released = BigInt(fromBank) + BigInt(fromSender) + carriedShare(whole('homeGross'), BigInt(unvalued), whole('gross') || 1n);
  return {
    released,
    of,
    currency,
    home,
    date,
    number,
    events,
    paid: BigInt(paid),
    dueSinceIssue: sinceIssue,
    openItem: openingDay && opened !== undefined && date <= opened,
    lines: lines.rows.map((line) => ({
      account: line.account,
      code: line.code,
      tax: BigInt(line.tax),
      gross: BigInt(line.gross),
      creditedTax: BigInt(line.creditedTax),
      creditedGross: BigInt(line.creditedGross),
      dueGross: of === 'bill'
        ? clamped(BigInt(line.dueGross) + before(line.gross), BigInt(line.gross) - BigInt(line.creditedGross))
        : BigInt(line.dueGross) + before(line.gross),
      dueTax: BigInt(line.dueTax) + before(line.tax),
      unheld: line.unheld,
      written: line.written,
      pending: line.pending,
      ...(line.homeGross !== null && {
        home: {
          tax: BigInt(line.homeTax!),
          gross: BigInt(line.homeGross),
          creditedTax: BigInt(line.homeCreditedTax),
          creditedGross: BigInt(line.homeCreditedGross),
          dueGross: of === 'bill'
            ? clamped(BigInt(line.homeDueGross) + before(line.homeGross), BigInt(line.homeGross) - BigInt(line.homeCreditedGross))
            : BigInt(line.homeDueGross) + before(line.homeGross),
          dueTax: BigInt(line.homeDueTax) + before(line.homeTax!),
        },
      }),
    })),
  };
}

async function contentOf(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ content: unknown }>(
    `SELECT json_build_array(c.document_id, c.number, c.credit_date, coalesce(p.true_date, p.posting_date), c.reason,
       (SELECT json_agg(json_build_array(l.position, l.gross::text) ORDER BY l.position)
        FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id)) AS content
     FROM credit_notes c JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id
     WHERE c.tenant_id = $1 AND c.id = $2`,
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
  { date, received, now }: { date: string; received?: string; now: Date },
) {
  const zone = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  const registered = held.lines.some((line) => line.code) ? await registration(client, tenant) : undefined;
  if (registered && 'refused' in registered) return registered;
  const spread = registered?.country.tax.paidInPart;
  const given = { date, received, openedOn: await openingDate(client, tenant), today: today(zone.rows[0]!.zone, now), spread };
  const credited = judgeCredit(wanted, held, given);
  if ('refused' in credited) return credited;
  const moved = freed(held, credited, spread);
  return 'refused' in moved ? moved : { credited, ...adjustedAtHome(held, credited, moved) };
}

type Entry = [string, 'debit' | 'credit', bigint, string];

export async function entriesOf(
  client: PoolClient,
  tenant: string,
  { of, currency, home, dueSinceIssue }: Creditable,
  { credited: lines, given, moved, closing = [] }: { credited: CreditedLine[] } & Adjusted,
) {
  const named = of === 'bill' ? 'payable' : 'receivable';
  const roles = await client.query<{ role: string; id: string }>(
    `SELECT role, id FROM accounts WHERE tenant_id = $1 AND role IN ($2, 'tax_pending', 'tax', 'fx_clearing')`,
    [tenant, named],
  );
  const account = (role: string) => roles.rows.find((row) => row.role === role)?.id;
  const gstRole = dueSinceIssue ? ('tax' as const) : ('tax_pending' as const);
  const [control, gst, clearing] = [account(named), account(gstRole), account('fx_clearing')];
  const valued = lines.map((line) => line.home ?? line);
  const tax = total(valued.map((line) => line.tax));
  const excess = total(given.map((line) => line.inHome));
  const claimed = total([...moved, ...closing].map((line) => line.inHome.tax));
  const foreign = currency !== home;
  const claims = !dueSinceIssue && Boolean(excess || claimed);
  const missing = missingRoles(
    account,
    named,
    ...(tax || claims ? [gstRole] : []),
    ...(claims ? (['tax'] as const) : []),
    ...(foreign ? (['fx_clearing'] as const) : []),
  );
  if (!control || missing.length) return refused(noRole(...missing));
  const nets = new Map<string, bigint>();
  for (const [index, line] of lines.entries()) nets.set(line.account, (nets.get(line.account) ?? 0n) + valued[index]!.net);
  const [undone, owed] = of === 'bill' ? (['credit', 'debit'] as const) : (['debit', 'credit'] as const);
  const taken: Entry[] = [...nets].map(([held, net]) => [held, undone, net, home]);
  if (tax) taken.push([gst!, undone, tax, home]);
  const gross = total(lines.map((line) => line.gross));
  const off: Entry = [control, owed, gross, currency];
  const across: Entry[] = foreign
    ? [[clearing!, undone, gross, currency], [clearing!, owed, total(valued.map((line) => line.gross)), home]]
    : [];
  const back = !claims ? 0n : of === 'bill' ? excess - claimed : claimed - excess;
  if (back) taken.push([gst!, 'debit', back, home], [account('tax')!, 'credit', back, home]);
  const entries = of === 'bill' ? [off, ...across, ...taken] : [...taken, ...across, off];
  return entries.filter(([, , amount]) => amount !== 0n).map(flipped);
}

const flipped = ([account, side, amount, currency]: Entry): Entry =>
  amount > 0n ? [account, side, amount, currency] : [account, side === 'debit' ? 'credit' : 'debit', -amount, currency];

export async function planCredit(
  database: Database,
  tenant: string,
  of: Credited,
  document: string,
  { date, received, lines }: CreditPlanFields,
  { now, ...late }: { now: Date } & Late,
): Promise<CreditPlan | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  const planned = (late: Late) => database.withTenant(tenant, async (client) => {
    const held = await standing(client, tenant, document, of);
    if (!held) return { plan: undefined };
    if ('refused' in held) return held;
    const wanted = ordered(lines);
    const judgement = await judged(client, tenant, held, wanted, { date, received, now });
    if ('refused' in judgement) return judgement;
    const { credited } = judgement;
    const booking = bookingDay(received ?? date, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, held, judgement);
    if ('refused' in entries) return entries;
    const { rows } = await client.query<{ id: string; code: string; name: string }>(
      'SELECT id, code, name FROM accounts WHERE tenant_id = $1 AND id = ANY($2)',
      [tenant, entries.map(([account]) => account)],
    );
    const money = (amount: bigint, currency = held.currency) => ({ amount: String(amount), currency });
    const plan: CreditPlan = {
      entries: entries.map(([id, side, amount, currency]) => {
        const { code, name } = rows.find((row) => row.id === id)!;
        return { account: { code, name }, side, amount: money(amount, currency) };
      }),
      gross: money(total(credited.map((line) => line.gross))),
      tax: money(total(credited.map((line) => line.tax))),
      warnings: await alike(client, tenant, of, document, wanted),
    };
    const closing = closingGst(judgement, held.lines);
    if (closing) {
      const period = await gstPeriod(client, tenant, received ?? date);
      plan.closing = { tax: money(closing.tax, held.home), box: closing.box, ...period };
    }
    return { plan, booking, gstDue: held.dueSinceIssue && plan.tax.amount !== '0' };
  });
  const done = await onFirstOpenDay(late, planned);
  if ('refused' in done) return done;
  if (!done.plan) return undefined;
  const { plan, booking, gstDue } = done;
  if (!booking.trueDate) return plan;
  return { ...plan, moved: await movedPlan(database, tenant, booking, true, gstDue ? booking.trueDate : undefined) };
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

export async function post(
  client: PoolClient,
  tenant: string,
  { id, date, trueDate }: { id: string } & Booking,
  entries: Entry[],
) {
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'credit', $3, $4, $5)`,
    [tenant, posting, `acc:credit/${id.replaceAll('-', '')}/1`, date, trueDate],
  );
  for (const [index, [held, side, amount, currency]] of entries.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, index + 1, held, side, String(amount), currency],
    );
  }
  return posting;
}

async function claimsOf(client: PoolClient, tenant: string, document: string, line: number): Promise<Claim[]> {
  const { rows } = await client.query<Record<'id' | 'taxRow' | 'date' | 'gross' | 'tax' | 'homeGross' | 'homeTax', string>>(
    `SELECT d.id, d.tax_row_id AS "taxRow", d.due_date::text AS date, (d.gross + r.gross)::text AS gross,
       (d.tax + r.tax)::text AS tax, (d.home_gross + r.home_gross)::text AS "homeGross",
       (d.home_tax + r.home_tax)::text AS "homeTax"
     FROM tax_rows t
     JOIN tax_dues d ON d.tenant_id = t.tenant_id AND d.tax_row_id = t.id AND d.kind = 'ordinary' AND d.reduces_id IS NULL
     JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state <> 'refused'
       AND p.reverses_posting_id IS NULL AND ${notTakenBack('p')}
     CROSS JOIN LATERAL (SELECT coalesce(sum(x.gross), 0) AS gross, coalesce(sum(x.tax), 0) AS tax,
         coalesce(sum(x.home_gross), 0) AS home_gross, coalesce(sum(x.home_tax), 0) AS home_tax
       FROM tax_dues x
       JOIN postings q ON q.tenant_id = x.tenant_id AND q.id = x.posting_id AND ${counted('q')}
       WHERE x.tenant_id = d.tenant_id AND x.reduces_id = d.id) r
     WHERE t.tenant_id = $1 AND t.document_id = $2 AND t.position = $3 AND d.gross + r.gross > 0
     ORDER BY d.due_date DESC, d.id`,
    [tenant, document, line],
  );
  return rows.map(({ id, taxRow, date, ...amounts }) => ({
    id,
    taxRow,
    date,
    gross: BigInt(amounts.gross),
    tax: BigInt(amounts.tax),
    homeGross: BigInt(amounts.homeGross),
    homeTax: BigInt(amounts.homeTax),
  }));
}

export async function adjust(
  client: PoolClient,
  tenant: string,
  { document, posting, date }: { document: string; posting: string; date: string },
  { given, moved, closing = [] }: Adjusted,
  as: 'ordinary' | 'bad_debt' | 'recovery' = 'ordinary',
) {
  for (const { line, excess, inHome, unclaimed } of given) {
    if (!unclaimed || !(unclaimed.gross || excess)) continue;
    const claims = await claimsOf(client, tenant, document, line);
    const credited = { gross: unclaimed.gross, tax: excess, homeGross: unclaimed.inHome, homeTax: inHome };
    for (const { id, taxRow, date: due, gross, tax, homeGross, homeTax } of reducing(claims, credited, date)) {
      const amounts = [gross - tax, tax, gross, homeGross - homeTax, homeTax, homeGross].map(String);
      await client.query(
        `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax,
           home_gross, reduces_id) VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [tenant, taxRow, posting, due, ...amounts, id],
      );
    }
  }
  const back = given.flatMap(({ line, excess, inHome, unclaimed }) => !unclaimed && (excess || inHome)
    ? [{ line, kind: 'adjustment', net: 0n, tax: excess, gross: excess, inHome: { net: 0n, tax: inHome, gross: inHome } }]
    : []);
  const rows = [
    ...[...back, ...moved.map((due) => ({ ...due, kind: as }))].map((due) => ({ ...due, closes: false })),
    ...closing.map((due) => ({ ...due, kind: as, closes: true })),
  ];
  for (const { line, kind, closes, net, tax, gross, inHome } of rows) {
    const amounts = [net, tax, gross, inHome.net, inHome.tax, inHome.gross].map(String);
    await client.query(
      `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, kind, net, tax, gross, home_net, home_tax, home_gross, closing)
       SELECT tenant_id, gen_random_uuid(), id, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
       FROM tax_rows WHERE tenant_id = $1 AND document_id = $2 AND position = $3`,
      [tenant, document, line, posting, date, kind, ...amounts, closes],
    );
  }
}

export async function addCredit(
  database: Database,
  tenant: string,
  of: Credited,
  document: string,
  { id, number, date, received, reason, lines }: CreditNoteFields,
  { by, now, replaces, ...late }: { by: Actor; now: Date; replaces?: { posting: string; user: string } } & Late,
): Promise<Saved | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  const taken = received ?? date;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const wanted = ordered(lines);
    const stored = await contentOf(client, tenant, id);
    if (stored !== undefined) {
      const given = [document, number, date, taken, reason, wanted.map(({ line, gross }) => [line, String(gross)])];
      if (isDeepStrictEqual(stored, given)) return 'unchanged';
      return refused({ code: 'credit_exists', message: 'a credit note with this id is stored with other content' });
    }
    if (replaces && !(await isOffered(client, tenant, replaces.posting))) return notListed();
    const held = await standing(client, tenant, document, of);
    if (!held || 'refused' in held) return held;
    if (await numbered(client, tenant, of, document, number)) {
      return refused({ code: 'credit_number', message: `there is a credit note with the number ${number} already` });
    }
    const judgement = await judged(client, tenant, held, wanted, { date, received, now });
    if ('refused' in judgement) return judgement;
    const { credited } = judgement;
    const booking = bookingDay(taken, late);
    if ('refused' in booking) return booking;
    const entries = await entriesOf(client, tenant, held, judgement);
    if ('refused' in entries) return entries;
    const posting = await post(client, tenant, { id, ...booking }, entries);
    await client.query(
      `INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, document, posting, number, date, reason],
    );
    await adjust(client, tenant, { document, posting, date: taken }, judgement);
    for (const { line, net, tax, gross, home } of credited) {
      const inHome = home ? [home.net, home.tax, home.gross].map(String) : [null, null, null];
      await client.query(
        `INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross, home_net, home_tax, home_gross)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [tenant, id, document, line, String(net), String(tax), String(gross), ...inHome],
      );
    }
    await record(client, { tenant, at: now, by, action: 'credit_noted', subject: id });
    if (replaces) await replace(client, tenant, { ...replaces, again: posting, now });
    return 'saved';
  });
}
