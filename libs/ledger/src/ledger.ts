import type { TokenSource } from '../../platform/src/index.ts';

export type BalanceRule =
  | 'BALANCE_RULE_NONE'
  | 'BALANCE_RULE_CREDITS_COVER_DEBITS'
  | 'BALANCE_RULE_DEBITS_COVER_CREDITS';

export type Send = (method: string, request: object, authorization: string) => Promise<unknown>;

export function ledgerClient(send: Send, token: TokenSource, target = 'ledger') {
  async function call<Response>(tenant: string, method: string, request: object): Promise<Response> {
    const bearer = await token({ target, tenant, methods: [`/magntre.ledger.v1.LedgerService/${method}`] });
    return (await send(method, request, `Bearer ${bearer}`)) as Response;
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
  };
}
