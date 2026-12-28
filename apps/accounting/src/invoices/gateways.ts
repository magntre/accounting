import type { PoolClient } from 'pg';
import type { Gateways } from '../../../../libs/api/src/routes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf, knownCurrency } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import type { By } from '../tax/settings.ts';
import { giveRole } from '../tax/roles.ts';
import { record, type Actor } from '../users/events.ts';
import { gatewayCode } from './delivery.ts';
import { outOfUse } from '../books/not-in-use.ts';

export type Mapping = { gateway: string; currency: string; code: string };
export type Setting = Mapping & { at: Date; by: string };
export type Clearing = { id: string; role: string | null; stopped?: boolean };
type Author = { by: Actor; now: Date };

export function judgeCode({ gateway, currency }: Mapping): Refused | undefined {
  if (!gatewayCode.test(gateway)) {
    return refused({ code: 'gateway', message: 'a gateway is 1 to 32 characters of a to z, 0 to 9 and -' });
  }
  if (!knownCurrency(currency)) return refused({ code: 'currency', message: `${currency} is not a known currency` });
  return undefined;
}

export function judgeGateway(mapping: Mapping, account: Clearing | undefined): Refused | undefined {
  const unfit = judgeCode(mapping);
  if (unfit) return unfit;
  if (!account) return refused({ code: 'no_account', message: 'no account has this code' });
  if (account.stopped) return refused(outOfUse);
  if (account.role !== 'gateway_clearing') {
    return refused({ code: 'not_clearing', message: 'the account needs the role gateway_clearing (accounts role)' });
  }
  return undefined;
}

async function mapGateway(client: PoolClient, tenant: string, mapping: Mapping, { by, now }: Author): Promise<boolean | Refused> {
  const { rows } = await client.query<Clearing>('SELECT id, role, stopped_at IS NOT NULL AS stopped FROM accounts WHERE tenant_id = $1 AND code = $2', [
    tenant,
    mapping.code,
  ]);
  const unfit = judgeGateway(mapping, rows[0]);
  if (unfit) return unfit;
  const current = await client.query<{ id: string }>(
    `SELECT account_id AS id FROM gateways WHERE tenant_id = $1 AND gateway = $2 AND currency = $3
     ORDER BY seq DESC LIMIT 1`,
    [tenant, mapping.gateway, mapping.currency],
  );
  if (current.rows[0]?.id === rows[0]!.id) return false;
  await client.query(
    'INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_at, set_by) VALUES ($1, $2, $3, $4, $5, $6)',
    [tenant, mapping.gateway, mapping.currency, rows[0]!.id, now, 'user' in by ? by.user : by.operator],
  );
  await record(client, {
    tenant,
    at: now,
    by,
    action: 'gateway_set',
    subject: rows[0]!.id,
    reason: mapping.currency.toLowerCase(),
  });
  return true;
}

export async function setGateway(
  database: Database,
  tenant: string,
  mapping: Mapping,
  { by, now }: By,
): Promise<boolean | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    return mapGateway(client, tenant, mapping, { by: { operator: by }, now });
  });
}

export async function chooseGateway(
  database: Database,
  tenant: string,
  mapping: Mapping,
  author: Author,
): Promise<boolean | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const unfit = judgeCode(mapping);
    if (unfit) return unfit;
    const marked = await giveRole(client, tenant, { code: mapping.code, role: 'gateway_clearing' }, author);
    if (typeof marked !== 'boolean') return marked;
    return mapGateway(client, tenant, mapping, author);
  });
}

export async function gatewayOverview(database: Database, tenant: string): Promise<Gateways> {
  return database.withTenant(tenant, async (client) => {
    const gateways = await client.query<Gateways['gateways'][number]>(
      `SELECT g.gateway, g.currency, a.code, EXISTS (SELECT FROM invoice_payments i
          JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id
          WHERE i.tenant_id = g.tenant_id AND i.gateway = g.gateway AND d.currency = g.currency
            AND payment_not_refused(i)) AS paid
       FROM (SELECT DISTINCT ON (gateway, currency) * FROM gateways WHERE tenant_id = $1
          ORDER BY gateway, currency, seq DESC) g
       JOIN accounts a ON a.tenant_id = g.tenant_id AND a.id = g.account_id
       ORDER BY g.gateway, g.currency`,
      [tenant],
    );
    const accounts = await client.query<{ code: string; name: string; clearing: boolean }>(
      `SELECT a.code, a.name, a.role IS NOT NULL AS clearing FROM accounts a
       WHERE a.tenant_id = $1 AND a.stopped_at IS NULL AND (a.role = 'gateway_clearing' OR a.role IS NULL AND a.type = 'asset'
         AND NOT EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id)
         AND NOT EXISTS (SELECT FROM payroll_accounts y WHERE y.tenant_id = a.tenant_id AND y.account_id = a.id))
       ORDER BY a.code`,
      [tenant],
    );
    const balances = await client.query<{ code: string; currency: string; amount: string }>(
      `SELECT a.code, l.currency, sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS amount
       FROM accounts a
       JOIN posting_lines l ON l.tenant_id = a.tenant_id AND l.account_id = a.id
       JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id AND p.state NOT IN ('refused', 'conflicted')
       WHERE a.tenant_id = $1 AND a.role = 'gateway_clearing'
       GROUP BY a.code, l.currency ORDER BY a.code, l.currency`,
      [tenant],
    );
    return {
      gateways: gateways.rows,
      accounts: accounts.rows.map((account) => ({
        ...account,
        balances: balances.rows
          .filter(({ code }) => code === account.code)
          .map(({ currency, amount }) => ({ amount, currency, decimals: decimalsOf(currency) ?? 0 })),
      })),
    };
  });
}

export async function gatewayList(database: Database, tenant: string, history = false): Promise<Setting[]> {
  return database.withTenant(tenant, async (client) => {
    const latest = history ? '' : 'DISTINCT ON (g.gateway, g.currency)';
    const { rows } = await client.query<Setting>(
      `SELECT ${latest} g.gateway, g.currency, a.code, g.set_at AS at, g.set_by AS by FROM gateways g
       JOIN accounts a ON a.tenant_id = g.tenant_id AND a.id = g.account_id
       WHERE g.tenant_id = $1 ORDER BY g.gateway, g.currency, g.seq DESC`,
      [tenant],
    );
    return rows;
  });
}
