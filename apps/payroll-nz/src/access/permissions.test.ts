import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowed, isRole } from './permissions.ts';

test('a clerk enters hours and leave, and approves nothing and sees no pay', () => {
  for (const permission of ['hours.enter', 'leave.enter'] as const) assert.ok(allowed('clerk', permission), permission);
  for (const permission of ['hours.approve', 'leave.approve', 'leave.sensitive', 'pay.read'] as const) {
    assert.ok(!allowed('clerk', permission), permission);
    assert.ok(allowed('owner', permission), permission);
  }
});

test('an unknown role may do nothing', () => {
  for (const role of ['', 'admin', 'toString', '__proto__']) {
    assert.ok(!isRole(role), role);
    assert.ok(!allowed(role, 'employees.read'), role);
  }
});
