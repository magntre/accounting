import type { PoolClient } from 'pg';
import type { PayRunDetail, PayRunList, PayRunRef, PayRunState, PayRunSummary } from '../../../../libs/api/src/routes.ts';
import { openingDate } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { namingColumns, namingOf, type NamingRow } from './naming.ts';
import { payRoles, type PayRole } from './accounts.ts';
import { debitRoles } from './run.ts';
import { answerOf, notPosted, standingsOf, type Standing, openingHolds } from './take.ts';

const listed = 100;

export function stateOf(standing: Standing): PayRunState {
  const { run, waits, beforeOpening } = standing;
  if (run.posting?.state === 'booked') return run.reversal?.state === 'booked' ? 'reversed' : 'booked';
  const { state, reason } = answerOf(standing);
  if (state === 'REFUSED') return 'replaced';
  if (state === 'BOOKED') return 'cancels';
  if (state === 'HELD') return reason === 'BEFORE_OPENING' || beforeOpening ? 'held_opening' : 'held_account';
  const failed = notPosted(standing);
  if (!failed) return 'on_the_way';
  if (waits && run.posting?.state === 'refused') return 'replaced';
  return failed === 'CONFLICTED' ? 'conflicted' : 'refused';
}

type Row = NamingRow & { id: string; payDate: string; replaces: string | null; lines: number; cost: string };

const runColumns = `r.id, r.pay_date::text AS "payDate", r.currency, r.replaces, ${namingColumns('r')},
  (SELECT count(*)::int FROM pay_run_lines l WHERE l.tenant_id = r.tenant_id AND l.run_id = r.id) AS lines,
  (SELECT coalesce(sum(l.amount), 0)::text FROM pay_run_lines l
   WHERE l.tenant_id = r.tenant_id AND l.run_id = r.id AND l.role = ANY($2)) AS cost`;

async function standings(client: PoolClient, tenant: string, rows: Row[]): Promise<Standing[]> {
  const opened = await openingDate(client, tenant);
  return standingsOf(
    client,
    tenant,
    rows.map(({ id, payDate, lines }) => ({ id, beforeOpening: openingHolds(opened, payDate, lines) })),
  );
}

const summary = (row: Row, standing: Standing): PayRunSummary => ({
  id: row.id,
  payDate: row.payDate,
  ...namingOf(row),
  state: stateOf(standing),
  cost: { amount: row.cost, currency: row.currency },
  decimals: decimalsOf(row.currency),
});

export async function payRunList(database: Database, tenant: string): Promise<PayRunList> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Row & { total: number }>(
      `SELECT ${runColumns}, count(*) OVER ()::int AS total FROM pay_runs r WHERE r.tenant_id = $1
       ORDER BY r.pay_date DESC, r.id DESC LIMIT ${listed}`,
      [tenant, debitRoles],
    );
    const found = await standings(client, tenant, rows);
    return { runs: rows.map((row, at) => summary(row, found[at]!)), total: rows[0]?.total ?? 0 };
  });
}

export async function payRunDetail(database: Database, tenant: string, id: string): Promise<PayRunDetail | undefined> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT ${runColumns} FROM pay_runs r WHERE r.tenant_id = $1 AND r.id = $3`,
      [tenant, debitRoles, id],
    );
    const row = rows[0];
    if (!row) return undefined;
    const [standing] = await standings(client, tenant, rows);
    const { posting, reversal } = standing!.run;
    const booked = posting?.state === 'booked' ? posting : null;
    const lines = await client.query<{ role: PayRole; amount: string; dueDate: string | null }>(
      `SELECT role, amount::text, due_date::text AS "dueDate" FROM pay_run_lines WHERE tenant_id = $1 AND run_id = $2 ORDER BY array_position($3::text[], role)`,
      [tenant, id, payRoles],
    );
    const entry = booked
      ? await client.query<{ code: string | null; name: string; side: 'debit' | 'credit'; amount: string; currency: string }>(
          `SELECT a.code, a.name, l.side, l.amount::text, l.currency FROM posting_lines l
           JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
          [tenant, booked.id],
        )
      : undefined;
    const related = await client.query<NamingRow & { id: string; payDate: string; earlier: boolean }>(
      `SELECT r.id, r.pay_date::text AS "payDate", r.currency, ${namingColumns('r')}, r.id IS NOT DISTINCT FROM $3 AS earlier FROM pay_runs r
       WHERE r.tenant_id = $1 AND (r.id = $3 OR r.replaces = $2) ORDER BY r.pay_date, r.id`,
      [tenant, id, row.replaces],
    );
    const refs = (earlier: boolean) =>
      related.rows.filter((ref) => ref.earlier === earlier).map((ref): PayRunRef => ({ id: ref.id, payDate: ref.payDate, ...namingOf(ref) }));
    return {
      ...summary(row, standing!),
      bookedDate: booked?.date ?? null,
      reversedDate: reversal?.state === 'booked' ? reversal.date : null,
      lines: lines.rows.map(({ role, amount, dueDate }) => ({ role, amount: { amount, currency: row.currency }, dueDate })),
      entry: entry?.rows.map(({ code, name, side, amount, currency }) => ({ code, name, side, amount: { amount, currency } })) ?? null,
      replaces: refs(true)[0] ?? null,
      replacedBy: refs(false),
    };
  });
}
