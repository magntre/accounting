import type { CodingPlan, CodingSaved, CodingState, CodingUndone, JournalUndoPlan, LineCoding, Money } from '../../../../libs/api/src/routes.ts';
import { onFirstOpenDay, type Late } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { movedUndo } from '../books/moved-undo.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Annotation } from './annotation.ts';
import { planCoding, planDigest, saveCoding, storedLine, type Planned } from './coding.ts';
import type { Part } from './parts.ts';
import { codingUnheld } from '../documents/supply-info.ts';
import { codingClaimed, latestCodingSupply } from '../tax/supply.ts';
import { notTakenBack } from '../tax/written-off.ts';
import { recordSupply, type Permission } from '../web/permissions.ts';
import { current } from './views.ts';

const moneyIn = (currency: string) => (amount: bigint | string) => ({ amount: String(amount), currency });

type Asked = { tenant: string; line: string; parts: Part[]; maxAgeDays: number; about?: Annotation; late?: Late; digest?: typeof planDigest };

export function taxShown(rows: Planned['rows'], money: (amount: bigint) => Money) {
  return rows.map(({ position, code, net, tax, gross, supplyInfo }) => {
    const claimed = gross < 0n && supplyInfo ? { claimed: supplyInfo === 'held' } : {};
    return { row: position, code, net: money(net), tax: money(tax), gross: money(gross), ...claimed };
  });
}

export function settledOf({ paid, exchange }: Pick<Planned, 'paid' | 'exchange'>): Pick<CodingPlan, 'paid' | 'exchange'> {
  const exchanged = (gain?: bigint) => (gain ? { exchange: moneyIn(exchange.currency)(gain) } : {});
  return {
    paid: paid.map(({ position, kind, number, amount, currency, tax, taxCurrency }) => {
      const own = exchanged(exchange.rows.get(position));
      return { row: position, kind, number, amount: moneyIn(currency)(amount), tax: moneyIn(taxCurrency)(tax), ...own };
    }),
    ...exchanged(exchange.line),
  };
}

export async function shownPlan(database: Database, { tenant, line, parts, maxAgeDays, about, late = {}, digest = planDigest }: Asked): Promise<CodingPlan | Refused> {
  const planned = await onFirstOpenDay(late, (on) => planCoding(database, tenant, line, parts, maxAgeDays, about, on));
  if ('refused' in planned) return planned;
  const { date, booked, result, rows, paid } = planned;
  const taxed = rows.some(({ direction }) => direction !== 'none') || paid.some(({ dues }) => dues.length);
  const gstDay = taxed ? date : undefined;
  const booking = { date: booked, trueDate: date };
  const moved = booked === date ? undefined : await movedPlan(database, tenant, booking, result, gstDay);
  const money = moneyIn(planned.currency);
  return {
    plan: digest(line, planned),
    date: planned.date,
    amount: money(planned.amount),
    rate: planned.valued?.rate ?? null,
    entry: planned.lines.map(({ account, side, amount, currency = planned.currency }) => {
      const value = moneyIn(currency)(amount);
      return { code: planned.codes.get(account)!, name: planned.names.get(account)!, side, amount: value };
    }),
    tax: taxShown(planned.rows, money),
    ...settledOf(planned),
    ...(planned.transfer && { transfer: planned.transfer.shown }),
    contact: planned.contact ? { id: planned.contact.id ?? null, name: planned.contact.name } : null,
    note: planned.note ?? null,
    warnings: planned.warnings,
    hints: planned.hints,
    ...(moved && { moved }),
  };
}

export type Submission = Asked & { user: string; seen: string };

export async function submitCoding(
  database: Database,
  { tenant, user, line, parts, seen, maxAgeDays, about, late }: Submission,
): Promise<CodingSaved | Refused> {
  const saved = await saveCoding(database, tenant, line, parts, { by: { user }, now: new Date(), seen, maxAgeDays, late }, about);
  if ('refused' in saved) return saved;
  return { coding: { key: saved.key, state: 'pending' } };
}

type Undone = { tenant: string; user: string; line: string; key: string; late?: Late };

async function undoableCoding(database: Database, { tenant, line, key }: Omit<Undone, 'user' | 'late'>) {
  if (!isUuid(line)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    if (!(await storedLine(client, tenant, line))) return undefined;
    const { rows } = await client.query<{ state: CodingState; released: boolean; undone: boolean }>(
      `SELECT p.state, m.released_at IS NOT NULL AS released, EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
         AND r.reverses_posting_id = p.id AND r.state = 'booked') AS undone
       FROM bank_matches m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = $1 AND m.line_id = $2 AND p.external_id = $3`,
      [tenant, line, key],
    );
    return { coding: rows.at(0) };
  });
  if (!found) return undefined;
  const { coding } = found;
  if (coding?.undone) return { undone: true as const };
  if (!coding || coding.released) {
    return refused({ code: 'not_coded', message: 'the line has no coding with this key that counts' });
  }
  if (coding.state === 'pending') {
    return refused({ code: 'coding_pending', message: 'the coding is not booked yet: undo it once it is' });
  }
  const original = await planReversal(database, tenant, key);
  return 'refused' in original ? original : { original };
}

export async function planCodingUndo(
  database: Database,
  { late = {}, ...asked }: Omit<Undone, 'user'>,
): Promise<JournalUndoPlan | Refused | undefined> {
  const found = await undoableCoding(database, asked);
  if (!found || 'refused' in found) return found;
  return 'undone' in found ? {} : movedUndo(database, asked.tenant, found.original, late);
}

export async function submitUndo(
  database: Database,
  { tenant, user, line, key, late }: Undone,
): Promise<CodingUndone | Refused | undefined> {
  const found = await undoableCoding(database, { tenant, line, key });
  if (!found || 'refused' in found) return found;
  if ('undone' in found) return { undo: { state: 'booked' } };
  const { original } = found;
  const event = { tenant, at: new Date(), by: { user }, action: 'undone' as const, subject: line };
  const id = await saveReversal(database, tenant, original, (client) => record(client, event), late);
  if (typeof id !== 'string') return id;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ state: CodingState }>('SELECT state FROM postings WHERE tenant_id = $1 AND id = $2', [
      tenant,
      id,
    ]);
    return { undo: { state: rows[0].state } };
  });
}

type Row = Pick<NonNullable<LineCoding['coding']>, 'key' | 'state' | 'refusal' | 'note'> & {
  id: string;
  released: boolean;
  contactId: string | null;
  contactName: string | null;
  unheld: boolean;
  withdrawable: boolean;
  refund: boolean | null;
};

export async function lineCoding(
  database: Database,
  tenant: string,
  line: string,
  may: (permission: Permission) => boolean = () => false,
): Promise<LineCoding | undefined> {
  if (!isUuid(line)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT FROM bank_lines WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL', [
      tenant,
      line,
    ]);
    if (!found.rows.length) return undefined;
    const { rows } = await client.query<Row>(
      `SELECT p.id, p.external_id AS key, p.state, p.refusal, m.released_at IS NOT NULL AS released,
         m.note, m.contact_id AS "contactId", m.contact_name AS "contactName",
         m.released_at IS NULL AND ${notTakenBack('p')} AND ${codingUnheld('m')} AND k.held_on IS NULL AS unheld,
         m.released_at IS NULL AND ${notTakenBack('p')} AND k.held_on IS NOT NULL AND NOT ${codingClaimed('m')} AS withdrawable,
         (SELECT bool_and(r.gross < 0) FROM tax_rows r
          WHERE r.tenant_id = m.tenant_id AND r.match_id = m.id AND r.supply_info IS NOT NULL) AS refund
       FROM bank_matches m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       ${latestCodingSupply('m', 'm.id')}
       WHERE m.tenant_id = $1 AND m.line_id = $2 ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
      [tenant, line],
    );
    const latest = rows.at(0);
    if (!latest || (latest.released && latest.state !== 'refused')) return { coding: null };
    const entry = await client.query<{ code: string; name: string; side: 'debit' | 'credit'; amount: string; currency: string }>(
      `SELECT a.code, a.name, l.side, l.amount::text AS amount, l.currency
       FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
      [tenant, latest.id],
    );
    const undo = await client.query<{ state: CodingState; refusal: string | null }>(
      `SELECT state, refusal FROM postings WHERE tenant_id = $1 AND reverses_posting_id = $2
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [tenant, latest.id],
    );
    const other = await client.query<{ name: string; date: string; amount: string; currency: string }>(
      `SELECT a.name, v.line_date::text AS date, v.amount::text AS amount, v.currency
       FROM bank_matches m
       JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
       JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
       JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
       WHERE m.tenant_id = $1 AND m.posting_id = $2 AND m.line_id <> $3 AND m.released_at IS NULL`,
      [tenant, latest.id, line],
    );
    const converted = other.rows.at(0);
    const bank = await client.query<{ gone: boolean; changed: boolean; date: string; amount: string; currency: string }>(
      `SELECT l.gone_at IS NOT NULL AS gone, c.line_date::text AS date, c.amount::text AS amount, c.currency,
         (c.line_date, c.amount) IS DISTINCT FROM (v.line_date, v.amount) AS changed
       FROM bank_matches m
       JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
       JOIN bank_line_versions c ON c.tenant_id = m.tenant_id AND c.line_id = m.line_id AND c.number = m.line_version
       JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id AND ${current}
       WHERE m.tenant_id = $1 AND m.line_id = $2 AND m.released_at IS NULL`,
      [tenant, line],
    );
    const coded = bank.rows.at(0);
    const { key, state, refusal, note, contactId, contactName, unheld, withdrawable, refund } = latest;
    return {
      coding: {
        key,
        state,
        refusal,
        contact: contactId === null ? null : { id: contactId, name: contactName! },
        note,
        entry: entry.rows.map(({ currency, amount, ...line }) => ({ ...line, amount: moneyIn(currency)(amount) })),
        undo: undo.rows.at(0) ?? null,
        ...(converted && { converted: { name: converted.name, date: converted.date, amount: moneyIn(converted.currency)(converted.amount) } }),
        ...(coded?.gone && { gone: coded.gone }),
        ...(coded?.changed && !coded.gone && { was: { date: coded.date, amount: moneyIn(coded.currency)(coded.amount) } }),
        ...(unheld && may(recordSupply) ? { supplyWanted: true as const } : {}),
        ...(withdrawable && may(recordSupply) ? { supplyWithdrawable: true as const } : {}),
        ...(refund ? { refund: true as const } : {}),
      },
    };
  });
}
