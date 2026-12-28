import type { Entry, EntryLine } from '../../../../libs/ledger/src/index.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { claimPayRunPosting, payRunPrefix, retireReplaced } from '../pay-runs/chain.ts';
import { closedThrough, laterLock } from '../books/closes.ts';
import { requeueLocked } from '../pay-runs/locked.ts';
import { holdUnbookedSales, waitsForItsSale } from '../invoices/unbooked.ts';

export type State = 'pending' | 'booked' | 'refused' | 'conflicted';
export type Posting = {
  id: string;
  key: string;
  date: string;
  state: State;
  ledger: string;
  entryId: string | null;
  refusal: string | null;
  reverses: string | null;
};
export type Line = { account: string; ledgerAccount: string | null; side: 'debit' | 'credit'; amount: string; currency: string };
export type Settled = { state: Exclude<State, 'pending'>; entryId?: string; refusal?: string };

export type PostingStore = {
  postings: (wanted?: { state?: State }) => Promise<Posting[]>;
  lines: (posting: string) => Promise<Line[]>;
  openAccount: (account: string, ledgerAccount: string) => Promise<void>;
  claim: (posting: Posting, lockedThrough: () => Promise<string>) => Promise<boolean | Settled>;
  settle: (posting: string, outcome: Settled) => Promise<Posting>;
  holdUnbooked: () => Promise<void>;
};

const columns = `p.id, p.external_id AS key, p.posting_date::text AS date, p.state, p.entry_id AS "entryId",
  p.refusal, b.ledger_id AS ledger, o.entry_id AS reverses FROM postings p JOIN books b ON b.tenant_id = p.tenant_id
  LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id`;

export function entryLine({ side, amount, currency }: Line, account: string): EntryLine {
  return { account_id: account, side: side === 'debit' ? 'SIDE_DEBIT' : 'SIDE_CREDIT', amount, currency };
}

export const accountKey = (account: string) => `acc:acct/${account}`;

export function entryOf({ key, date, reverses }: Pick<Posting, 'key' | 'date' | 'reverses'>, lines: EntryLine[]): Entry {
  return { external_id: key, posting_date: date, lines, ...(reverses ? { reverses_entry_id: reverses } : {}) };
}

export function postingStore(database: Database, tenant: string): PostingStore {
  const query = <Row extends object>(text: string, values: unknown[]) =>
    database.withTenant(tenant, async (client) => (await client.query<Row>(text, [tenant, ...values])).rows);

  return {
    postings: ({ state } = {}) =>
      query<Posting>(
        `SELECT ${columns} WHERE p.tenant_id = $1 AND ($2::text IS NULL OR p.state = $2) ORDER BY p.created_at, p.kind = 'payment', p.after_posting_id IS NOT NULL, p.id`,
        [state ?? null],
      ),
    lines: (posting) =>
      query<Line>(
        `SELECT l.account_id AS account, a.ledger_account_id AS "ledgerAccount", l.side, l.amount::text AS amount,
         l.currency FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
         WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
        [posting],
      ),
    openAccount: async (account, ledgerAccount) => {
      await query(
        `UPDATE accounts SET ledger_account_id = $3
         WHERE tenant_id = $1 AND id = $2 AND ledger_account_id IS NULL`,
        [account, ledgerAccount],
      );
    },
    claim: async ({ id, key, date, reverses }, lockedThrough) => {
      const refusal = (closed: string) => ({ state: 'refused' as const, refusal: `PERIOD_LOCKED through ${closed}` });
      if (!key.startsWith(payRunPrefix)) {
        const waits = await query(`SELECT FROM postings p WHERE p.tenant_id = $1 AND p.id = $2 AND ${waitsForItsSale('p')}`, [id]);
        if (waits.length) return false;
        const closed = await database.withTenant(tenant, (client) => closedThrough(client, tenant));
        return date <= closed ? refusal(closed) : true;
      }
      const claim = (ledgerLock?: string) =>
        database.withTenant(tenant, async (client) => {
          await lockPostings(client, tenant);
          const closed = await closedThrough(client, tenant);
          const through = ledgerLock === undefined ? undefined : laterLock(closed, ledgerLock);
          const claimed = await claimPayRunPosting(client, tenant, id, through, closed);
          return claimed === 'closed' ? refusal(closed) : claimed;
        });
      const claimed = await claim(reverses ? undefined : '');
      if (claimed !== 'judge') return claimed;
      const judged = await claim(await lockedThrough());
      return judged !== 'judge' && judged;
    },
    settle: (posting, { state, entryId, refusal }) =>
      database.withTenant(tenant, async (client) => {
        await lockPostings(client, tenant);
        await client.query(
          `UPDATE postings SET state = $3, entry_id = $4, refusal = $5, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND state = 'pending'`,
          [tenant, posting, state, entryId ?? null, refusal ?? null],
        );
        const [now] = (await client.query<Posting>(`SELECT ${columns} WHERE p.tenant_id = $1 AND p.id = $2`, [tenant, posting]))
          .rows;
        if (!now!.key.startsWith(payRunPrefix)) return now!;
        if (now!.state === 'refused') await requeueLocked(client, tenant, posting);
        if (now!.state === 'booked' && !now!.reverses) {
          await retireReplaced(client, tenant, now!.key.slice(payRunPrefix.length));
        }
        return now!;
      }),
    holdUnbooked: () => holdUnbookedSales(database, tenant),
  };
}

export const overdueMinutes = 10;

export function overduePostings(database: Database, tenant: string): Promise<number> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM postings
       WHERE tenant_id = $1 AND state = 'pending' AND created_at < now() - make_interval(mins => $2)`,
      [tenant, overdueMinutes],
    );
    return rows[0].count;
  });
}
