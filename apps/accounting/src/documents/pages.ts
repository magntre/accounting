import type { DocumentCredit, DocumentDetail, DocumentList, DocumentPayment, DocumentRow, DocumentShow, Money, TaxWriteOffs } from '../../../../libs/api/src/routes.ts';
import { cursorOf, placeOf } from '../bank/pages.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { reversalKey } from '../books/reversal.ts';
import { keyOf } from '../invoices/booking.ts';
import { bookingKey, disputedBooking, paidAlready } from './void.ts';
import { decimalsOf } from '../money.ts';
import { tidyName } from '../invoices/contacts.ts';
import { openPage, type Stored } from '../reports/owed.ts';
import { closingOn, creditedOn, creditsHeld, creditUndone } from './credited.ts';
import { writable } from './bad-debt.ts';
import { creditable, owedBack, standing } from './credits.ts';
import { historyOf } from './history.ts';
import { heldFor } from './held-use.ts';
import { billsToSetOff } from './set-off.ts';
import { addDocumentFiles, approveDrafts, recordSupply, removeDocumentFiles, readFiles, undoCodings, voidBills, voidInvoices, type Permission, readContacts, writeBillCredits, writeCredits, writeOffBillTax, payBills, releaseHeldInvoice } from '../web/permissions.ts';
import type { Kind } from './items.ts';
import { adjustedBy } from '../tax/adjustment.ts';
import { writeOffStands } from '../tax/written-off.ts';
import { notInBooks, voidRefused } from './unheld.ts';
import { writeOffsOf } from '../tax/write-off.ts';
import { supplyClaimed, supplyHeld, supplyWanted, taxGivenBack } from '../tax/supply.ts';
import { paymentsLeftOut } from '../invoices/set-aside.ts';
import { bookedAnew } from '../menu/dealt.ts';
import { isOffered } from '../menu/refused.ts';
import { keptBy } from './open-items.ts';

const documentsAPage = 100;
const documentsARequest = 1000;
const everyDate = '9999-12-31';

export type Held = Stored & { sent: boolean; credited: string };

export function shown({ id, number, party, date, dueDate, sent, currency, total, paid, credited, notBooked, leftOut, unheld, voidRefused, isVoid }: Held): DocumentRow {
  const money = (amount: bigint): Money => ({ amount: String(amount), currency });
  return {
    id,
    number,
    party,
    date,
    dueDate,
    sent,
    currency,
    decimals: decimalsOf(currency) ?? null,
    total: money(BigInt(total)),
    paid: money(BigInt(paid)),
    credited: money(BigInt(credited)),
    owing: money(leftOut || isVoid ? 0n : (unheld ? 0n : BigInt(total)) - BigInt(credited) - BigInt(paid)),
    notBooked: money(BigInt(notBooked)),
    ...(leftOut && { leftOut: true as const }),
    ...(unheld && { unheld: true as const }),
    ...(voidRefused && { voidRefused: true as const }),
    ...(isVoid && { isVoid: true as const }),
  };
}

export async function documentList(
  database: Database,
  tenant: string,
  kind: Kind,
  { before, show = 'open', search }: { before?: string; show?: DocumentShow; search?: string } = {},
  size = documentsAPage,
  most = documentsARequest,
): Promise<DocumentList> {
  const from = before === undefined ? undefined : placeOf(before);
  const rows = await database.withTenant(tenant, async (client) => {
    const found = await client.query<Held & { open: boolean }>(openPage, [tenant, everyDate, kind, from?.date ?? null, from?.id ?? null, most + 1, tidyName(search ?? '') || null]);
    return found.rows;
  });
  const found: Held[] = [];
  let looked = 0;
  while (looked < Math.min(rows.length, most) && found.length < size) {
    if (show === 'all' || (!rows[looked].leftOut && !rows[looked].isVoid && rows[looked].open === (show === 'open'))) found.push(rows[looked]);
    looked += 1;
  }
  return { documents: found.map(shown), next: looked < rows.length ? cursorOf(rows[looked - 1]) : null };
}

type Payment = {
  date: string;
  amount: string;
  from: DocumentPayment['from'];
  held: boolean;
  booked: DocumentPayment['booked'];
  refusal: string | null;
  lineId: string | null;
  account: string | null;
  lineDate: string | null;
  other: string | null;
  setOff: DocumentPayment['setOff'] | null;
  taxHeld: boolean;
  adjustedBy: DocumentPayment['adjustedBy'] | null;
  undoing: boolean;
  posting: string;
  note: string | null;
};

type Line = {
  description: string | null;
  code: string;
  name: string;
  taxCode: string | null;
  net: string;
  tax: string;
  gross: string;
};

type Facts = Held & {
  sourceId: string | null;
  supplyWanted: boolean;
  supplyWithdrawable: boolean;
  supplyHeld: boolean;
  heldOn: string | null;
  filed: boolean;
  contact: DocumentDetail['contact'];
  voidReason: string | null;
  voidedAt: Date | null;
  leftOutBy: { at: string; name: string; note: string } | null;
};

const booked = `CASE
    WHEN EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked') THEN 'reversed'
    WHEN p.state IN ('refused', 'conflicted') THEN 'not_booked'
    ELSE p.state END`;

const facts = `SELECT d.id, d.kind, d.number, d.party, d.document_date::text AS date, coalesce(s.due_date, d.due_date)::text AS "dueDate",
    d.currency, d.source_id AS "sourceId", ${notInBooks('d')} AS unheld, ${voidRefused('d')} AS "voidRefused", d.source_id IS NOT NULL AS sent, coalesce(sum(l.gross), 0)::text AS total,
    ${creditedOn('d')}::text AS credited,
    d.kind = 'bill' AND NOT ${notInBooks('d')}
      AND ${supplyWanted('d')} AS "supplyWanted",
    d.kind = 'bill' AND NOT ${notInBooks('d')} AND ${supplyHeld('d')} AND NOT ${supplyClaimed('d')} AND NOT ${taxGivenBack('d')} AS "supplyWithdrawable",
    d.kind = 'bill' AND ${supplyHeld('d')} AND NOT ${supplyWanted('d')} AS "supplyHeld",
    (SELECT h.held_on::text FROM supply_information h WHERE h.tenant_id = d.tenant_id AND h.document_id = d.id
      ORDER BY h.version DESC LIMIT 1) AS "heldOn",
    (SELECT json_build_object('email', c.email, 'country', c.country, 'addressLines', c.address_lines, 'taxNumber', c.tax_number)
      FROM contacts c WHERE c.tenant_id = d.tenant_id AND c.id = d.contact_id) AS contact,
    EXISTS (SELECT FROM file_links k WHERE k.tenant_id = d.tenant_id AND k.document_id = d.id AND k.removed_at IS NULL) AS filed,
    v.reason AS "voidReason", v.voided_at AS "voidedAt", d.removed_at IS NOT NULL AND v.document_id IS NULL AS "leftOut",
    (SELECT json_build_object('at', r.at, 'note', r.note,
      'name', coalesce((SELECT u.name FROM users u WHERE u.tenant_id = r.tenant_id AND u.id::text = r.by), r.by))
      FROM held_resolutions r WHERE r.tenant_id = d.tenant_id AND r.source_id = d.source_id AND r.resolution = 'left_out'
        AND d.removed_at IS NOT NULL ORDER BY r.seq DESC LIMIT 1) AS "leftOutBy"
  FROM documents d LEFT JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
  LEFT JOIN sent_invoices s ON s.tenant_id = d.tenant_id AND s.source_id = d.source_id
  LEFT JOIN document_voids v ON v.tenant_id = d.tenant_id AND v.document_id = d.id
  WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = $3 AND (d.removed_at IS NULL OR v.document_id IS NOT NULL OR d.source_id IS NOT NULL)
  GROUP BY d.tenant_id, d.id, s.due_date, v.document_id, v.reason, v.voided_at`;

const lineRows = `SELECT l.description, a.code, a.name, t.code AS "taxCode", l.net::text AS net, l.tax::text AS tax, l.gross::text AS gross
  FROM document_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  LEFT JOIN tax_rows t ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
  WHERE l.tenant_id = $1 AND l.document_id = $2 ORDER BY l.position`;

const reversal = `SELECT CASE state WHEN 'conflicted' THEN 'refused' ELSE state END AS state, refusal FROM postings
  WHERE tenant_id = $1 AND external_id = $2 AND kind = 'reversal'
  ORDER BY (state = 'refused'), created_at DESC, id DESC LIMIT 1`;

const approvedHere = {
  bill: 'SELECT FROM bill_drafts WHERE tenant_id = $1 AND id = $2 AND approved_at IS NOT NULL',
  invoice: 'SELECT FROM invoice_drafts WHERE tenant_id = $1 AND id = $2 AND approved_at IS NOT NULL',
};

const creditsOfBill = `SELECT FROM (${creditsHeld}) c WHERE c.tenant_id = $1 AND c.document_id = $2`;

const setOffAgainst = `(SELECT json_build_object('bill', o.id, 'number', o.number) FROM bank_matches m
    JOIN allocations b ON b.tenant_id = m.tenant_id AND b.match_id = m.id AND b.document_id <> $2
    JOIN documents o ON o.tenant_id = b.tenant_id AND o.id = b.document_id
    WHERE p.kind = 'set_off' AND m.tenant_id = p.tenant_id AND m.posting_id = p.id)`;

const paymentRows = `SELECT ${setOffAgainst} AS "setOff", p.kind = 'held_use' AS held, x.date::text AS date, x.amount::text AS amount, x.source AS "from",
    CASE WHEN z.note IS NOT NULL THEN 'dealt' ELSE ${booked} END AS booked, z.note, p.refusal,
    x.line_id AS "lineId", x.account, x.line_date::text AS "lineDate", x.other,
    EXISTS (SELECT FROM tax_dues d WHERE d.tenant_id = p.tenant_id AND d.posting_id = p.id
      AND ${writeOffStands('d')}) AS "taxHeld", ${adjustedBy('p')} AS "adjustedBy",
    EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'pending') AS undoing, p.id AS posting
  FROM (
    SELECT q.posting_date AS date, a.amount, CASE WHEN m.line_id IS NULL THEN 'other' ELSE 'bank' END AS source, m.posting_id,
      v.line_id, v.bank_account_id AS account, v.line_date, CASE WHEN m.line_id IS NULL THEN m.id END AS other
    FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
    LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
    JOIN postings q ON q.tenant_id = m.tenant_id AND q.id = m.posting_id
    WHERE a.tenant_id = $1 AND a.document_id = $2 AND q.state <> 'refused'
    UNION ALL
    SELECT i.paid_on, i.amount, 'sender', i.posting_id, NULL, NULL, NULL, NULL FROM invoice_payments i
    WHERE i.tenant_id = $1 AND i.document_id = $2 AND NOT ${bookedAnew('i')}
  ) x JOIN postings p ON p.tenant_id = $1 AND p.id = x.posting_id
  LEFT JOIN refused_dealt z ON z.tenant_id = p.tenant_id AND z.posting_id = p.id
  ORDER BY x.date, x.amount, x.posting_id`;

const creditRows = `SELECT c.id, c.number, c.credit_date::text AS date,
    coalesce(p.true_date, p.posting_date)::text AS received, c.reason, sum(x.gross)::text AS amount, sum(x.tax)::text AS tax,
    NULLIF(c.kind, 'credit') AS kind,
    CASE WHEN p.state IN ('refused', 'conflicted') THEN 'not_booked' ELSE p.state END AS booked,
    EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'pending') AS undoing,
    c.posting_id AS posting, ${closingOn('p')} AS closing
  FROM credit_notes c
  JOIN credit_lines x ON x.tenant_id = c.tenant_id AND x.credit_id = c.id
  JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id
  WHERE c.tenant_id = $1 AND c.document_id = $2 AND NOT ${creditUndone('p')}
  GROUP BY c.tenant_id, c.id, p.tenant_id, p.id ORDER BY c.credit_date, c.created_at, c.id`;

const posting = `SELECT id, CASE state WHEN 'conflicted' THEN 'refused' ELSE state END AS state, refusal,
    CASE WHEN true_date IS NOT NULL THEN posting_date::text END AS "bookedOn" FROM postings
  WHERE tenant_id = $1 AND external_id = $2 AND kind = $3
  ORDER BY (state = 'refused'), created_at DESC, id DESC LIMIT 1`;

export function writeOffActions(found: Iterable<TaxWriteOffs>): DocumentDetail['actions'] {
  const all = [...found];
  const actions: DocumentDetail['actions'] = [];
  if (all.some(({ writable }) => writable.length)) actions.push('write_off_tax');
  if (all.some(({ written }) => written.some(({ undoable }) => undoable))) actions.push('undo_write_off');
  return actions;
}

export function actionsOf(
  may: (permission: Permission) => boolean,
  payments: (Pick<DocumentPayment, 'from' | 'booked'> & { undoing?: boolean })[],
  supply: { wanted: boolean; withdrawable: boolean },
  filed: boolean,
  voidable?: typeof voidBills | typeof voidInvoices,
  credit?: typeof writeCredits | typeof writeBillCredits,
  refund = false,
): DocumentDetail['actions'] {
  const actions: DocumentDetail['actions'] = [];
  if (voidable && may(voidable)) actions.push('void');
  if (credit && may(credit)) actions.push('credit');
  if (may(writeCredits) && refund) actions.push('refund');
  if (may(undoCodings) && payments.some((payment) => payment.from !== 'sender' && payment.booked === 'booked' && !payment.undoing)) {
    actions.push('undo_payment');
  }
  if (may(recordSupply) && supply.wanted) actions.push('supply_information');
  if (may(recordSupply) && supply.withdrawable) actions.push('withdraw_supply_information');
  if (may(addDocumentFiles)) actions.push('add_file');
  if (may(removeDocumentFiles) && filed) actions.push('remove_file');
  return actions;
}

const rebookable = ({ state, refusal }: DocumentDetail['booking']) => state === 'refused' && !refusal?.startsWith('ALREADY_REVERSED');

export async function documentDetail(
  database: Database,
  tenant: string,
  kind: Kind,
  id: string,
  may: (permission: Permission) => boolean,
  now = new Date(),
): Promise<DocumentDetail | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query<Facts>(facts, [tenant, id, kind]);
    if (!found.rows.length) return undefined;
    const { sourceId, supplyWanted, supplyWithdrawable, supplyHeld: invoiceHeld, heldOn, filed, contact, voidReason, voidedAt, leftOutBy, ...held } = found.rows[0];
    const lines = (await client.query<Line>(lineRows, [tenant, id])).rows;
    const payments = (await client.query<Payment>(paymentRows, [tenant, id])).rows;
    const leftOut = sourceId === null ? [] : await paymentsLeftOut(client, tenant, sourceId);
    const credits = (await client.query<Record<'id' | 'number' | 'date' | 'received' | 'reason' | 'amount' | 'tax', string> & Pick<DocumentCredit, 'booked'> & { kind: NonNullable<DocumentCredit['kind']> | null; undoing: boolean; posting: string; closing: { tax: string; box: boolean; currency: string } | null }>(
      creditRows,
      [tenant, id],
    )).rows;
    const key = sourceId === null ? bookingKey(kind, id) : keyOf('inv', sourceId);
    const posted = (await client.query<DocumentDetail['booking'] & { id: string; bookedOn: string | null }>(posting, [tenant, key, kind])).rows.at(0);
    const { id: postingId, bookedOn, ...booking } = posted ?? { id: '', state: 'none' as const, refusal: null, bookedOn: null };
    const again = booking.state === 'refused' && kind === 'bill' && may(approveDrafts) &&
      (await isOffered(client, tenant, postingId, 'bill'));
    const voidKey = sourceId === null ? bookingKey(kind, id) : undefined;
    const settled = voidKey !== undefined && !(await client.query(disputedBooking, [tenant, voidKey, reversalKey(voidKey)])).rowCount;
    const ours = sourceId === null && (await client.query(approvedHere[kind], [tenant, id])).rowCount! > 0;
    const approved = settled && ours;
    const mayVoid = kind === 'bill' ? voidBills : voidInvoices;
    const raisedHere = kind === 'invoice' && ours;
    const carriedIn = sourceId === null && !ours
      ? (await client.query<NonNullable<DocumentDetail['carriedIn']>>(`SELECT ${keptBy} AS kept FROM documents d WHERE d.tenant_id = $1 AND d.id = $2`, [tenant, id])).rows[0]
      : undefined;
    const paidNow = approved && (await client.query(paidAlready, [tenant, id])).rowCount! > 0;
    const undone = voidedAt === null ? undefined
      : (await client.query<DocumentDetail['booking']>(reversal, [tenant, reversalKey(bookingKey(kind, id))])).rows.at(0);
    const voided = voidedAt === null ? null
      : { at: voidedAt.toISOString(), reason: voidReason!, booking: undone ?? { state: 'none' as const, refusal: null } };
    const { currency } = held;
    const money = (amount: string | bigint): Money => ({ amount: String(amount), currency });
    const sum = (amounts: string[]) => amounts.reduce((total, amount) => total + BigInt(amount), 0n);
    const crediting = kind === 'bill' ? writeBillCredits : writeCredits;
    const stands = !voided && !held.leftOut && may(crediting) ? await standing(client, tenant, id, kind) : undefined;
    const standingNow = stands && !('refused' in stands) ? stands : undefined;
    const credit = standingNow && creditable(standingNow) ? crediting : undefined;
    const credited = credits.length > 0 && (await client.query(creditsOfBill, [tenant, id])).rowCount! > 0;
    const paidIn = (states: DocumentPayment['booked'][]) =>
      String(sum(payments.filter((payment) => states.includes(payment.booked)).map(({ amount }) => amount)));
    const debt = standingNow && writable(standingNow);
    const writeOff = kind === 'invoice' && may(writeCredits) && !!standingNow && standingNow.currency === standingNow.home &&
      !standingNow.lines.some(({ pending }) => pending) && !!debt && debt.most > 0n && !debt.overCredited;
    const writeOffs = kind === 'bill' ? await writeOffsOf(client, tenant, id, may(writeOffBillTax)) : new Map<string, TaxWriteOffs>();
    const writeOffsOn = (posting: string) => writeOffs.has(posting) ? { writeOffs: writeOffs.get(posting)! } : {};
    const offsettable = kind === 'bill' && may(payBills) ? await billsToSetOff(client, tenant, id.toLowerCase(), now) : [];
    const held_ = kind === 'invoice' && may(writeCredits) ? await heldFor(client, tenant, id.toLowerCase()) : [];
    const history = await historyOf(client, { tenant, id, key, kind, currency, fileNames: may(readFiles) });
    return {
      history,
      ...shown({ ...held, paid: paidIn(['booked', 'pending']), notBooked: paidIn(['not_booked']) }),
      ...(voided && !held.voidRefused && { owing: money(0n) }),
      contact: may(readContacts) ? contact : null,
      reference: null,
      note: null,
      net: money(sum(lines.map(({ net }) => net))),
      tax: money(sum(lines.map(({ tax }) => tax))),
      ...(offsettable.length && { setOffs: offsettable.map(({ owed, ...other }) => ({ ...other, owed: money(owed) })) }),
      ...(held_.length && { held: held_ }),
      lines: lines.map(({ description, code, name, taxCode, net, tax, gross }) => ({
        description,
        quantity: null,
        unitPrice: null,
        account: { code, name },
        taxCode,
        net: money(net),
        tax: money(tax),
        gross: money(gross),
      })),
      ...(bookedOn && booking.state !== 'refused' && voidedAt === null && { bookedOn }),
      ...(raisedHere && { raisedHere }),
      ...(carriedIn && { carriedIn }),
      linesKept: { descriptions: lines.some(({ description }) => description !== null), quantities: false },
      payments: payments.map(({ date, amount, from, booked, refusal, lineId, account, lineDate, other, setOff, held: fromHeld, adjustedBy: credit, undoing, posting, note }) => ({
        date,
        amount: money(amount),
        from,
        booked,
        refusal,
        ...(note && { note }),
        bankLine: lineId === null ? null : { id: lineId, account: account!, date: lineDate! },
        ...(other && { id: other }),
        ...(setOff && { setOff }),
        ...(fromHeld && { held: true as const }),
        ...(credit && { adjustedBy: credit }),
        ...(undoing && { undoing: true as const }),
        ...writeOffsOn(posting),
      })),
      credits: credits.map(({ amount, tax, posting, received, undoing, closing, kind: of, ...credit }) =>
        ({ ...credit, ...(of && { kind: of }), ...(closing && (closing.box || closing.tax !== '0') && { closing: { tax: { amount: closing.tax, currency: closing.currency }, box: closing.box } }), ...(undoing && { undoing: true as const }), ...(received !== credit.date && { received }), amount: money(amount), tax: money(tax), ...writeOffsOn(posting) })),
      booking,
      ...(again && { bookAgain: postingId }),
      voided,
      ...(leftOutBy && { leftOutBy }),
      ...(invoiceHeld && { taxInvoice: { heldOn } }),
      ...(leftOut.length && {
        paymentsLeftOut: leftOut.map(({ payment, amount, date, by, at, note }) => ({ payment, amount: money(amount), date, by, at: at.toISOString(), note })),
      }),
      actions: held.leftOut ? [] : voided
        ? may(mayVoid) && settled && rebookable(voided.booking) ? ['void'] : []
        : [
          ...actionsOf(may, payments.filter((payment) => !payment.taxHeld && !payment.adjustedBy), { wanted: supplyWanted, withdrawable: supplyWithdrawable }, filed, approved && booking.state !== 'pending' && !paidNow && !credited ? mayVoid : undefined, credit, !!standingNow && owedBack(standingNow)),
          ...writeOffActions(writeOffs.values()),
          ...(writeOff ? ['write_off_debt' as const] : []),
          ...(kind === 'bill' && held.number === '' && may(approveDrafts) ? ['add_number' as const] : []),
          ...(leftOut.length && may(releaseHeldInvoice) ? ['book_left_out' as const] : []),
          ...(may(crediting) && credits.some(({ booked }) => booked === 'booked') ? ['undo_credit' as const] : []),
        ],
    };
  });
}
