import type { PoolClient } from 'pg';
import { lockPostings } from '../books/opening-balances.ts';
import { accountRoles, type AccountRole } from '../../../../libs/api/src/account-roles.ts';
import type { AccountType } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { leaveToUse } from '../reports/lines.ts';
import { record, type Actor } from '../users/events.ts';
import { outOfUse } from '../books/not-in-use.ts';

const types: Record<string, readonly AccountType[]> = {
  ...Object.fromEntries(Object.entries(accountRoles).map(([role, { types }]) => [role, types])),
  gateway_clearing: ['asset'],
};

const shared = new Set(['gateway_clearing']);

export type Holding = { id: string; code: string; type: AccountType; role: string | null; bank: boolean; used: boolean; payroll: boolean; stopped?: boolean };

export function judgeRole(role: string, account: Holding | undefined, holder: Holding | undefined): Refused | boolean {
  const allowed = Object.hasOwn(types, role) ? types[role] : undefined;
  if (!allowed) return refused({ code: 'role', message: `a role is ${Object.keys(types).join(', ')}` });
  if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
  if (account.role === role) return false;
  if (account.stopped) return refused(outOfUse);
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

type Given = { code: string; role: string };
type Author = { by: Actor; now: Date };

export async function setRole(database: Database, tenant: string, given: Given, author: Author): Promise<boolean | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    return giveRole(client, tenant, given, author);
  });
}

export async function giveRole(client: PoolClient, tenant: string, { code, role }: Given, { by, now }: Author): Promise<boolean | Refused> {
  const { rows } = await client.query<Holding>(
    `SELECT a.id, a.code, a.type, a.role, a.stopped_at IS NOT NULL AS stopped,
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
  const event = { tenant, at: now, by, action: 'role_set' } as const;
  if (holder) {
    await client.query('UPDATE accounts SET role = NULL WHERE tenant_id = $1 AND id = $2', [tenant, holder.id]);
    await record(client, { ...event, subject: holder.id, reason: `${role}_removed` });
  }
  await client.query('UPDATE accounts SET role = $3 WHERE tenant_id = $1 AND id = $2', [tenant, account!.id, role]);
  await record(client, { ...event, subject: account!.id, reason: role });
  await leaveToUse(client, tenant, account!.id, { by, now });
  return true;
}

export async function chosenRoles(database: Database, tenant: string): Promise<{ role: AccountRole; code: string | null }[]> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ role: string; code: string }>('SELECT role, code FROM accounts WHERE tenant_id = $1 AND role IS NOT NULL', [tenant]),
  );
  const codes = new Map(rows.map(({ role, code }) => [role, code]));
  return (Object.keys(accountRoles) as AccountRole[]).map((role) => ({ role, code: codes.get(role) ?? null }));
}

export async function usedCodes(database: Database, tenant: string): Promise<string[]> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ code: string }>(
      `SELECT a.code FROM accounts a WHERE a.tenant_id = $1
       AND EXISTS (SELECT FROM posting_lines l WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id)`,
      [tenant],
    ),
  );
  return rows.map(({ code }) => code);
}
