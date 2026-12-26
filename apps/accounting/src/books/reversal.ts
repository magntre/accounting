import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import { refused, type Refused } from '../refusal.ts';
import { reversible } from '../fx/carried.ts';
import { heldIn } from '../fx/movements.ts';
import { bookingDay, type Booking, type Late } from './first-open-day.ts';
import { lockPostings } from './opening-balances.ts';

export type Original = {
  id: string;
  key: string;
  kind: 'opening' | 'reversal' | 'bank' | 'invoice' | 'payment' | 'return' | 'pay_run' | 'journal' | 'bill' | 'credit' | 'paid_other';
  date: string;
  state: State;
  lines: number;
  refusedAsReversed: string | null;
  result?: boolean;
  undone?: boolean;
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
}

export function judgeReversalByHand({ kind }: Pick<Original, 'kind'>): Refused | undefined {
  if (kind === 'return') return refused({ code: 'return_posting', message: 'the rounding of a filed return stays' });
  if (kind === 'bank') return refused({ code: 'bank_posting', message: 'a bank posting is undone with bank undo' });
  if (kind === 'invoice' || kind === 'payment') {
    return refused({ code: 'sent_posting', message: 'an invoice another system sent is corrected there' });
  }
  if (kind === 'bill') return refused({ code: 'bill_posting', message: 'a bill is not reversed by hand: it would stay owed' });
  if (kind === 'credit') return refused({ code: 'credit_posting', message: 'a credit note is not reversed by hand' });
  if (kind === 'pay_run') return refused({ code: 'pay_run_posting', message: 'a pay run is corrected by the payroll system' });
}

export async function planReversal(database: Database, tenant: string, key: string): Promise<Original | Refused> {
  const original = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Original>(
      `SELECT p.id, p.external_id AS key, p.kind, p.posting_date::text AS date, p.state,
         (SELECT count(*)::int FROM posting_lines l WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS lines,
         (SELECT r.refusal FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.refusal LIKE 'ALREADY_REVERSED%' LIMIT 1) AS "refusedAsReversed",
         EXISTS (SELECT FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id AND a.type IN ('income', 'expense')) AS result,
         EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state <> 'refused') AS undone
       FROM postings p WHERE p.tenant_id = $1 AND p.external_id = $2 AND p.state <> 'refused'`,
      [tenant, key],
    );
    return rows.at(0);
  });
  return judgeReversal(original) ?? original!;
}

async function liveId(client: PoolClient, tenant: string, key: string): Promise<string | undefined> {
  const live = `SELECT id FROM postings WHERE tenant_id = $1 AND external_id = $2 AND state <> 'refused'`;
  return (await client.query<{ id: string }>(live, [tenant, key])).rows.at(0)?.id;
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
    return { id: (await liveId(client, tenant, key))!, added: false };
  }
  await client.query(
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     SELECT tenant_id, $2, position, account_id, CASE side WHEN 'debit' THEN 'credit' ELSE 'debit' END, amount, currency
     FROM posting_lines WHERE tenant_id = $1 AND posting_id = $3`,
    [tenant, id, original.id],
  );
  await client.query(
    `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, kind, net, tax, gross, home_net, home_tax,
       home_gross)
     SELECT tenant_id, gen_random_uuid(), tax_row_id, $2, due_date, kind, -net, -tax, -gross, -home_net, -home_tax,
       -home_gross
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

async function movedSince(client: PoolClient, tenant: string, { id, key }: Original): Promise<Refused | undefined> {
  const { rows } = await client.query<{ account: string; currency: string; date: string; foreign: string; home: string }>(
    `SELECT m.account_id AS account, m.currency, m.moved_on::text AS date, m.foreign_amount::text AS foreign,
       m.home_amount::text AS home
     FROM money_movements m
     WHERE m.tenant_id = $1 AND m.posting_id = $2 AND NOT EXISTS (SELECT FROM postings r
       WHERE r.tenant_id = $1 AND r.external_id = $3 AND r.state <> 'refused')`,
    [tenant, id, reversalKey(key)],
  );
  for (const movement of rows) {
    const undone = { foreign: BigInt(movement.foreign), home: BigInt(movement.home) };
    if (undone.foreign < 0n) continue;
    const { balances } = await heldIn(client, tenant, movement);
    if (!reversible(balances, undone)) {
      const message = `${movement.currency} from this money has been paid out since: undo that first`;
      return refused({ code: 'spent', message });
    }
  }
}

export async function saveReversal(
  database: Database,
  tenant: string,
  original: Original,
  also?: (client: PoolClient) => Promise<void>,
  late: Late = {},
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const done = await liveId(client, tenant, reversalKey(original.key));
    if (done) return done;
    const booking = bookingDay(original.date, late);
    if ('refused' in booking) return booking;
    const spent = await movedSince(client, tenant, original);
    if (spent) return spent;
    const { id, added } = await insertReversal(client, tenant, { ...original, ...booking });
    if (added) await also?.(client);
    return id;
  });
}
