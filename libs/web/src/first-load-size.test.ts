import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstLoadFiles, firstLoadLimit, sizeLine } from './first-load-size.ts';

test('the first load is what the page itself names', () => {
  const index = '<link rel="icon" href="data:,"><link rel="stylesheet" href="/styles-A.css" nonce="n"><link href="/chunk-B.js" rel="modulepreload"><script src="/main-C.js" type="module"></script>';
  assert.deepEqual(firstLoadFiles(index), ['styles-A.css', 'chunk-B.js', 'main-C.js']);
});

test('the limit is the one the build is held to', () => {
  const angular = (budgets: object[]) => JSON.stringify({ projects: { web: { architect: { build: { options: { budgets } } } } } });
  assert.equal(firstLoadLimit(angular([{ maximumError: '3kB', type: 'anyComponentStyle' }, { maximumError: '280kB', type: 'initial' }])), 280_000);
  assert.equal(firstLoadLimit(angular([{ type: 'initial', maximumError: '1MB' }])), undefined);
  assert.equal(sizeLine(272_390, 280_000), 'First load 272.39 kB of 280.00 kB, 7.61 kB left');
});
