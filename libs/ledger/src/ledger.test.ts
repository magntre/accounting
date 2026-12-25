import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadService, type MintRequest } from '../../platform/src/index.ts';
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

test('appendEntry and getEntry send the entry and ask for their own method', async () => {
  const { ledger, asked, sent } = client();
  const line = { account_id: 'account-1', side: 'SIDE_DEBIT', amount: '100', currency: 'NZD' } as const;
  const entry = { external_id: 'accounting:1', posting_date: '2026-04-01', lines: [line] };
  await ledger.appendEntry('tenant-a', 'ledger-1', entry);
  await ledger.getEntry('tenant-a', 'ledger-1', 'entry-1');
  assert.deepEqual(
    asked.map(({ methods }) => methods[0].split('/')[2]),
    ['AppendEntry', 'GetEntry'],
  );
  assert.deepEqual(
    sent.map(([, request]) => request),
    [
      { ledger_id: 'ledger-1', ...entry },
      { ledger_id: 'ledger-1', entry_id: 'entry-1' },
    ],
  );
});

test('an entry sent again with a fresh token answers as the ledger does', async () => {
  const sent: object[] = [];
  const ledger = ledgerClient(
    async (_method, request) => {
      if (sent.push(request) === 1) throw Object.assign(new Error('refused'), { code: 16 });
      return { entry_id: 'entry-1' };
    },
    async () => 'token',
  );
  const entry = { external_id: 'accounting:1', posting_date: '2026-04-01', lines: [] };
  assert.equal(await ledger.appendEntry('tenant-a', 'ledger-1', entry), 'entry-1');
  assert.deepEqual(sent[1], sent[0]);
});

test('a refused token is replaced once, and another refusal is passed on', async () => {
  const fresh: unknown[] = [];
  let calls = 0;
  const failing = (code: number) =>
    ledgerClient(
      async () => {
        calls += 1;
        throw Object.assign(new Error('refused'), { code });
      },
      async (_request, again) => {
        fresh.push(again);
        return 'token';
      },
    );
  await assert.rejects(failing(16).createLedger('tenant-a', 'accounting:main'), /refused/);
  assert.deepEqual([calls, fresh], [2, [undefined, true]]);
  await assert.rejects(failing(7).createLedger('tenant-a', 'accounting:main'), /refused/);
  assert.equal(calls, 3);
});

test('an entry crosses the wire as it was given, its sides by name', () => {
  const proto = new URL('../proto/ledger.proto', import.meta.url);
  const { service } = loadService(proto, 'magntre.ledger.v1.LedgerService');
  const line = { account_id: 'account-1', side: 'SIDE_CREDIT', amount: '100', currency: 'NZD' };
  const read = { external_id: 'accounting:1', posting_date: '2026-04-01', lines: [line], reverses_entry_id: 'entry-0' };
  const entry = { entry_id: 'entry-1', reversed_by_entry_id: '', ...read };
  const { responseSerialize, responseDeserialize } = service.GetEntry as any;
  for (const given of [entry, { ...entry, reverses_entry_id: '', reversed_by_entry_id: 'entry-2' }])
    assert.deepEqual(responseDeserialize(responseSerialize(given)), given);
});

test('the reads send the account and the dates and ask for their own method', async () => {
  const { ledger, asked, sent } = client();
  await ledger.getBalance('tenant-a', 'ledger-1', 'account-1', '2026-03-31');
  await ledger.getTrialBalance('tenant-a', 'ledger-1', '2026-03-31');
  const wanted = { from_date: '2025-04-01', to_date: '2026-03-31', page_size: 200, page_token: 'next' };
  await ledger.listAccountLines('tenant-a', 'ledger-1', 'account-1', wanted);
  assert.deepEqual(
    asked.map(({ methods }) => methods[0].split('/')[2]),
    ['GetBalance', 'GetTrialBalance', 'ListAccountLines'],
  );
  assert.deepEqual(
    sent.map(([, request]) => request),
    [
      { ledger_id: 'ledger-1', account_id: 'account-1', as_of: '2026-03-31' },
      { ledger_id: 'ledger-1', as_of: '2026-03-31' },
      { ledger_id: 'ledger-1', account_id: 'account-1', ...wanted },
    ],
  );
});

test('the answers to the reads cross the wire as they were given', () => {
  const proto = new URL('../proto/ledger.proto', import.meta.url);
  const { service } = loadService(proto, 'magntre.ledger.v1.LedgerService');
  const state = { locked_through: '2026-03-31', final: true };
  const totals = { currency: 'NZD', debits: '5', credits: '3' };
  const row = { account_id: 'account-1', external_id: 'acc:acct/1', ...totals };
  const line = { entry_id: 'entry-1', entry_external_id: 'accounting:1', posting_date: '2026-03-31' };
  const lines = [{ ...line, side: 'SIDE_DEBIT', amount: '5', currency: 'NZD' }];
  for (const [method, given] of [
    ['GetBalance', { totals: [totals], ...state }],
    ['GetTrialBalance', { rows: [row], ...state }],
    ['ListAccountLines', { lines, next_page_token: 'next', ...state }],
  ] as const) {
    const { responseSerialize, responseDeserialize } = (service as any)[method];
    assert.deepEqual(responseDeserialize(responseSerialize(given)), given);
  }
});
