import type { Database } from '../database/database.ts';
import { formatAmount } from '../money.ts';

export type FeedState = {
  pulledAt: Date | null;
  balance: { amount: bigint; at: Date } | null;
  pending: { date: string; amount: bigint; description: string }[];
};

type Held = { amount: bigint; held: boolean; gone: boolean; excluded: string | null };

const staleMs = 2 * 86_400_000;

export async function feedState(database: Database, tenant: string, account: string): Promise<FeedState> {
  return database.withTenant(tenant, async (client) => {
    const feed = await client.query<{ pulledAt: Date | null; balance: string | null; at: Date | null }>(
      `SELECT pulled_at AS "pulledAt", balance::text AS balance, balance_at AS at
       FROM bank_feeds WHERE tenant_id = $1 AND bank_account_id = $2`,
      [tenant, account],
    );
    const pending = await client.query<{ date: string; amount: string; description: string }>(
      `SELECT line_date::text AS date, amount::text AS amount, description
       FROM bank_pending WHERE tenant_id = $1 AND bank_account_id = $2 ORDER BY number`,
      [tenant, account],
    );
    const { pulledAt = null, balance = null, at = null } = feed.rows[0] ?? {};
    return {
      pulledAt,
      balance: balance !== null && at ? { amount: BigInt(balance), at } : null,
      pending: pending.rows.map((line) => ({ ...line, amount: BigInt(line.amount) })),
    };
  });
}

export function feedNotes({ pulledAt, balance, pending }: FeedState, lines: Held[], currency: string, now: Date): string[] {
  const money = (amount: bigint) => formatAmount(amount, currency);
  const held = lines.filter((line) => line.held && !line.gone && line.excluded === null);
  return [
    ...pending.map(({ date, amount, description }) => `pending ${date} ${money(amount)} ${description}`),
    ...(held.length
      ? [`held: ${held.length} lines, ${money(held.reduce((sum, line) => sum + line.amount, 0n))}, not counted`]
      : []),
    ...(balance ? [`balance at the bank ${money(balance.amount)}, as of ${balance.at.toISOString()}`] : []),
    ...(pulledAt
      ? [`last pulled ${pulledAt.toISOString()}${now.getTime() - pulledAt.getTime() > staleMs ? ' [over two days ago]' : ''}`]
      : []),
  ];
}
