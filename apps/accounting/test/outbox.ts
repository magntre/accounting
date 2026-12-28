import { asTheLedger } from './ledger-refusals.ts';
import { Metadata, status } from '@grpc/grpc-js';
import type { Entry } from '../../../libs/ledger/src/index.ts';
import type { Delivery, Posts } from '../src/outbox/deliver.ts';
import type { Line, Posting, PostingStore } from '../src/outbox/store.ts';

export function answer(code: status, trailers: Record<string, string> = {}): Error {
  const metadata = new Metadata();
  for (const [name, value] of Object.entries(trailers)) metadata.set(name, value);
  return Object.assign(new Error(`${code} ${status[code]}`), { code, metadata });
}

export function fake(keys = ['acc:opening/1']) {
  const postings: Posting[] = keys.map((key, at) => ({
    id: `posting-${at + 1}`,
    key,
    date: '2026-04-01',
    state: 'pending',
    ledger: 'ledger-1',
    entryId: null,
    refusal: null,
    reverses: null,
  }));
  const lines: Line[] = [
    { account: 'bank', ledgerAccount: null, side: 'debit', amount: '100', currency: 'NZD' },
    { account: 'opening', ledgerAccount: 'ledger-opening', side: 'credit', amount: '100', currency: 'NZD' },
  ];
  const sent: string[] = [];
  const waits: number[] = [];
  const failures: Record<string, Error[]> = {};
  const entries = new Map<string, Entry>();
  const take = (method: string, ...request: unknown[]) => {
    sent.push(`${method} ${JSON.stringify(request)}`);
    const failure = failures[method]?.shift();
    if (failure) throw failure;
  };
  const ledger: Posts = {
    createLedger: async () => 'ledger-1',
    createAccount: async (tenant, ledgerId, key, rule) => {
      take('createAccount', tenant, ledgerId, key, rule);
      return 'ledger-bank';
    },
    appendEntry: async (tenant, ledgerId, entry) => {
      take('appendEntry', tenant, ledgerId, entry);
      const id = `entry-${entries.size + 1}`;
      entries.set(id, entry);
      return id;
    },
    getEntry: async (_tenant, _ledger, id) => {
      take('getEntry', id);
      const entry = entries.get(id);
      if (!entry) throw answer(status.NOT_FOUND);
      return entry;
    },
    getBalance: async (tenant, ledgerId, accountId, date) => {
      take('getBalance', tenant, ledgerId, accountId, date);
      return { totals: [], locked_through: '2026-07-31', final: false };
    },
  };
  const store: PostingStore = {
    postings: async ({ state } = {}) => postings.filter((posting) => !state || posting.state === state),
    lines: async () => lines.map((line) => ({ ...line })),
    openAccount: async (account, ledgerAccount) => {
      lines.find((line) => line.account === account)!.ledgerAccount = ledgerAccount;
    },
    claim: async () => true,
    holdUnbooked: async () => {},
    settle: async (id, { state, entryId, refusal }) => {
      const posting = postings.find((one) => one.id === id)!;
      return Object.assign(posting, { state, entryId: entryId ?? null, refusal: refusal ?? null });
    },
  };
  const delivery: Delivery = {
    tenant: 'tenant-a',
    store,
    ledger: () => asTheLedger(ledger),
    clock: { wait: async (milliseconds) => waits.push(milliseconds), random: () => 0.5 },
  };
  return { delivery, postings, lines, sent, waits, failures, entries };
}
