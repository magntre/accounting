import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const src = join(import.meta.dirname, '..');

const read = /\b(from|join)\s+(public\.)?"?tax_returns\b/gi;
const filter = /\b(stands|counts)\(|\breturn_void\(/g;

test('reads of tax_returns and their filters, to look at when one changes: does a withdrawn return count', () => {
  const found = globSync('**/*.ts', { cwd: src })
    .filter((file) => !file.endsWith('.test.ts'))
    .map((file) => {
      const text = readFileSync(join(src, file), 'utf8');
      return [file, [text.match(read)?.length ?? 0, text.match(filter)?.length ?? 0]] as const;
    })
    .filter(([, [reads, filters]]) => reads || filters);
  assert.deepEqual(Object.fromEntries(found), {
    'books/balance-date-choice.ts': [1, 1],
    'books/close.ts': [1, 1],
    'menu/refused.ts': [1, 0],
    'reports/plain.ts': [1, 0],
    'tax/account-check.ts': [2, 1],
    'tax/amendments.ts': [3, 1],
    'tax/filed.ts': [4, 4],
    'tax/filing.ts': [2, 1],
    'tax/period-change.ts': [1, 1],
    'tax/record.ts': [4, 2],
    'tax/returns.ts': [1, 1],
    'tax/settings.ts': [2, 1],
    'tax/stands.ts': [0, 1],
    'tax/take-back.ts': [4, 3],
    'tax/withdraw.ts': [3, 3],
  });
});
