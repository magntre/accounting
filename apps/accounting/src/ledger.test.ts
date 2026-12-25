import assert from 'node:assert/strict';
import test from 'node:test';
import { logged, type LedgerCalls } from './ledger.ts';

test('a ledger call is logged, and a refusal by grant says which', async () => {
  const lines: string[] = [];
  const answer: { error?: Error } = {};
  const call = async () => {
    if (answer.error) throw answer.error;
    return 'id-1';
  };
  const ledger = { createLedger: call, createAccount: call, appendEntry: call, getEntry: call };
  const calls = logged(ledger as unknown as LedgerCalls, 'command=setup', (line) => lines.push(line));
  assert.equal(await calls.createLedger('tenant-a', 'acc:books'), 'id-1');
  answer.error = Object.assign(new Error('7 PERMISSION_DENIED'), { code: 7 });
  await assert.rejects(calls.createLedger('tenant-a', 'acc:books'), { code: 7, message: /ledger\.ledgers/ });
  await assert.rejects(calls.createAccount('tenant-a', 'l', 'k', 'BALANCE_RULE_NONE'), /ledger\.accounts/);
  await assert.rejects(calls.appendEntry('tenant-a', 'l', {} as never), /ledger\.post/);
  await assert.rejects(calls.getEntry('tenant-a', 'l', 'e'), /ledger\.read/);
  answer.error = new Error('offline');
  await assert.rejects(calls.createLedger('tenant-a', 'acc:books'), /^Error: offline/);
  assert.deepEqual(
    lines.map((line) => line.replace('ledger command=setup tenant=tenant-a ', '')),
    [
      'method=CreateLedger status=OK',
      'method=CreateLedger status=PERMISSION_DENIED',
      'method=CreateAccount status=PERMISSION_DENIED',
      'method=AppendEntry status=PERMISSION_DENIED',
      'method=GetEntry status=PERMISSION_DENIED',
      'method=CreateLedger status=UNKNOWN',
    ],
  );
});
