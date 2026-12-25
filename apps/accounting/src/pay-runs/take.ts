import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import type { PayRole } from './accounts.ts';
import { contentHash, debitRoles, type PayRun } from './run.ts';

export type Booking = { state: State; date: string; refusal: string | null };
export type Answer = { state: 'SAVED' | 'HELD' | 'BOOKED' | 'REFUSED'; reason: string; bookedDate?: string };
export type Refusal = 'NO_BOOKS' | 'CURRENCY_MISMATCH' | 'BEFORE_OPENING' | 'ID_IN_USE';

export const payRunKey = (id: string) => `acc:pay-run/${id}`;

export function answerOf(booking: Booking | undefined, beforeOpening: boolean): Answer {
  if (!booking) return { state: 'HELD', reason: beforeOpening ? 'BEFORE_OPENING' : 'UNMAPPED_ROLE' };
  if (booking.state === 'booked') return { state: 'BOOKED', reason: '', bookedDate: booking.date };
  const locked = booking.state === 'refused' && booking.refusal?.startsWith('PERIOD_LOCKED');
  return locked ? { state: 'REFUSED', reason: 'PERIOD_LOCKED' } : { state: 'SAVED', reason: '' };
}

async function bookingOf(client: PoolClient, tenant: string, id: string): Promise<Booking | undefined> {
  const { rows } = await client.query<Booking>(
    `SELECT state, posting_date::text AS date, refusal FROM postings WHERE tenant_id = $1 AND external_id = $2
     ORDER BY created_at DESC LIMIT 1`,
    [tenant, payRunKey(id)],
  );
  return rows.at(0);
}

async function queue(client: PoolClient, tenant: string, run: PayRun): Promise<void> {
  const { rows } = await client.query<{ role: PayRole; account: string }>(
    `SELECT DISTINCT ON (role) role, account_id AS account FROM payroll_accounts
     WHERE tenant_id = $1 ORDER BY role, seq DESC`,
    [tenant],
  );
  const lines = run.lines.map((line) => ({ ...line, account: rows.find(({ role }) => role === line.role)?.account }));
  if (lines.some(({ account }) => !account)) return;
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'pay_run', $3, $4)`,
    [tenant, posting, payRunKey(run.id), run.payDate],
  );
  for (const [position, { account, role, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, debitRoles.includes(role) ? 'debit' : 'credit', String(amount), run.currency],
    );
  }
}

async function save(client: PoolClient, tenant: string, caller: string, run: PayRun, hash: string): Promise<void> {
  await client.query(
    'INSERT INTO pay_runs (tenant_id, id, content_sha256, pay_date, currency, caller) VALUES ($1, $2, $3, $4, $5, $6)',
    [tenant, run.id, hash, run.payDate, run.currency, caller],
  );
  for (const { role, amount, dueDate } of run.lines) {
    await client.query('INSERT INTO pay_run_lines (tenant_id, run_id, role, amount, due_date) VALUES ($1, $2, $3, $4, $5)', [
      tenant,
      run.id,
      role,
      String(amount),
      dueDate,
    ]);
  }
}

export async function takePayRun(
  database: Database,
  tenant: string,
  caller: string,
  run: PayRun,
): Promise<Answer | { refusal: Refusal }> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const hash = contentHash(run);
    const kept = await client.query<{ hash: string }>(
      'SELECT content_sha256 AS hash FROM pay_runs WHERE tenant_id = $1 AND id = $2',
      [tenant, run.id],
    );
    if (kept.rows[0] && kept.rows[0].hash !== hash) return { refusal: 'ID_IN_USE' };
    const opened = await openingDate(client, tenant);
    const beforeOpening = opened !== undefined && run.payDate <= opened;
    if (!kept.rows[0]) {
      const books = await client.query<{ currency: string }>(
        'SELECT home_currency AS currency FROM books WHERE tenant_id = $1',
        [tenant],
      );
      if (!books.rows[0]) return { refusal: 'NO_BOOKS' };
      if (books.rows[0].currency !== run.currency) return { refusal: 'CURRENCY_MISMATCH' };
      if (beforeOpening) return { refusal: 'BEFORE_OPENING' };
      await save(client, tenant, caller, run, hash);
    }
    if (!beforeOpening && !(await bookingOf(client, tenant, run.id))) await queue(client, tenant, run);
    return answerOf(await bookingOf(client, tenant, run.id), beforeOpening);
  });
}
