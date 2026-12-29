import type { PoolClient } from 'pg';
import type { TaxReturnWithdrawn } from '../../../../libs/api/src/routes.ts';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { insertReversal, judgeReversal, originalOf } from '../books/reversal.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { whole } from './filing.ts';
import { stands } from './stands.ts';

export type Withdrawable = {
  state: string;
  withdrawn: boolean;
  later: boolean;
  amended: boolean;
};

export function judgeWithdrawal({ state, withdrawn, later, amended }: Withdrawable): Refused | undefined {
  if (withdrawn) return refused({ code: 'withdrawn', message: 'this return is withdrawn' });
  if (state === 'external') return refused({ code: 'filed_elsewhere', message: 'a return filed elsewhere is taken back, not withdrawn' });
  if (state !== 'filed' || amended) return refused({ code: 'amended', message: 'an amendment of this return was asked for' });
  if (later) return refused({ code: 'later_return', message: 'a return is recorded for a later period: withdraw that first' });
}

async function reverseRounding(client: PoolClient, tenant: string, id: string, { user, now }: By, late: Late): Promise<Refused | undefined> {
  const key = `acc:ret/${id}`;
  const original = await originalOf(client, tenant, key);
  if (!original) {
    await client.query(
      `INSERT INTO refused_dealt (tenant_id, posting_id, note, user_id, at)
       SELECT tenant_id, id, 'the return was withdrawn', $3, $4 FROM postings WHERE tenant_id = $1 AND external_id = $2
       ON CONFLICT DO NOTHING`,
      [tenant, key, user, now],
    );
    return;
  }
  if (original.state === 'pending') return refused({ code: 'rounding_unsettled', message: 'the rounding of this return is not in the ledger yet' });
  const unfit = judgeReversal(original);
  if (unfit) return unfit;
  const booking = bookingDay(original.date, late);
  if ('refused' in booking) return booking;
  await insertReversal(client, tenant, { ...original, ...booking });
}

type By = { user: string; now: Date };

export async function withdrawReturn(
  database: Database,
  send: Send | null,
  tenant: string,
  id: string,
  { was, reason }: TaxReturnWithdrawn,
  { user, now }: By,
  late: Late,
): Promise<{ id: string } | Refused | undefined> {
  if (!isUuid(id)) return undefined;
  const done = await whole(database, tenant, async (client) => {
    const { rows } = await client.query<Withdrawable>(
      `SELECT r.state, NOT ${stands('r')} AS withdrawn,
         EXISTS (SELECT FROM tax_returns x WHERE x.tenant_id = r.tenant_id AND x.registration_id = r.registration_id
           AND x.period_end > r.period_end AND x.state <> 'requested' AND ${stands('x')}) AS later,
         EXISTS (SELECT FROM tax_returns x WHERE x.tenant_id = r.tenant_id AND x.registration_id = r.registration_id
           AND x.period_end = r.period_end AND x.state = 'requested' AND ${stands('x')}
           AND NOT EXISTS (SELECT FROM return_decisions d
             WHERE d.tenant_id = x.tenant_id AND d.return_id = x.id AND d.outcome = 'declined')) AS amended
       FROM tax_returns r WHERE r.tenant_id = $1 AND r.id = $2`,
      [tenant, id],
    );
    if (!rows[0]) return undefined;
    const unfit = judgeWithdrawal(rows[0]) ?? (await reverseRounding(client, tenant, id, { user, now }, late));
    if (unfit) return unfit;
    await client.query(
      'INSERT INTO return_withdrawals (tenant_id, return_id, was, reason, user_id, at) VALUES ($1, $2, $3, $4, $5, $6)',
      [tenant, id, was, reason, user, now],
    );
    await client.query(
      'UPDATE return_items SET released_at = $3 WHERE tenant_id = $1 AND return_id = $2 AND released_at IS NULL',
      [tenant, id, now],
    );
    await record(client, { tenant, at: now, by: { user }, action: 'tax_withdrawn', subject: id, reason: was });
    return { id };
  });
  if (done && !('refused' in done)) await send?.(tenant);
  return done;
}
