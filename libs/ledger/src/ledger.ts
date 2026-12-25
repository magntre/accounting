import { status } from '@grpc/grpc-js';
import type { TokenSource } from '../../platform/src/index.ts';

export type BalanceRule =
  | 'BALANCE_RULE_NONE'
  | 'BALANCE_RULE_CREDITS_COVER_DEBITS'
  | 'BALANCE_RULE_DEBITS_COVER_CREDITS';

export type EntryLine = { account_id: string; side: 'SIDE_DEBIT' | 'SIDE_CREDIT'; amount: string; currency: string };
export type Entry = { external_id: string; posting_date: string; lines: EntryLine[]; reverses_entry_id?: string };

export type Send = (method: string, request: object, authorization: string) => Promise<unknown>;

export function ledgerClient(send: Send, token: TokenSource, target = 'ledger') {
  async function call<Response>(tenant: string, method: string, request: object): Promise<Response> {
    const wanted = { target, tenant, methods: [`/magntre.ledger.v1.LedgerService/${method}`] };
    const sent = async (fresh?: boolean) => send(method, request, `Bearer ${await token(wanted, fresh)}`);
    try {
      return (await sent()) as Response;
    } catch (error) {
      if ((error as { code?: number }).code !== status.UNAUTHENTICATED) throw error;
      return (await sent(true)) as Response;
    }
  }

  return {
    async createLedger(tenant: string, externalId: string): Promise<string> {
      const request = { external_id: externalId };
      return (await call<{ ledger_id: string }>(tenant, 'CreateLedger', request)).ledger_id;
    },
    async createAccount(tenant: string, ledgerId: string, externalId: string, rule: BalanceRule): Promise<string> {
      const request = { ledger_id: ledgerId, external_id: externalId, balance_rule: rule };
      return (await call<{ account_id: string }>(tenant, 'CreateAccount', request)).account_id;
    },
    async appendEntry(tenant: string, ledgerId: string, entry: Entry): Promise<string> {
      const request = { ...entry, ledger_id: ledgerId };
      return (await call<{ entry_id: string }>(tenant, 'AppendEntry', request)).entry_id;
    },
    getEntry(tenant: string, ledgerId: string, entryId: string): Promise<Entry> {
      return call<Entry>(tenant, 'GetEntry', { ledger_id: ledgerId, entry_id: entryId });
    },
  };
}
