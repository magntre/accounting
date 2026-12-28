import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { Needs } from './needs.ts';
import { input, Offered, offerable, offeredTools } from './offered.ts';
import { importChart, prepareCodings, publicRoute, readAccounts, useSession, type Permission } from './permissions.ts';

function controller(...routes: [tool: string | null, permission: Permission | null][]) {
  class Made {}
  routes.forEach(([tool, permission], index) => {
    const descriptor = { value: async () => ({ accounts: [] }) };
    Object.defineProperty(Made.prototype, `route${index}`, descriptor);
    if (permission) Needs(permission)(Made.prototype, `route${index}`, descriptor);
    if (tool) Offered({ tool: tool as 'list_accounts', description: '', input: input() })(Made.prototype, `route${index}`, descriptor);
  });
  return Made;
}

test('only a marked route becomes a tool, with its permission', () => {
  const made = controller(['list', readAccounts], [null, importChart]);
  assert.deepEqual(
    offeredTools([made]).map(({ tool, permission, method }) => [tool, permission, method]),
    [['list', readAccounts, 'route0']],
  );
});

test('a marked route outside the list, or with no permission, is refused', () => {
  for (const permission of [importChart, publicRoute, useSession, null] as const) {
    assert.throws(() => offeredTools([controller(['list', permission])]), /cannot be/);
  }
  assert.deepEqual(offerable.filter((permission) => !/\.read$/.test(permission)), [prepareCodings]);
});

test('two tools cannot share a name', () => {
  assert.throws(() => offeredTools([controller(['list', readAccounts]), controller(['list', readAccounts])]), /same tool name/);
});
