import type { PoolClient } from 'pg';
import type { AccountUsed } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { lockPostings } from './opening-balances.ts';

export type Holders = {
  role: string | null;
  bank: boolean;
  gateway: string | null;
  payroll: string | null;
  repeating: string | null;
  billDraft: boolean;
  invoiceDraft: boolean;
  yearEnd: boolean;
  asset: boolean;
};

export function heldBy({ role, bank, gateway, payroll, repeating, billDraft, invoiceDraft, yearEnd, asset }: Holders): Refused | undefined {
  const held = (code: string, why: string, value?: string) =>
    refused({ code, message: `the account stays in use: ${why}${value ? ` ${value}` : ''}`, ...(value && { value }) });
  if (role) return held('held_role', 'it has the role', role);
  if (bank) return held('held_bank', 'it is a bank account');
  if (gateway) return held('held_gateway', 'money from a payment gateway is booked to it:', gateway);
  if (payroll) return held('held_payroll', 'pay runs book to it as', payroll);
  if (repeating !== null) return held('held_repeating', 'it is on a repeating bill of', repeating);
  if (billDraft) return held('held_bill_draft', 'a bill not yet approved names it');
  if (invoiceDraft) return held('held_invoice_draft', 'an invoice not yet approved names it');
  if (yearEnd) return held('held_year_end', 'a typed year-end line names it');
  if (asset) return held('held_asset', 'an asset in the register names it');
}

export const holders = `SELECT a.id, a.role, a.stopped_at IS NOT NULL AS stopped,
  EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
  (SELECT g.gateway FROM (SELECT DISTINCT ON (gateway, currency) gateway, account_id FROM gateways
     WHERE tenant_id = $1 ORDER BY gateway, currency, seq DESC) g WHERE g.account_id = a.id LIMIT 1) AS gateway,
  (SELECT y.role FROM (SELECT DISTINCT ON (role) role, account_id FROM payroll_accounts
     WHERE tenant_id = $1 ORDER BY role, seq DESC) y WHERE y.account_id = a.id LIMIT 1) AS payroll,
  (SELECT r.supplier FROM bill_repeats r WHERE r.tenant_id = $1 AND r.stopped_at IS NULL
     AND (r.last_date IS NULL OR r.next_from <= r.last_date) AND r.lines @> named.line LIMIT 1) AS repeating,
  EXISTS (SELECT FROM bill_drafts d WHERE d.tenant_id = $1 AND d.discarded_at IS NULL AND d.approved_at IS NULL AND d.lines @> named.line) AS "billDraft",
  EXISTS (SELECT FROM invoice_drafts d WHERE d.tenant_id = $1 AND d.discarded_at IS NULL AND d.approved_at IS NULL AND d.lines @> named.line) AS "invoiceDraft",
  EXISTS (SELECT FROM year_end_lines y WHERE y.tenant_id = $1 AND y.account_id = a.id
     AND NOT EXISTS (SELECT FROM year_end_removals r WHERE r.tenant_id = y.tenant_id AND r.line_id = y.id)) AS "yearEnd",
  EXISTS (SELECT FROM fixed_assets f WHERE f.tenant_id = $1 AND a.id IN (f.account_id, f.accumulated_id)
     AND NOT EXISTS (SELECT FROM fixed_asset_removals r WHERE r.tenant_id = f.tenant_id AND r.asset_id = f.id)) AS "asset"
  FROM accounts a, LATERAL (SELECT jsonb_build_array(jsonb_build_object('account', a.code)) AS line) named
  WHERE a.tenant_id = $1 AND a.code = $2`;

async function balancesOf(client: PoolClient, tenant: string, id: string): Promise<AccountUsed['balances']> {
  const { rows } = await client.query<{ currency: string; amount: string }>(
    `SELECT l.currency, sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS amount
     FROM posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
     WHERE l.tenant_id = $1 AND l.account_id = $2 AND p.state NOT IN ('refused', 'conflicted')
     GROUP BY l.currency HAVING sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) <> 0 ORDER BY l.currency`,
    [tenant, id],
  );
  return rows.map(({ currency, amount }) => ({ amount, currency, decimals: decimalsOf(currency) ?? 0 }));
}

type Asked = { code: string; inUse: boolean; dryRun: boolean; by: Actor; now: Date };

export async function setInUse(database: Database, tenant: string, { code, inUse, dryRun, by, now }: Asked): Promise<AccountUsed | Refused> {
  return database.withTenant(tenant, async (client) => {
    if (!dryRun) await lockPostings(client, tenant);
    const { rows } = await client.query<Holders & { id: string; stopped: boolean }>(holders, [tenant, code]);
    const account = rows.at(0);
    if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
    if (account.stopped !== inUse) return { changed: false, balances: [] };
    const unfit = inUse ? undefined : heldBy(account);
    if (unfit) return unfit;
    const balances = inUse ? [] : await balancesOf(client, tenant, account.id);
    if (dryRun) return { changed: false, balances };
    await client.query('UPDATE accounts SET stopped_at = $3 WHERE tenant_id = $1 AND id = $2', [tenant, account.id, inUse ? null : now]);
    await record(client, { tenant, at: now, by, action: inUse ? 'account_used_again' : 'account_stopped', subject: account.id });
    return { changed: true, balances };
  });
}
