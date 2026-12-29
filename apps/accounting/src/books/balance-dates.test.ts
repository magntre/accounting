import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = `${import.meta.dirname}/..`;

test('a file that newly names balance dates is looked at, as only the shared read takes the latest row for a start day', () => {
  const named = readdirSync(source, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .filter((name) => /\bbalance_dates\b/.test(readFileSync(`${source}/${name}`, 'utf8').replaceAll(/INSERT INTO balance_dates\b/g, '')));
  const listsTablesOnly = ['database/check.ts', 'reports/everything.ts', 'restore/load.ts'];
  assert.deepEqual(named.toSorted(), ['books/balance-dates.ts', ...listsTablesOnly].toSorted());
});
