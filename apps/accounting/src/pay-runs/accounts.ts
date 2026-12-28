import { lockPostings } from '../books/opening-balances.ts';
import type { AccountType } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { outOfUse } from '../books/not-in-use.ts';

export const payRoles = [
  'wages',
  'employer_retirement',
  'tax_payable',
  'employer_contribution_tax_payable',
  'retirement_payable',
  'student_loan_payable',
  'child_support_payable',
  'other_deductions_payable',
  'net_pay_payable',
] as const;

export type PayRole = (typeof payRoles)[number];
export type PayAccount = { role: PayRole; code: string | null };
export type Candidate = { id: string; type: AccountType; role: string | null; bank: boolean; stopped?: boolean };

const costs: PayRole[] = ['wages', 'employer_retirement'];

export function typesOf(role: PayRole): AccountType[] {
  if (costs.includes(role)) return ['expense'];
  return role === 'other_deductions_payable' ? ['liability', 'asset', 'income'] : ['liability'];
}

export function judgePayAccount(role: string, account: Candidate | undefined): Refused | undefined {
  if (!(payRoles as readonly string[]).includes(role)) {
    return refused({ code: 'role', message: `a payroll role is ${payRoles.join(', ')}` });
  }
  if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
  if (account.stopped) return refused(outOfUse);
  if (account.role) return refused({ code: 'role_taken', message: `the account already has the role ${account.role}` });
  if (account.bank) return refused({ code: 'bank_account', message: 'a payroll role is never booked to a bank account' });
  const types = typesOf(role as PayRole);
  if (!types.includes(account.type)) {
    return refused({ code: 'role_type', message: `the role ${role} needs an account of type ${types.join(' or ')}` });
  }
  return undefined;
}

export async function setPayAccount(
  database: Database,
  tenant: string,
  { role, code }: { role: string; code: string },
  { by, now }: { by: Actor; now: Date },
): Promise<{ changed: boolean } | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rows } = await client.query<Candidate>(
      `SELECT a.id, a.type, a.role,
         EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
         a.stopped_at IS NOT NULL AS stopped
       FROM accounts a WHERE a.tenant_id = $1 AND a.code = $2`,
      [tenant, code],
    );
    const unfit = judgePayAccount(role, rows[0]);
    if (unfit) return unfit;
    const { id } = rows[0]!;
    const current = await client.query<{ id: string }>(
      'SELECT account_id AS id FROM payroll_accounts WHERE tenant_id = $1 AND role = $2 ORDER BY seq DESC LIMIT 1',
      [tenant, role],
    );
    if (current.rows[0]?.id === id) return { changed: false };
    await client.query('INSERT INTO payroll_accounts (tenant_id, role, account_id, set_at) VALUES ($1, $2, $3, $4)', [
      tenant,
      role,
      id,
      now,
    ]);
    await record(client, { tenant, at: now, by, action: 'payroll_account_set', subject: id, reason: role });
    return { changed: true };
  });
}

export async function payAccounts(database: Database, tenant: string): Promise<PayAccount[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<PayAccount>(
      `SELECT DISTINCT ON (p.role) p.role, a.code FROM payroll_accounts p
       JOIN accounts a ON a.tenant_id = p.tenant_id AND a.id = p.account_id
       WHERE p.tenant_id = $1 ORDER BY p.role, p.seq DESC`,
      [tenant],
    );
    return payRoles.map((role) => ({ role, code: rows.find((row) => row.role === role)?.code ?? null }));
  });
}

export async function payCandidates(database: Database, tenant: string): Promise<{ code: string; name: string; type: AccountType }[]> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ code: string; name: string; type: AccountType }>(
      `SELECT a.code, a.name, a.type FROM accounts a WHERE a.tenant_id = $1 AND a.role IS NULL AND a.stopped_at IS NULL
         AND NOT EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id)
       ORDER BY a.code`,
      [tenant],
    ),
  );
  return rows;
}
