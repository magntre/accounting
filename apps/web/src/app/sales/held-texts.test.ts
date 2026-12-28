import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reasonWords } from './held-texts.ts';

const union = (file: string, name: string) => {
  const source = readFileSync(new URL(`../../../../accounting/src/invoices/${file}`, import.meta.url), 'utf8');
  const [, members = ''] = new RegExp(`export type ${name} =([^;]+);`).exec(source) ?? [];
  return [...members.matchAll(/'([A-Z_]+)'/g)].map(([, reason]) => reason!);
};

test('every reason the server holds an invoice for has words', () => {
  const reasons = [...union('delivery.ts', 'HeldReason'), ...union('intake.ts', 'BookReason'), ...union('intake.ts', 'IntakeReason')];
  assert.ok(reasons.length > 15);
  assert.deepEqual(reasons.filter((reason) => !/^[A-Z][^_]{10,}\.$/.test(reasonWords(reason)) || reasonWords(reason).includes(reason)), []);
});
