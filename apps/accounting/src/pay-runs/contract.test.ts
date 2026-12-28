import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadService } from '../../../../libs/platform/src/index.ts';

const copy = {
  file: new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: '22101515c0f57e95552e14299bc63227c9faef2aad18957d78ce89150e0e1928',
  sha256: 'bdde86313614b83277dfc6693c173a85a95d007702fa2a586523eaae4224b3f9',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});

test('a server from before the period fields reads a request that carries them', () => {
  const before = join(mkdtempSync(join(tmpdir(), 'payroll-proto-')), 'payroll.proto');
  writeFileSync(before, readFileSync(copy.file, 'utf8').replace(/\n.*period_(from|to).*/g, ''));
  const method = (file: URL) => loadService(file, 'magntre.payroll.v1.PayrollService').service['PostPayRun']!;
  const sent = method(copy.file).requestSerialize({ id: 'run-1', pay_date: '2026-07-15', period_from: '2026-07-01', period_to: '2026-07-14' });
  const read = method(pathToFileURL(before)).requestDeserialize(sent) as Record<string, unknown>;
  assert.deepEqual([read['id'], read['pay_date'], 'period_from' in read], ['run-1', '2026-07-15', false]);
});
