import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import { refused, type Refused } from '../refusal.ts';
import { reversible } from '../fx/carried.ts';
import { stillUsed } from '../documents/held-standing.ts';
import { heldIn } from '../fx/movements.ts';
import { bookingDay, type Booking, type Late } from './first-open-day.ts';
import { lockPostings } from './opening-balances.ts';
import { creditUndone } from '../documents/credited.ts';
import { adjustedBy } from '../tax/adjustment.ts';
import type { CreditKind } from '../documents/credited.ts';
import { writeOffStands } from '../tax/written-off.ts';

export type Original = {
  id: string;
  key: string;
  kind: 'opening' | 'reversal' | 'bank' | 'invoice' | 'payment' | 'return' | 'pay_run' | 'journal' | 'bill' | 'credit' | 'paid_other' | 'set_off' | 'refund' | 'held_use' | 'tax_writeoff';
  date: string;
  state: State;
  lines: number;
  refusedAsReversed: string | null;
  result?: boolean;
  undone?: boolean;
  disputed?: boolean;
};

export const reversalKey = (key: string) => `${key}/void`;

export function judgeReversal(original: Original | undefined): Refused | undefined {
  if (!original) return refused({ code: 'no_posting', message: 'there is no posting with this key' });
  if (original.kind === 'reversal') {
    return refused({ code: 'reversal', message: 'a reversal is not reversed: book what it undid anew' });
  }
  if (original.refusedAsReversed) {
    const message = `the ledger will not take a reversal of it: ${original.refusedAsReversed}`;
    return refused({ code: 'already_reversed', message });
  }
  if (original.state !== 'booked') {
    return refused({ code: 'not_booked', message: `only a booked posting is reversed, and this one is ${original.state}` });
  }
  if (original.disputed) return disputedReversal();
}

function disputedReversal(): Refused {
  const message = 'the books did not take its reversal, as they hold another entry under that key: an operator has to settle it';
  return refused({ code: 'conflicted', message });
}

export function judgeReversalByHand({ kind }: Pick<Original, 'kind'>): Refused | undefined {
  if (kind === 'return') return refused({ code: 'return_posting', message: 'the rounding of a filed return stays' });
  if (kind === 'bank') return refused({ code: 'bank_posting', message: 'a bank posting is undone with bank undo' });
  if (kind === 'invoice' || kind === 'payment') {
    return refused({ code: 'sent_posting', message: 'an invoice another system sent is corrected there' });
  }
  if (kind === 'bill') return refused({ code: 'bill_posting', message: 'a bill is not reversed by hand: it would stay owed' });
  if (kind === 'credit') return refused({ code: 'credit_posting', message: 'a credit note is not reversed by hand' });
  if (kind === 'tax_writeoff') return refused({ code: 'write_off_posting', message: 'a write-off of tax is undone on the bill' });
  if (kind === 'pay_run') return refused({ code: 'pay_run_posting', message: 'a pay run is corrected by the payroll system' });
}

export async function planReversal(database: Database, tenant: string, key: string): Promise<Original | Refused> {
  const original = await database.withTenant(tenant, (client) => originalOf(client, tenant, key));
  return judgeReversal(original) ?? original!;
}

export async function originalOf(client: PoolClient, tenant: string, key: string): Promise<Original | undefined> {
  const { rows } = await client.query<Original>(
    `SELECT p.id, p.external_id AS key, p.kind, p.posting_date::text AS date, p.state,
       (SELECT count(*)::int FROM posting_lines l WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS lines,
       (SELECT r.refusal FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND r.refusal LIKE 'ALREADY_REVERSED%' LIMIT 1) AS "refusedAsReversed",
       EXISTS (SELECT FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
         WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id AND a.type IN ('income', 'expense')) AS result,
       EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND r.state <> 'refused') AS undone,
       EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND r.state = 'conflicted') AS disputed
     FROM postings p WHERE p.tenant_id = $1 AND p.external_id = $2 AND p.state <> 'refused'`,
    [tenant, key],
  );
  return rows.at(0);
}

async function livePosting(client: PoolClient, tenant: string, key: string): Promise<{ id: string; state: string } | undefined> {
  const live = `SELECT id, state FROM postings WHERE tenant_id = $1 AND external_id = $2 AND state <> 'refused'`;
  return (await client.query<{ id: string; state: string }>(live, [tenant, key])).rows.at(0);
}

export async function insertReversal(
  client: PoolClient,
  tenant: string,
  original: Pick<Original, 'id' | 'key' | 'date'> & Partial<Pick<Booking, 'trueDate'>>,
): Promise<{ id: string; added: boolean }> {
  const key = reversalKey(original.key);
  const id = randomUUID();
  const { rowCount } = await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id, true_date)
     VALUES ($1, $2, 'reversal', $3, $4, $5, $6)
     ON CONFLICT (tenant_id, external_id) WHERE state <> 'refused' DO NOTHING`,
    [tenant, id, key, original.date, original.id, original.trueDate ?? null],
  );
  if (!rowCount) {
    return { id: (await livePosting(client, tenant, key))!.id, added: false };
  }
  await client.query(
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     SELECT tenant_id, $2, position, account_id, CASE side WHEN 'debit' THEN 'credit' ELSE 'debit' END, amount, currency
     FROM posting_lines WHERE tenant_id = $1 AND posting_id = $3`,
    [tenant, id, original.id],
  );
  await client.query(
    `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, kind, net, tax, gross, home_net, home_tax,
       home_gross, reduces_id, closing)
     SELECT tenant_id, gen_random_uuid(), tax_row_id, $2, due_date, kind, -net, -tax, -gross, -home_net, -home_tax,
       -home_gross, reduces_id, closing
     FROM tax_dues WHERE tenant_id = $1 AND posting_id = $3`,
    [tenant, id, original.id],
  );
  await client.query(
    `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount,
       rate_quoted, rate_quote, rate_date, rate_source)
     SELECT tenant_id, $2, account_id, currency, $4, -foreign_amount, -home_amount,
       rate_quoted, rate_quote, rate_date, rate_source
     FROM money_movements WHERE tenant_id = $1 AND posting_id = $3`,
    [tenant, id, original.id, original.date],
  );
  return { id, added: true };
}

async function writtenOff(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT o.id FROM tax_dues d JOIN tax_write_offs o ON o.tenant_id = d.tenant_id AND o.due_id = coalesce(d.reduces_id, d.id)
     WHERE d.tenant_id = $1 AND d.posting_id = $2 AND ${writeOffStands('d')} ORDER BY o.created_at DESC LIMIT 1`,
    [tenant, id],
  );
  if (!rows[0]) return undefined;
  const message = `tax of this is written off: undo write-off ${rows[0].id} first`;
  return refused({ code: 'written_off', message, value: rows[0].id });
}

const creditName = ({ number, kind }: { number: string; kind: CreditKind }) =>
  ({ credit: `credit note ${number}`, bad_debt: 'the bad debt write-off', recovery: 'the bad debt recovery' })[kind];

async function adjusted(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ credit: { id: string; number: string } | null; kind: CreditKind | null }>(
    `SELECT a.credit, n.kind FROM (SELECT p.tenant_id, ${adjustedBy('p')} AS credit FROM postings p WHERE p.tenant_id = $1 AND p.id = $2) a
     LEFT JOIN credit_notes n ON n.tenant_id = a.tenant_id AND n.id = (a.credit ->> 'id')::uuid`,
    [tenant, id],
  );
  const { credit, kind } = rows[0] ?? {};
  if (!credit || !kind) return undefined;
  const message = `undo ${creditName({ ...credit, kind })} first: it changed the GST of this`;
  return refused({ code: 'credit_adjusted', message, value: credit.id });
}

async function creditUsed(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const made = (posting: string) => `coalesce(${posting}.made_at, ${posting}.created_at)`;
  const { rows } = await client.query<{ credit: { id: string; number: string; kind: CreditKind } | null; money: string | null; kind: CreditKind }>(
    `SELECT
       (SELECT json_build_object('id', l.id, 'number', l.number, 'kind', l.kind) FROM credit_notes l
          JOIN postings q ON q.tenant_id = l.tenant_id AND q.id = l.posting_id AND q.state <> 'refused' AND NOT ${creditUndone('q')}
          WHERE l.tenant_id = n.tenant_id AND l.document_id = n.document_id AND ${made('q')} > ${made('p')}
          ORDER BY ${made('q')} DESC LIMIT 1) AS credit,
       coalesce(
         (SELECT CASE WHEN a.amount < 0 THEN 'returned' ELSE 'paid' END FROM allocations a
            JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
            JOIN postings k ON k.tenant_id = m.tenant_id AND k.id = m.posting_id AND k.state <> 'refused'
            WHERE a.tenant_id = n.tenant_id AND a.document_id = n.document_id AND ${made('k')} > ${made('p')}
              AND (a.amount < 0 OR n.kind = 'recovery' OR EXISTS (SELECT FROM tax_dues d WHERE d.tenant_id = p.tenant_id AND d.posting_id = p.id))
            ORDER BY a.amount LIMIT 1),
         (SELECT 'paid' FROM invoice_payments i
            JOIN postings k ON k.tenant_id = i.tenant_id AND k.id = i.posting_id AND k.state <> 'refused' AND NOT ${creditUndone('k')}
            WHERE i.tenant_id = n.tenant_id AND i.document_id = n.document_id AND ${made('k')} > ${made('p')}
              AND (n.kind = 'recovery' OR EXISTS (SELECT FROM tax_dues d WHERE d.tenant_id = p.tenant_id AND d.posting_id = p.id))
            LIMIT 1)) AS money,
       n.kind
     FROM credit_notes n JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id
     WHERE n.tenant_id = $1 AND n.posting_id = $2`,
    [tenant, id],
  );
  const { credit, money, kind } = rows[0]!;
  if (credit !== null) {
    return refused({ code: 'later_credit', message: `undo ${creditName(credit)} first: it was recorded after this one`, value: credit.id });
  }
  if (money === 'returned') {
    return refused({ code: 'refunded', message: 'money has been refunded or set off since this credit note: undo that first' });
  }
  if (money === 'paid' && kind === 'recovery') {
    return refused({ code: 'paid_since', message: 'money has been counted against what this recovery restored: undo that payment first' });
  }
  if (money === 'paid') {
    return refused({ code: 'paid_since', message: 'a payment since this credit note counted on its tax: undo that payment first' });
  }
}

async function movedSince(client: PoolClient, tenant: string, { id, key }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ account: string; currency: string; date: string; foreign: string; home: string; canOwe: boolean }>(
    `SELECT m.account_id AS account, m.currency, m.moved_on::text AS date, m.foreign_amount::text AS foreign,
       m.home_amount::text AS home,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = $1 AND b.account_id = m.account_id AND b.can_owe) AS "canOwe"
     FROM money_movements m
     WHERE m.tenant_id = $1 AND m.posting_id = $2 AND NOT EXISTS (SELECT FROM postings r
       WHERE r.tenant_id = $1 AND r.external_id = $3 AND r.state <> 'refused')`,
    [tenant, id, reversalKey(key)],
  );
  for (const movement of rows) {
    const undone = { foreign: BigInt(movement.foreign), home: BigInt(movement.home) };
    if (undone.foreign < 0n || movement.canOwe) continue;
    const { balances } = await heldIn(client, tenant, movement);
    if (!reversible(balances, undone)) {
      const message = `${movement.currency} from this money has been paid out since: undo that first`;
      return refused({ code: 'spent', message });
    }
  }
}

async function answered(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ date: string }>(
    `SELECT v.line_date::text AS date FROM bank_transfers t
     JOIN bank_matches m ON m.tenant_id = t.tenant_id AND m.posting_id = t.posting_id AND m.released_at IS NULL
     JOIN postings p ON p.tenant_id = t.tenant_id AND p.id = t.posting_id AND p.state NOT IN ('refused', 'conflicted')
     JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
     WHERE t.tenant_id = $1 AND t.answers_posting_id = $2 AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state NOT IN ('refused', 'conflicted'))
       AND EXISTS (SELECT FROM money_movements c WHERE c.tenant_id = t.tenant_id AND c.posting_id = t.posting_id)
     LIMIT 1`,
    [tenant, id],
  );
  if (!rows[0]) return undefined;
  const message = `the other side of this transfer is coded, on the line of ${rows[0].date}: take that back first`;
  return refused({ code: 'answered', message, value: rows[0].date });
}

async function usedSince(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const { rowCount } = await client.query(
    `SELECT FROM bank_matches m
     JOIN money_held_use u ON u.tenant_id = m.tenant_id AND u.held_match_id = m.id
     WHERE m.tenant_id = $1 AND m.posting_id = $2 AND ${stillUsed('u')} LIMIT 1`,
    [tenant, id],
  );
  if (rowCount) return refused({ code: 'used', message: 'money held from this line has been used on an invoice or given back since: undo that first' });
}

async function refundedSince(client: PoolClient, tenant: string, { id }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ number: string }>(
    `SELECT d.number FROM bank_matches m
     JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id AND a.amount > 0
     JOIN documents d ON d.tenant_id = a.tenant_id AND d.id = a.document_id
     WHERE m.tenant_id = $1 AND m.posting_id = $2 AND m.released_at IS NULL
       AND EXISTS (SELECT FROM allocations x JOIN bank_matches n
         ON n.tenant_id = x.tenant_id AND n.id = x.match_id AND n.released_at IS NULL
         WHERE x.tenant_id = a.tenant_id AND x.document_id = a.document_id AND x.amount < 0)
     LIMIT 1`,
    [tenant, id],
  );
  if (rows.length) {
    return refused({ code: 'refunded', message: `money paid on ${rows[0].number || 'a bill with no number'} has been refunded since: undo the refund first` });
  }
}

export async function saveReversal(
  database: Database,
  tenant: string,
  original: Original,
  also?: (client: PoolClient) => Promise<void>,
  late: Late = {},
  first?: (client: PoolClient) => Promise<Refused | undefined>,
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const done = await livePosting(client, tenant, reversalKey(original.key));
    if (done) return done.state === 'conflicted' ? disputedReversal() : done.id;
    const booking = bookingDay(original.date, late);
    if ('refused' in booking) return booking;
    const held =
      (await first?.(client)) ??
      (await writtenOff(client, tenant, original)) ??
      (original.kind === 'credit' ? await creditUsed(client, tenant, original) : await adjusted(client, tenant, original)) ??
      (await answered(client, tenant, original)) ??
      (await movedSince(client, tenant, original)) ??
      (await refundedSince(client, tenant, original)) ??
      (await usedSince(client, tenant, original));
    if (held) return held;
    const { id, added } = await insertReversal(client, tenant, { ...original, ...booking });
    if (added) await also?.(client);
    return id;
  });
}
