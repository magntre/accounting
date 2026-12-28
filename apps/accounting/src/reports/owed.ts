import { creditsOnceBooked } from '../documents/credited.ts';
import { sameName } from '../invoices/contacts.ts';
import type { AgeKey, Money, Owed, OwedDocument, OwedSide } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import type { Kind } from '../documents/items.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { billBookedAfter, bookedLater, lateRows, type LateRow } from './booked-later.ts';
import { books } from './reports.ts';
import { readRows, type ChartAccount, type Read, type Reads } from './trial-balance.ts';
import { dealtWith } from '../menu/dealt.ts';
import { inForce, notInBooks, hasVoid, voidRefused } from '../documents/unheld.ts';

export const ages: readonly AgeKey[] = ['notDue', 'to30', 'to60', 'to90', 'over90'];

export type Stored = {
  id: string;
  kind: Kind;
  number: string;
  party: string;
  date: string;
  dueDate: string | null;
  currency: string;
  total: string;
  paid: string;
  notBooked: string;
  leftOut?: boolean;
  unheld?: boolean;
  voidRefused?: boolean;
  isVoid?: boolean;
  refusedTotal?: string | null;
};

export type Control = ChartAccount & { role: string | null };

export const mostDocuments = 10_000;

const roles = { invoice: 'receivable', bill: 'payable' } as const;

export function ageOf(at: string, from: string): AgeKey {
  const days = (Date.parse(`${at}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days <= 0) return 'notDue';
  if (days <= 30) return 'to30';
  if (days <= 60) return 'to60';
  return days <= 90 ? 'to90' : 'over90';
}

const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
const money = (amount: bigint, currency: string): Money => ({ amount: String(amount), currency });
const added = <Key>(sums: Map<Key, bigint>, key: Key, amount: bigint) => sums.set(key, (sums.get(key) ?? 0n) + amount);

function side(kind: Kind, stored: Stored[], chart: Control[], read: Read, date: string, late: LateRow[]): OwedSide {
  const account = chart.find(({ role }) => role === roles[kind]);
  const ofSide = stored
    .filter((document) => document.kind === kind)
    .sort((a, b) => compare(a.party, b.party) || compare(a.date, b.date) || compare(a.number, b.number));
  const open = ofSide.filter(({ refusedTotal, total, paid, notBooked }) => !refusedTotal || [total, paid, notBooked].some((amount) => BigInt(amount) !== 0n));
  const notInBooks = ofSide.flatMap(({ id, number, party, currency, refusedTotal }) =>
    refusedTotal ? [{ id, number, party, decimals: decimalsOf(currency) ?? null, total: money(BigInt(refusedTotal), currency) }] : []);
  const sums = new Map<string, bigint>();
  const byAge = new Map<string, bigint>();
  const unbooked = new Map<string, bigint>();
  const listed = open.map(({ id, number, party, date: dated, dueDate, currency, total, paid, notBooked, voidRefused, unheld }) => {
    const owing = BigInt(total) - BigInt(paid);
    const age = ageOf(date, dueDate ?? dated);
    added(sums, currency, owing);
    added(byAge, `${currency} ${age}`, owing);
    added(unbooked, currency, BigInt(notBooked));
    const document: OwedDocument = {
      id,
      number,
      date: dated,
      dueDate,
      age,
      currency,
      decimals: decimalsOf(currency) ?? null,
      total: money(BigInt(total), currency),
      paid: money(BigInt(paid), currency),
      owing: money(owing, currency),
      notBooked: money(BigInt(notBooked), currency),
      ...(voidRefused && { voidRefused: true as const }),
      ...(unheld && { unheld: true as const }),
    };
    return { party, document };
  });
  const contacts = Map.groupBy(listed, ({ party }) => party);
  const booked = new Map<string, bigint>();
  const sign = kind === 'invoice' ? 1n : -1n;
  for (const row of read.rows) {
    if (row.account_id !== account?.ledgerAccount) continue;
    added(booked, row.currency, sign * (BigInt(row.debits) - BigInt(row.credits)));
  }
  const currencies = [...new Set([...sums.keys(), ...booked.keys()])].sort();
  const later = bookedLater(late.filter(({ role }) => role === roles[kind]), kind === 'bill');
  return {
    ...(later && { bookedLater: later }),
    ...(notInBooks.length && { notInBooks }),
    code: account?.code ?? null,
    contacts: [...contacts].map(([name, held]) => ({ name, documents: held.map(({ document }) => document) })),
    totals: [...sums.keys()].sort().map((currency) => ({
      currency,
      decimals: decimalsOf(currency) ?? null,
      notDue: money(byAge.get(`${currency} notDue`) ?? 0n, currency),
      to30: money(byAge.get(`${currency} to30`) ?? 0n, currency),
      to60: money(byAge.get(`${currency} to60`) ?? 0n, currency),
      to90: money(byAge.get(`${currency} to90`) ?? 0n, currency),
      over90: money(byAge.get(`${currency} over90`) ?? 0n, currency),
      owing: money(sums.get(currency)!, currency),
      notBooked: money(unbooked.get(currency)!, currency),
    })),
    control: currencies.map((currency) => {
      const [ledger, documents] = [booked.get(currency) ?? 0n, sums.get(currency) ?? 0n];
      return {
        currency,
        decimals: decimalsOf(currency) ?? null,
        ledger: money(ledger, currency),
        documents: money(documents, currency),
        difference: money(ledger - documents, currency),
      };
    }),
  };
}

export function buildOwed(
  stored: Stored[],
  chart: Control[],
  read: Read,
  date: string,
  late: LateRow[] = [],
): Pick<Owed, 'receivable' | 'payable'> {
  return { receivable: side('invoice', stored, chart, read, date, late), payable: side('bill', stored, chart, read, date, late) };
}

export const reversedBy = (posting: string, id = 'id') => `EXISTS (SELECT FROM postings r WHERE r.tenant_id = ${posting}.tenant_id
  AND r.reverses_posting_id = ${posting}.${id} AND r.state = 'booked' AND r.posting_date <= $2)`;

export const unbookedStates = `('refused', 'conflicted')`;

const everReversed = (posting: string) => `EXISTS (SELECT FROM postings r WHERE r.tenant_id = ${posting}.tenant_id
  AND r.reverses_posting_id = ${posting}.id AND r.state = 'booked')`;

const payments = (only: (row: 'a' | 'i') => string, when = '<= $2', reversed = reversedBy) => `
    SELECT a.document_id, a.amount, p.state NOT IN ${unbookedStates} AS booked, false AS refused, p.posting_date AS day FROM allocations a
      JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
      JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
      WHERE a.tenant_id = $1${only('a')} AND p.posting_date ${when} AND NOT ${reversed('p')}
        AND p.state <> 'refused'
    UNION ALL
    SELECT i.document_id, i.amount, p.state NOT IN ${unbookedStates}, NOT payment_not_refused(i), i.paid_on FROM invoice_payments i
      JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
      WHERE i.tenant_id = $1${only('i')} AND i.paid_on ${when} AND NOT ${reversed('p')}
        AND NOT ${dealtWith('i')}`;

export const paidAfter = `SELECT document_id AS id, min(day)::text AS day
  FROM (${payments((row) => ` AND ${row}.document_id = ANY($3::uuid[])`, '> $2', everReversed)}) later
  WHERE booked GROUP BY document_id`;

const creditedBy = `(SELECT coalesce(sum(c.gross), 0) FROM (${creditsOnceBooked}) c
  WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id AND c.posting_date <= $2 AND NOT ${reversedBy('c', 'posting_id')})`;

const sums = `sum(amount) FILTER (WHERE booked) AS amount, sum(amount) FILTER (WHERE NOT booked) AS unbooked,
  bool_or(NOT booked AND NOT refused) AS waiting`;

const listed = `d.id, d.kind, d.number, d.party, d.document_date::text AS date, coalesce(s.due_date, d.due_date)::text AS "dueDate",
    d.currency, d.removed_at IS NOT NULL AND NOT void.refused AND NOT void.listed AS "leftOut", void.refused AS "voidRefused",
    void.listed AND NOT void.refused AS "isVoid", sale.unheld`;

const sentBy = `LEFT JOIN sent_invoices s ON s.tenant_id = d.tenant_id AND s.source_id = d.source_id`;

const standing = (documents: string) => `SELECT ${listed}, d.source_id IS NOT NULL AS sent, coalesce(line.total, 0)::text AS total,
    credit.total::text AS credited,
    coalesce(paid.amount, 0)::text AS paid, coalesce(paid.unbooked, 0)::text AS "notBooked",
    (d.removed_at IS NULL OR void.refused) AND line.total IS NOT NULL
      AND (sale.unheld OR line.total - credit.total <> coalesce(paid.amount, 0) OR paid.waiting IS TRUE) AS open
  FROM (${documents}) d
  ${sentBy}
  CROSS JOIN LATERAL (SELECT ${voidRefused('d')} AS refused, ${hasVoid('d')} AS listed) void
  CROSS JOIN LATERAL (SELECT ${notInBooks('d')} AS unheld) sale
  CROSS JOIN LATERAL (SELECT sum(l.gross) AS total FROM document_lines l
    WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id) line
  CROSS JOIN LATERAL (SELECT ${creditedBy} AS total) credit
  CROSS JOIN LATERAL (SELECT ${sums}
    FROM (${payments((row) => ` AND ${row}.document_id = d.id`)}) own) paid
  ORDER BY d.document_date DESC, d.id DESC`;

const unsettled = inForce(`document_date <= $2
      AND (settled_on IS NULL OR settled_on > $2) AND NOT ${billBookedAfter('documents', '$2')}`);

const counted = `CASE WHEN unheld THEN 0 ELSE total::numeric END - credited::numeric`;

const openRows = `SELECT id, kind, number, party, date, "dueDate", currency, credited, (${counted})::text AS total, paid, "notBooked", unheld,
    CASE WHEN unheld THEN (total::numeric - credited::numeric)::text END AS "refusedTotal"
  FROM (${standing(unsettled)}) d WHERE open`;

const owes = `(NOT unheld OR credited::numeric <> 0 OR paid::numeric <> 0 OR "notBooked"::numeric <> 0)`;

export const everyOpenOn = `${openRows} AND ${owes}`;

export const openOn = `${openRows}
  LIMIT ${mostDocuments + 1}`;

const held = (where: string) => inForce(`document_date <= $2 AND ${where}`);

const newest = 'ORDER BY document_date DESC, id DESC LIMIT $6';

const asked = `document_date <= $2 AND kind = $3
      AND (document_date, id) < (coalesce($4::date, 'infinity'), coalesce($5::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'))
      AND ($7::text IS NULL OR strpos(${sameName('number')}, lower($7)) > 0
        OR strpos(${sameName('party')}, lower($7)) > 0
        OR contact_id IN (SELECT c.id FROM contacts c
          WHERE c.tenant_id = $1 AND strpos(${sameName('c.name')}, lower($7)) > 0))`;

const listable = `(SELECT * FROM documents WHERE tenant_id = $1 AND (removed_at IS NULL OR source_id IS NOT NULL) AND ${asked} ${newest})
  UNION ALL (SELECT * FROM documents WHERE tenant_id = $1 AND source_id IS NULL AND removed_at IS NOT NULL
    AND id IN (SELECT document_id FROM document_voids WHERE tenant_id = $1) AND ${asked} ${newest})`;

export const openPage = standing(`SELECT * FROM (${listable}) listable ${newest}`);

export const openOfContact = `SELECT * FROM (${standing(held('contact_id = $3'))}) d
  WHERE open ORDER BY date DESC, id DESC LIMIT $4`;

export const openedOn = `SELECT p.posting_date::text AS date FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening'
  AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
    AND r.reverses_posting_id = p.id AND r.state = 'booked')`;

export async function owed(database: Database, ledger: Reads, tenant: string, date: string): Promise<Owed | Refused> {
  const held = await books<Control>(database, tenant, date);
  if ('refused' in held) return held;
  const { ledgerId, currency, chart, unsettled, closedThrough } = held;
  const { opened, stored, late } = await database.withTenant(tenant, async (client) => ({
    opened: (await client.query<{ date: string }>(openedOn, [tenant])).rows.at(0)?.date,
    stored: (await client.query<Stored>(openOn, [tenant, date])).rows,
    late: await lateRows(client, tenant, date),
  }));
  if (opened && date < opened) return refused({ code: 'before_opening', message: `the books start on ${opened}` });
  if (stored.length > mostDocuments) return refused({ code: 'too_large', message: 'too many documents are open to list' });
  const controls = chart.filter(({ role }) => role === roles.invoice || role === roles.bill);
  const read = await readRows(ledger, { tenant, ledgerId, date, chart: controls });
  return {
    date,
    currency,
    oneMoment: read.oneMoment,
    final: read.final,
    ...buildOwed(stored, controls, read, date, late),
    unsettled,
    closedThrough,
  };
}
