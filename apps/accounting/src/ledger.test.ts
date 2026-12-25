import assert from 'node:assert/strict';
import test from 'node:test';
import { logged } from './ledger.ts';

test('a ledger call is logged, and a refusal by grant says which', async () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  assert.equal(await logged(async () => 'ledger-1', log)('tenant-a', 'acc:books'), 'ledger-1');
  const denied = Object.assign(new Error('7 PERMISSION_DENIED'), { code: 7 });
  await assert.rejects(logged(() => Promise.reject(denied), log)('tenant-a', 'acc:books'), /ledger\.ledgers/);
  await assert.rejects(logged(() => Promise.reject(new Error('offline')), log)('tenant-a', 'acc:books'), /^Error: offline/);
  assert.deepEqual(
    lines.map((line) => line.split(' ').slice(1).join(' ')),
    ['OK', 'PERMISSION_DENIED', 'UNKNOWN'].map(
      (status) => `command=setup tenant=tenant-a method=CreateLedger status=${status}`,
    ),
  );
});
