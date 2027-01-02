import type { PoolClient } from 'pg';
import { refused, type Refused } from '../refusal.ts';

type Line = { account: string; side: string; amount: bigint };

const sorted = (lines: Line[]) => JSON.stringify(lines.map(({ account, side, amount }) => `${account} ${side} ${amount}`).sort());

export async function bookingChanged(client: PoolClient, tenant: string, from: string, date: string, lines: Line[]): Promise<Refused | undefined> {
  const { rows } = await client.query<{ account: string; side: string; amount: string; end: string }>(
    `SELECT l.account_id AS account, l.side, l.amount::text, b.year_end::text AS end FROM posting_lines l
     CROSS JOIN LATERAL (SELECT year_end FROM asset_year_bookings b WHERE b.tenant_id = l.tenant_id AND b.posting_id = l.posting_id LIMIT 1) b
     WHERE l.tenant_id = $1 AND l.posting_id = $2`,
    [tenant, from],
  );
  const same = rows[0]?.end === date && sorted(rows.map((row) => ({ ...row, amount: BigInt(row.amount) }))) === sorted(lines);
  if (!rows.length || same) return undefined;
  return refused({
    code: 'depreciation_journal',
    message: 'this journal booked a year of depreciation: enter it with the same date and lines, or mark it dealt with and book the year again',
  });
}

export const standing = (row: string) => `EXISTS (SELECT FROM postings p WHERE p.tenant_id = ${row}.tenant_id AND p.id = ${row}.posting_id
  AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
    AND r.reverses_posting_id = p.id AND r.state = 'booked'))`;

export async function bookedYears(client: PoolClient, tenant: string, asset: string): Promise<string[]> {
  const { rows } = await client.query<{ yearEnd: string }>(
    `SELECT b.year_end::text AS "yearEnd" FROM asset_year_bookings b
     WHERE b.tenant_id = $1 AND b.asset_id = $2 AND ${standing('b')} ORDER BY b.year_end DESC`,
    [tenant, asset],
  );
  return rows.map(({ yearEnd }) => yearEnd);
}

export async function carryBooking(client: PoolClient, tenant: string, from: string, to: string): Promise<void> {
  const columns = 'asset_id, year_end, depreciation, boost, private, recovered, loss, gain, asset, accumulated, asked';
  await client.query(
    `INSERT INTO asset_year_bookings (tenant_id, posting_id, ${columns})
     SELECT tenant_id, $3, ${columns} FROM asset_year_bookings WHERE tenant_id = $1 AND posting_id = $2`,
    [tenant, from, to],
  );
}
