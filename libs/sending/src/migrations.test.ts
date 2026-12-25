import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const users = (app: string) => readFileSync(resolve(import.meta.dirname, '../../../apps', app, 'migrations/0002_users.sql'), 'utf8');

test('the two apps create their users alike, each for its own server role', () => {
  assert.match(users('ird-nz'), /TO ird_nz_server;/);
  assert.equal(users('payments'), users('ird-nz').replaceAll('ird_nz_server', 'payments_server'));
});
