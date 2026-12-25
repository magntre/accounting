import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { SignInAction } from '../../../../libs/signin/src/events.ts';
import { actions } from './events.ts';

const signIn: Record<Exclude<SignInAction, 'change_confirmed'>, true> = {
  user_added: true,
  code_issued: true,
  linked: true,
  unlinked: true,
  disabled: true,
  signed_in: true,
  signed_out: true,
  refused: true,
};

test('the database takes exactly the event actions the code records', () => {
  const migrations = join(import.meta.dirname, '../../migrations');
  const allowed = readdirSync(migrations)
    .sort()
    .flatMap((file) => [...readFileSync(join(migrations, file), 'utf8').matchAll(/CHECK \(action IN \(([^)]*)\)/g)])
    .at(-1)![1];
  assert.deepEqual([...allowed.matchAll(/'(\w+)'/g)].map(([, name]) => name).sort(), [...Object.keys(signIn), ...actions].sort());
});
