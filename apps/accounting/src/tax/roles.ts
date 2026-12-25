import { lockPostings } from '../books/opening-balances.ts';
import type { AccountType } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { By } from './settings.ts';

const types: Record<string, AccountType[]> = {
  tax: ['liability', 'asset'],
  tax_pending: ['liability', 'asset'],
  tax_rounding: ['expense', 'income'],
  receivable: ['asset'],
  payable: ['liability'],
  gateway_clearing: ['asset'],
  sales: ['income'],
  fx_clearing: ['asset', 'liability'],
  fx_result: ['expense', 'income'],
};

const shared = new Set(['gateway_clearing']);

export type Holding = { id: string; code: string; type: AccountType; role: string | null; bank: boolean; used: boolean; payroll: boolean };

export function judgeRole(role: string, account: Holding | undefined, holder: Holding | undefined): Refused | boolean {
  const allowed = Object.hasOwn(types, role) ? types[role] : undefined;
  if (!allowed) return refused({ code: 'role', message: `a role is ${Object.keys(types).join(', ')}` });
  if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
  if (account.role === role) return false;
  if (account.role) return refused({ code: 'role_taken', message: `the account already has the role ${account.role}` });
  if (account.bank) return refused({ code: 'bank_account', message: 'a bank account takes no role' });
  if (account.payroll) return refused({ code: 'payroll_account', message: 'a payroll role is booked to the account' });
  if (!allowed.includes(account.type)) {
    return refused({ code: 'role_type', message: `the role ${role} needs an account of type ${allowed.join(' or ')}` });
  }
  if (role === 'fx_clearing' && account.used) {
    return refused({ code: 'account_used', message: 'the role fx_clearing needs an account without postings' });
  }
  if (holder?.used) return refused({ code: 'role_used', message: `account ${holder.code} holds the role and has postings` });
  return true;
}

export async function setRole(
  database: Database,
  tenant: string,
  { code, role }: { code: string; role: string },
  { by, now }: By,
): Promise<boolean | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rows } = await client.query<Holding>(
      `SELECT a.id, a.code, a.type, a.role,
         EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
         EXISTS (SELECT FROM payroll_accounts y WHERE y.tenant_id = a.tenant_id AND y.account_id = a.id) AS payroll,
         EXISTS (SELECT FROM posting_lines l WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id) AS used
       FROM accounts a WHERE a.tenant_id = $1 AND (a.code = $2 OR a.role = $3)`,
      [tenant, code, role],
    );
    const account = rows.find((row) => row.code === code);
    const holder = shared.has(role) ? undefined : rows.find((row) => row.role === role);
    const judged = judgeRole(role, account, holder);
    if (judged !== true) return judged;
    const event = { tenant, at: now, by: { operator: by }, action: 'role_set' } as const;
    if (holder) {
      await client.query('UPDATE accounts SET role = NULL WHERE tenant_id = $1 AND id = $2', [tenant, holder.id]);
      await record(client, { ...event, subject: holder.id, reason: `${role}_removed` });
    }
    await client.query('UPDATE accounts SET role = $3 WHERE tenant_id = $1 AND id = $2', [tenant, account!.id, role]);
    await record(client, { ...event, subject: account!.id, reason: role });
    return true;
  });
}
