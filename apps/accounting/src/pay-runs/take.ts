import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { insertReversal } from '../books/reversal.ts';
import type { Database } from '../database/database.ts';
import type { PayRole } from './accounts.ts';
import { chainOf, locked, payRunKey, retireReplaced, reversalTarget, standingReplacement, superseded, type Link } from './chain.ts';
import { abandoned } from './locked.ts';
import { contentHash, debitRoles, type PayRun } from './run.ts';

export type Answer = {
  state: 'SAVED' | 'HELD' | 'BOOKED' | 'REFUSED';
  reason: string;
  bookedDate?: string;
  reversalDate?: string;
};
export type Refusal =
  | 'NO_BOOKS'
  | 'CURRENCY_MISMATCH'
  | 'BEFORE_OPENING'
  | 'ID_IN_USE'
  | 'UNKNOWN_REPLACED'
  | 'NOT_STANDING';

export type Standing = {
  run: Pick<Link, 'lines' | 'posting'>;
  target: ReturnType<typeof reversalTarget>;
  superseded: boolean;
  waits: boolean;
  beforeOpening: boolean;
};

export function answerOf({ run, target, superseded, waits, beforeOpening }: Standing): Answer {
  const { posting } = run;
  const reversal = typeof target === 'object' ? target.reversal : null;
  const reversed = reversal?.state === 'booked' ? { reversalDate: reversal.date } : {};
  if (posting?.state === 'booked') return { state: 'BOOKED', reason: '', bookedDate: posting.date, ...reversed };
  const underWay = posting?.state === 'conflicted' || (posting?.state === 'pending' && posting.sent);
  if (superseded && !underWay) return { state: 'REFUSED', reason: 'REPLACED' };
  if (run.lines === 0) {
    const done = target === undefined || reversal?.state === 'booked';
    return done ? { state: 'BOOKED', reason: '', ...reversed } : { state: 'SAVED', reason: '' };
  }
  if (locked(posting) && !reversed.reversalDate) return { state: 'REFUSED', reason: 'PERIOD_LOCKED' };
  if (posting || waits || target === 'unanswered' || reversal?.state === 'refused') return { state: 'SAVED', reason: '' };
  return { state: 'HELD', reason: beforeOpening ? 'BEFORE_OPENING' : 'UNMAPPED_ROLE' };
}

async function queue(client: PoolClient, tenant: string, run: PayRun): Promise<void> {
  const target = run.replaces === null ? undefined : reversalTarget(await chainOf(client, tenant, run.replaces));
  if (target === 'unanswered') return;
  if (target?.reversal?.state === 'refused' && target.reversal.refusal !== abandoned) return;
  const { rows } = await client.query<{ role: PayRole; account: string }>(
    `SELECT DISTINCT ON (role) role, account_id AS account FROM payroll_accounts
     WHERE tenant_id = $1 ORDER BY role, seq DESC`,
    [tenant],
  );
  const lines = run.lines.map((line) => ({ ...line, account: rows.find(({ role }) => role === line.role)?.account }));
  if (lines.some(({ account }) => !account)) return;
  const reversal =
    target && (await insertReversal(client, tenant, { ...target.posting, key: payRunKey(target.id) })).id;
  if (lines.length === 0) return retireReplaced(client, tenant, run.id);
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, after_posting_id)
     VALUES ($1, $2, 'pay_run', $3, $4, $5)`,
    [tenant, posting, payRunKey(run.id), run.payDate, reversal ?? null],
  );
  for (const [position, { account, role, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, debitRoles.includes(role) ? 'debit' : 'credit', String(amount), run.currency],
    );
  }
}

async function standingOf(client: PoolClient, tenant: string, id: string, beforeOpening: boolean): Promise<Standing> {
  const [run, ...replaced] = await chainOf(client, tenant, id);
  return {
    run: run!,
    target: reversalTarget(replaced),
    superseded: await superseded(client, tenant, id),
    waits: await standingReplacement(client, tenant, id),
    beforeOpening,
  };
}

async function replacementProblem(client: PoolClient, tenant: string, replaces: string): Promise<Refusal | undefined> {
  const [replaced] = await chainOf(client, tenant, replaces);
  if (!replaced) return 'UNKNOWN_REPLACED';
  const standing =
    replaced.lines > 0 && !locked(replaced.posting) && !(await standingReplacement(client, tenant, replaces));
  return standing ? undefined : 'NOT_STANDING';
}

async function save(client: PoolClient, tenant: string, caller: string, run: PayRun, hash: string): Promise<void> {
  await client.query(
    `INSERT INTO pay_runs (tenant_id, id, content_sha256, pay_date, currency, caller, replaces)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [tenant, run.id, hash, run.payDate, run.currency, caller, run.replaces],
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
    const beforeOpening = run.lines.length > 0 && opened !== undefined && run.payDate <= opened;
    if (!kept.rows[0]) {
      const books = await client.query<{ currency: string }>(
        'SELECT home_currency AS currency FROM books WHERE tenant_id = $1',
        [tenant],
      );
      if (!books.rows[0]) return { refusal: 'NO_BOOKS' };
      if (books.rows[0].currency !== run.currency) return { refusal: 'CURRENCY_MISMATCH' };
      if (beforeOpening) return { refusal: 'BEFORE_OPENING' };
      const unreplaceable = run.replaces === null ? undefined : await replacementProblem(client, tenant, run.replaces);
      if (unreplaceable) return { refusal: unreplaceable };
      await save(client, tenant, caller, run, hash);
    }
    const before = await standingOf(client, tenant, run.id, beforeOpening);
    const open = !beforeOpening && !before.run.posting && !before.waits;
    if (open) await queue(client, tenant, run);
    return answerOf(await standingOf(client, tenant, run.id, beforeOpening));
  });
}
