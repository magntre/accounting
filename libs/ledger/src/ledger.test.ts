import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MintRequest } from '../../platform/src/index.ts';
import { ledgerClient } from './ledger.ts';

function client() {
  const asked: MintRequest[] = [];
  const sent: unknown[][] = [];
  const ledger = ledgerClient(
    async (...call) => {
      sent.push(call);
      return { ledger_id: 'ledger-1', account_id: 'account-1' };
    },
    async (request) => {
      asked.push(request);
      return 'token';
    },
  );
  return { ledger, asked, sent };
}

test('createLedger asks for a token of the tenant for that method alone', async () => {
  const { ledger, asked, sent } = client();
  assert.equal(await ledger.createLedger('tenant-a', 'accounting:main'), 'ledger-1');
  assert.deepEqual(asked, [
    { target: 'ledger', tenant: 'tenant-a', methods: ['/magntre.ledger.v1.LedgerService/CreateLedger'] },
  ]);
  assert.deepEqual(sent, [['CreateLedger', { external_id: 'accounting:main' }, 'Bearer token']]);
});

test('createAccount sends the ledger, the key and the balance rule', async () => {
  const { ledger, asked, sent } = client();
  const id = await ledger.createAccount('tenant-a', 'ledger-1', 'accounting:bank', 'BALANCE_RULE_NONE');
  assert.equal(id, 'account-1');
  assert.deepEqual(asked[0].methods, ['/magntre.ledger.v1.LedgerService/CreateAccount']);
  const request = { ledger_id: 'ledger-1', external_id: 'accounting:bank', balance_rule: 'BALANCE_RULE_NONE' };
  assert.deepEqual(sent, [['CreateAccount', request, 'Bearer token']]);
});
