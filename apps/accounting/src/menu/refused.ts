import type { PoolClient } from 'pg';
import { codeToTell, refusalReason, unnamedRefusal } from '../../../../libs/api/src/refusals.ts';
import type { Holding, RefusedBookings, RefusedBrief, RefusedStep } from '../../../../libs/api/src/routes.ts';
import { payRunName } from '../../../../libs/api/src/pay-run-name.ts';
import { decimalsOf, formatAmount } from '../money.ts';
import { payRunPrefix } from '../pay-runs/chain.ts';
import { namingColumns, namingOf, type NamingRow } from '../pay-runs/naming.ts';
import { returnKey } from '../tax/filing.ts';
import { addedPrefix } from '../books/opening-balances.ts';
import { addedOpening, postingsWhere, waitsForSomebody } from '../books/unsettled.ts';
import { unsettledTo } from '../reports/reports.ts';
import { ownKey, typedInvoice } from '../documents/unheld.ts';
import { stillOwed } from '../invoices/record.ts';

type Stopped = {
  id: string;
  key: string;
  kind: string;
  date: string;
  state: 'refused' | 'conflicted';
  refusal: string | null;
};

export type Subject = Partial<NamingRow> & {
  kind: string;
  reversal: boolean;
  line: string | null;
  journal: string | null;
  run: string | null;
  paidOn?: string | null;
  from: string | null;
  to: string | null;
  number: string | null;
  party: string | null;
  document: string | null;
  ofBill?: boolean | null;
  unsold?: boolean | null;
  typed?: boolean | null;
  gstMove?: boolean | null;
};

const stopped = `${postingsWhere(`p.state IN ('refused', 'conflicted')`)}
  WHERE ${waitsForSomebody}`;

const unsold = (document: string) => `EXISTS (SELECT FROM sent_invoices s
    JOIN postings x ON x.tenant_id = s.tenant_id AND x.external_id = s.sale_key AND x.state = 'refused'
    WHERE s.tenant_id = ${document}.tenant_id AND s.source_id = ${document}.source_id AND NOT EXISTS (SELECT FROM postings y
      WHERE y.tenant_id = x.tenant_id AND y.external_id = x.external_id AND y.state <> 'refused'))`;

const names: Record<string, string> = {
  opening: 'Opening balances',
  reversal: 'Reversal',
  bank: 'Bank line',
  invoice: 'Invoice',
  bill: 'Bill',
  payment: 'Payment',
  return: 'GST return',
  pay_run: 'Pay run',
  journal: 'Journal',
  credit: 'Credit note',
  paid_other: 'Bill payment',
  set_off: 'Set-off',
  refund: 'Refund',
  held_use: 'Use of money held',
  tax_writeoff: 'GST not claimed',
};

const again: Record<string, string> = {
  invoice: 'Book it on the Held invoices page.',
  opening: 'Book the opening balances again.',
  opening_added: 'Add those opening balances again if they are still missing.',
  gst_move: 'Move it again on the Opening balances page.',
  gst_move_back: 'Take the move back again on the Opening balances page.',
  bank: 'Code the bank line again.',
  journal: 'Enter the journal again.',
  payment: 'Book its invoice first, on the Held invoices page.',
  pay_run: 'Correct the pay run in the payroll system.',
  credit: 'Enter the credit note again.',
  void: 'Void the bill again.',
  void_invoice: 'Void the invoice again.',
  paid_other: 'Record the payment on the bill again if it is still missing.',
  set_off: 'Set the credit off against the bill again if it is still missing.',
  refund: 'Record the refund on the invoice again if it is still missing.',
  held_use: 'Use the money held on the invoice again if it is still missing.',
  tax_writeoff: 'Write off the GST on the bill again.',
};

const inWords = (day: string) =>
  new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(day));

const payRunTotal = ({ amount, currency }: { amount: string; currency: string }) => `${formatAmount(BigInt(amount), currency)} ${currency}`;

export function whatOf(subject: Omit<Subject, 'document'>): string {
  const { kind, reversal, line, journal, run, paidOn, from, to, number, party, ofBill, gstMove } = subject;
  const name = gstMove ? 'Move of GST on unpaid invoices and bills' : (names[kind] ?? kind);
  const credit = `Credit note on ${ofBill ? 'bill' : 'invoice'}`;
  const about = { payment: 'Payment for invoice', credit, paid_other: 'Payment of bill', set_off: 'Set-off on bill', refund: 'Refund of invoice', held_use: 'Money held, used on invoice' }[kind] ?? name;
  const invoice = number === null ? name : `${about} ${number || 'with no number'}, ${party}`;
  const what = line
    ? `${names.bank}: ${line}`
    : journal
      ? `${name}: ${journal}`
      : run && paidOn
        ? `${name} ${payRunName({ payDate: paidOn, ...namingOf(subject) }, inWords, payRunTotal)}`
        : from && to
          ? `${name}, ${inWords(from)} to ${inWords(to)}`
          : invoice;
  if (!reversal) return what;
  return `Reversal of ${/^[A-Z][a-z]/.test(what) ? what[0]!.toLowerCase() + what.slice(1) : what}`;
}

const subjects = `WITH asked AS (
    SELECT p.id, p.kind = 'reversal' AS reversal, o.id AS posted, o.kind, o.external_id AS key, coalesce(o.true_date, o.posting_date) AS day
    FROM postings p JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = coalesce(p.reverses_posting_id, p.id)
    WHERE p.tenant_id = $1 AND p.id = ANY($2::uuid[])),
  paid AS (
    SELECT posting_id, document_id FROM invoice_payments
      WHERE tenant_id = $1 AND posting_id IN (SELECT posted FROM asked WHERE kind = 'payment')
    UNION ALL SELECT posting_id, document_id FROM credit_notes
      WHERE tenant_id = $1 AND posting_id IN (SELECT posted FROM asked WHERE kind = 'credit')
    UNION ALL SELECT m.posting_id, l.document_id FROM asked a
      JOIN bank_matches m ON m.tenant_id = $1 AND m.posting_id = a.posted AND a.kind IN ('paid_other', 'refund', 'set_off', 'held_use')
      JOIN allocations l ON l.tenant_id = m.tenant_id AND l.match_id = m.id AND l.position = 1
    UNION ALL SELECT a.posted, d.id FROM asked a JOIN documents d ON d.tenant_id = $1
      AND a.kind = 'invoice' AND d.kind = 'invoice' AND d.removed_at IS NULL AND d.document_date = a.day
      AND a.key = 'acc:inv/' || left(encode(sha256(convert_to(d.source_id, 'UTF8')), 'hex'), 32) || '/1'
    UNION ALL SELECT a.posted, d.id FROM asked a JOIN documents d ON d.tenant_id = $1
      AND a.kind = 'bill' AND a.key = 'acc:bill/' || d.id || '/1'
    UNION ALL SELECT a.posted, d.id FROM asked a JOIN documents d ON d.tenant_id = $1
      AND a.kind = 'invoice' AND d.kind = 'invoice' AND a.key = 'acc:inv/' || d.id || '/1')
  SELECT a.id, a.kind, a.reversal, v.description AS line, j.reason AS journal, r.id AS run, r.pay_date::text AS "paidOn", r.currency, ${namingColumns('r')},
    t.period_start::text AS "from", t.period_end::text AS "to", d.number, d.party, d.id AS document, d.kind = 'bill' AS "ofBill", ${unsold('d')} AS unsold,
    d.kind = 'invoice' AND ${typedInvoice('d')} AS typed,
    a.kind = 'opening' AND starts_with(a.key, '${addedPrefix}') AND (SELECT count(*) = 2
        AND count(*) FILTER (WHERE c.role = 'tax_pending') = 1 AND count(*) FILTER (WHERE c.role IN ('tax', 'opening_balances')) = 1
      FROM posting_lines x JOIN accounts c ON c.tenant_id = x.tenant_id AND c.id = x.account_id
      WHERE x.tenant_id = $1 AND x.posting_id = a.posted) AS "gstMove"
  FROM asked a
  LEFT JOIN bank_matches m ON m.tenant_id = $1 AND m.posting_id = a.posted AND m.leg = 1
  LEFT JOIN bank_line_versions v ON v.tenant_id = $1 AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = $1 AND j.posting_id = a.posted
  LEFT JOIN pay_runs r ON r.tenant_id = $1 AND a.kind = 'pay_run' AND a.key = '${payRunPrefix}' || r.id
  LEFT JOIN tax_returns t ON t.tenant_id = $1 AND a.kind = 'return' AND a.key = '${returnKey('')}' || t.id::text
  LEFT JOIN paid k ON k.posting_id = a.posted
  LEFT JOIN documents d ON d.tenant_id = $1 AND d.id = k.document_id`;

export function explain({ kind, state, refusal }: Pick<Stopped, 'kind' | 'state' | 'refusal'>) {
  if (state === 'conflicted') {
    return {
      reason: 'The ledger already holds a different entry under the reference of this booking.',
      action: 'Ask your operator to compare the books with the ledger.',
    };
  }
  const locked = /^PERIOD_LOCKED through (\d{4}-\d{2}-\d{2})/.exec(refusal ?? '')?.[1];
  const said = refusalReason(refusal, inWords);
  const reason = locked
    ? `The period is closed through ${inWords(locked)}.`
    : refusal?.startsWith('ALREADY_REVERSED')
      ? 'The entry was already reversed in the ledger.'
      : said === unnamedRefusal ? ['The ledger did not take it.', codeToTell(refusal)].filter(Boolean).join(' ') : `The ledger did not take it: ${said}.`;
  return { reason, action: again[kind] ?? 'Ask your operator: nothing is booked for it.' };
}

function offered(step: RefusedStep, canDeal: boolean): string {
  if (step === 'invoice') return 'Book it again. Nothing is owed on it until the books take it.';
  if (step === 'bill') return 'Book it again, or void the bill if it should not be in the books.';
  return `${step === 'payment' ? 'Try to book it' : 'Book it again'}${canDeal ? ', or mark it as dealt with if it is already entered' : ''}.`;
}

function stepFor(state: Stopped['state'], subject: Subject | undefined): RefusedStep | undefined {
  if (state !== 'refused' || !subject || subject.reversal) return undefined;
  if (subject.kind === 'journal') return 'journal';
  if (subject.kind === 'invoice') return subject.typed ? 'invoice' : undefined;
  if (subject.kind === 'payment') return subject.unsold === false ? 'payment' : undefined;
  if (subject.kind === 'credit') return subject.ofBill ? 'bill_credit' : 'invoice_credit';
  if (subject.kind === 'bill' && subject.document) return 'bill';
  if (subject.kind === 'return') return 'rounding';
  if (subject.kind === 'pay_run' && subject.run) return 'pay_run';
  return undefined;
}

const enteredBill = `p.kind = 'bill' AND EXISTS (SELECT FROM documents d
  WHERE d.tenant_id = p.tenant_id AND d.kind = p.kind AND d.removed_at IS NULL AND p.external_id = ${ownKey('d')})`;

const dealtByHand = `(p.kind IN ('journal', 'credit') OR p.kind = 'payment'
  AND EXISTS (SELECT FROM invoice_payments i JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id
    WHERE i.tenant_id = p.tenant_id AND i.posting_id = p.id AND NOT ${unsold('d')}))`;

const recordedOnItsPage = ['paid_other', 'refund', 'set_off', 'held_use'];

const recorded = `(p.kind IN ('${recordedOnItsPage.join(`', '`)}') OR ${addedOpening('p')})`;

const onlyOffered = { bill: enteredBill, return: `p.kind = 'return'`, pay_run: `p.kind = 'pay_run'`, recorded };

export async function isOffered(client: PoolClient, tenant: string, posting: string, of?: keyof typeof onlyOffered): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT FROM ${stopped} AND p.id = $2 AND p.state = 'refused' AND ${of ? onlyOffered[of] : dealtByHand}`,
    [tenant, posting],
  );
  return rowCount === 1;
}

export async function countRefused(client: PoolClient, tenant: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${stopped}`, [tenant]);
  return rows[0]!.count;
}

export async function holdingUpTo(client: PoolClient, tenant: string, to: string): Promise<Holding[]> {
  const { rows } = await client.query<Pick<Stopped, 'id' | 'kind' | 'date'> & Pick<Holding, 'state'>>(
    `SELECT p.id, p.kind, p.posting_date::text AS date, p.state ${unsettledTo} ORDER BY p.posting_date, p.created_at, p.id LIMIT 10`,
    [tenant, to],
  );
  const said = await client.query<Subject & { id: string }>(subjects, [tenant, rows.map(({ id }) => id)]);
  const about = new Map(said.rows.map((subject) => [subject.id, subject]));
  return rows.map(({ id, kind, date, state }) => {
    const subject = about.get(id);
    return { what: subject ? whatOf(subject) : (names[kind] ?? kind), date, state };
  });
}

const kindOf = ({ kind, reversal, gstMove }: Subject) =>
  whatOf({ kind, reversal, gstMove, line: null, journal: null, run: null, from: null, to: null, number: null, party: null });

export async function listRefused(client: PoolClient, tenant: string): Promise<RefusedBookings> {
  const { total, found } = await refusedOnes(client, tenant);
  return { total, bookings: found.map(({ booking }) => booking) };
}

export async function briefRefused(client: PoolClient, tenant: string): Promise<RefusedBrief> {
  const { total, found } = await refusedOnes(client, tenant);
  return {
    total,
    bookings: found.map(({ kind, booking: { date, amounts, state, reason, action } }) => ({
      kind,
      date,
      amounts,
      state,
      reason,
      action,
    })),
  };
}

async function refusedOnes(client: PoolClient, tenant: string) {
  const { rows } = await client.query<Stopped & { total: number }>(
    `SELECT count(*) OVER ()::int AS total, p.id, p.external_id AS key, p.kind, p.posting_date::text AS date, p.state, p.refusal
     FROM ${stopped} ORDER BY p.posting_date, p.created_at, p.id LIMIT 100`,
    [tenant],
  );
  const totals = await client.query<{ posting: string; currency: string; amount: string }>(
    `SELECT posting_id AS posting, currency, sum(amount)::text AS amount FROM posting_lines
     WHERE tenant_id = $1 AND posting_id = ANY($2::uuid[]) AND side = 'debit' GROUP BY posting_id, currency
     ORDER BY currency`,
    [tenant, rows.map(({ id }) => id)],
  );
  const said = await client.query<Subject & { id: string }>(subjects, [tenant, rows.map(({ id }) => id)]);
  const about = new Map(said.rows.map((subject) => [subject.id, subject]));
  const owed = new Set<string>();
  for (const { id, kind } of rows) {
    if (kind === 'payment' && (await stillOwed(client, tenant, id))) owed.add(id);
  }
  const found = rows.map((posting) => {
    const { id, key, date, state } = posting;
    const amounts = totals.rows
      .filter((total) => total.posting === id)
      .map(({ currency, amount }) => ({ total: { amount, currency }, decimals: decimalsOf(currency) ?? null }));
    const subject = about.get(id);
    const what = subject ? whatOf(subject) : (names[posting.kind] ?? posting.kind);
    const bill = subject?.kind === 'bill' ? subject.document : null;
    const invoice = subject?.kind === 'invoice' && subject.typed ? subject.document : null;
    const voidKind = bill ? 'void' : invoice ? 'void_invoice' : undefined;
    const voiding = voidKind && subject!.reversal && !posting.refusal?.startsWith('ALREADY_REVERSED');
    const moveStep = subject?.gstMove ? (subject.reversal ? 'gst_move_back' : 'gst_move') : undefined;
    const added = posting.kind === 'opening' && key.startsWith(addedPrefix);
    const why = explain({ ...posting, kind: voiding ? voidKind : (moveStep ?? (added ? 'opening_added' : posting.kind)) });
    const step = stepFor(state, subject);
    const canDeal = step !== 'invoice' && step !== 'bill' && step !== 'rounding' && step !== 'pay_run' && !owed.has(id);
    const separate = added || recordedOnItsPage.includes(posting.kind);
    const next = step
      ? { step, action: offered(step, canDeal), ...(canDeal && { canDeal }) }
      : state === 'refused' && separate && { action: `${why.action} Then mark this line as dealt with.`, canDeal: true };
    const kind = subject ? kindOf(subject) : (names[posting.kind] ?? posting.kind);
    const booking = { posting: id, key, date, what, amounts, state, ...why, ...next, ...(bill && { bill }), ...(invoice && { invoice }), ...(subject?.run && { payRun: subject.run }) };
    return { kind, booking };
  });
  return { total: rows[0]?.total ?? 0, found };
}
