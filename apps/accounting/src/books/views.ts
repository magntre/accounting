import type { Account, OpeningEntry, OpeningLine } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { addedPrefix, carriedIn } from './opening-balances.ts';

function owedIn(rows: Line[]) {
  const lines = rows.map(({ code, role, side, amount, currency }) => ({ account: code, role, side, amount: BigInt(amount), currency }));
  return carriedIn(lines, rows[0]?.homeCurrency ?? '').filter(({ role }) => role === 'receivable' || role === 'payable');
}

export async function listAccounts(database: Database, tenant: string): Promise<(Account & { id: string })[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Account & { id: string }>(
      `SELECT id, code, name, type, role IS NOT NULL OR EXISTS (SELECT FROM payroll_accounts y
         WHERE y.tenant_id = a.tenant_id AND y.account_id = a.id) AS reserved,
         stopped_at IS NOT NULL AS stopped
       FROM accounts a WHERE tenant_id = $1 ORDER BY code`,
      [tenant],
    );
    return rows;
  });
}

type Found = Omit<OpeningEntry, 'lines'> & { id: string };
type Line = { code: string; role: string | null; side: OpeningLine['side']; amount: string; currency: string; home: string | null; homeCurrency: string };

export async function openingEntry(database: Database, tenant: string, posting?: string): Promise<OpeningEntry | null> {
  return database.withTenant(tenant, async (client) => {
    const found = await client.query<Found>(
      `SELECT p.id, p.posting_date::text AS date, p.state, p.entry_id AS "entryId", p.refusal,
         EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state = 'booked') AS reversed
       FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening'
         AND CASE WHEN $2::uuid IS NULL THEN NOT starts_with(p.external_id, $3) ELSE p.id = $2 END
       ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
      [tenant, posting ?? null, addedPrefix],
    );
    if (!found.rows.length) return null;
    const { id, ...entry } = found.rows[0];
    const { rows } = await client.query<Line>(
      `SELECT a.code, a.role, l.side, l.amount::text AS amount, l.currency, m.home_amount::text AS home,
         b.home_currency AS "homeCurrency" FROM posting_lines l
       JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       JOIN books b ON b.tenant_id = l.tenant_id
       LEFT JOIN money_movements m ON m.tenant_id = l.tenant_id AND m.posting_id = l.posting_id
         AND m.account_id = l.account_id AND m.currency = l.currency
       WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
      [tenant, id],
    );
    const owed = new Map(owedIn(rows).map(({ account, currency, pairHome }) => [`${account} ${currency}`, String(pairHome)]));
    const lines = rows.map(({ code, side, amount, currency, home, homeCurrency }) => {
      const value = home ?? owed.get(`${code} ${currency}`);
      return { code, side, amount: { amount, currency }, ...(value && { home: { amount: value, currency: homeCurrency } }) };
    });
    return { ...entry, lines };
  });
}
