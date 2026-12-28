import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { codeToTell, refusalReason, refusalReasons } from '../../../../libs/api/src/refusals.ts';

const source = new URL('..', import.meta.url);

const written = readdirSync(source, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .flatMap((file) => [...readFileSync(new URL(file, source), 'utf8').matchAll(/'refused'(?: as const)?, refusal(?: =|:) [`']([A-Z0-9_]+)/g)].map(([, code]) => code!));

const silent = ['ABANDONED', 'REPLACED'];

test('every refusal code the server writes itself has words', () => {
  assert.ok(written.includes('PERIOD_LOCKED'));
  assert.deepEqual(written.filter((code) => !silent.includes(code) && !Object.hasOwn(refusalReasons, code)), []);
});

test('a code is never said as it is, known or not, and a closed period says up to when', () => {
  for (const code of [...Object.keys(refusalReasons), 'SOMETHING_NEW', null]) assert.doesNotMatch(refusalReason(code, String), /[A-Z_]{3,}/);
  assert.equal(refusalReason('PERIOD_LOCKED through 2026-01-31', () => '31 Jan 2026'), 'the period is closed, up to 31 Jan 2026');
});

test('only a refusal without words of its own gives its code to pass on', () => {
  assert.equal(codeToTell('SOMETHING_NEW through 2026-01-31'), 'Tell the person who runs the server this code: SOMETHING_NEW.');
  for (const code of ['PERIOD_LOCKED through 2026-01-31', 'ALREADY_REVERSED', null]) assert.equal(codeToTell(code), '');
});
