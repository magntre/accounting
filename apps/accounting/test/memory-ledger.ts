import { status } from '@grpc/grpc-js';
import type { AccountLine, Entry, TrialBalanceRow } from '../../../libs/ledger/src/index.ts';
import type { Books } from '../src/restore/book.ts';
import type { Reads } from '../src/reports/trial-balance.ts';

type Held = Entry & { id: string };

export function memoryLedger(named = 'new') {
  const ids = new Map<string, string>();
  const entries = new Map<string, Held[]>();
  const id = (kind: string, ...key: string[]) => {
    const full = [kind, ...key].join(' ');
    const found = ids.get(full) ?? `${named}-${kind}-${ids.size + 1}`;
    ids.set(full, found);
    return found;
  };
  const linesOf = (ledger: string, date: string) =>
    (entries.get(ledger) ?? []).filter((entry) => entry.posting_date <= date).flatMap((entry) => entry.lines.map((line) => ({ entry, line })));

  const calls: Books & Reads = {
    createLedger: async (tenant, key) => id('ledger', tenant, key),
    createAccount: async (_tenant, ledger, key) => id('account', ledger, key),
    appendEntry: async (_tenant, ledger, entry) => {
      const held = entries.get(ledger) ?? [];
      entries.set(ledger, held);
      const before = held.find(({ external_id }) => external_id === entry.external_id);
      if (before) {
        const { id: entryId, ...content } = before;
        if (JSON.stringify(content) === JSON.stringify(entry)) return entryId;
        throw Object.assign(new Error('another entry'), { code: status.ALREADY_EXISTS });
      }
      const entryId = id('entry', ledger, entry.external_id);
      held.push({ ...entry, id: entryId });
      return entryId;
    },
    getTrialBalance: async (_tenant, ledger, date) => {
      const rows = new Map<string, TrialBalanceRow>();
      for (const { line } of linesOf(ledger, date)) {
        const key = `${line.account_id} ${line.currency}`;
        const row = rows.get(key) ?? { account_id: line.account_id, external_id: '', currency: line.currency, debits: '0', credits: '0' };
        rows.set(key, row);
        const side = line.side === 'SIDE_DEBIT' ? 'debits' : 'credits';
        row[side] = String(BigInt(row[side]) + BigInt(line.amount));
      }
      return { rows: [...rows.values()], locked_through: '', final: false };
    },
    getBalance: async () => {
      throw new Error('not held here');
    },
    listAccountLines: async (_tenant, ledger, account) => {
      const lines: AccountLine[] = linesOf(ledger, '9999-12-31')
        .filter(({ line }) => line.account_id === account)
        .map(({ entry, line: { side, amount, currency } }) => ({
          entry_id: entry.id,
          entry_external_id: entry.external_id,
          posting_date: entry.posting_date,
          side,
          amount,
          currency,
        }));
      return { lines, next_page_token: '', locked_through: '', final: false };
    },
  };
  return { ...calls, entriesOf: (ledger: string) => entries.get(ledger) ?? [] };
}
