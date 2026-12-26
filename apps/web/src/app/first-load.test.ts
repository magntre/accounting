import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';

const main = resolve(import.meta.dirname, '../main.ts');
const addressTable = resolve(import.meta.dirname, '../../../../libs/api/src/routes.ts');

const takesValue = (clause: string) => {
  const named = /^\{([\s\S]*)\}$/.exec(clause.trim());
  return !named || named[1]!.split(',').some((name) => name.trim() !== '' && !name.trim().startsWith('type '));
};

function firstLoad(): { files: Set<string>; takers: string[] } {
  const files = new Set([main]);
  const takers: string[] = [];
  for (const file of files) {
    for (const [, typeOnly, clause, path] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(type\s+)?(?:([^;'"]*?)\s+from\s+)?'(\.[^']+)'/gm)) {
      if (typeOnly || (clause !== undefined && !takesValue(clause))) continue;
      const imported = resolve(dirname(file), path!);
      if (imported === addressTable) takers.push(file);
      else if (imported.endsWith('.ts')) files.add(imported);
    }
  }
  return { files, takers };
}

test('nothing in the first load takes a value from the address table, which would ship it whole', () => {
  const { files, takers } = firstLoad();
  assert.ok(files.has(resolve(import.meta.dirname, 'api.ts')));
  assert.deepEqual(takers, []);
});
