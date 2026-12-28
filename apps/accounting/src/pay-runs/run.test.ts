import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentHash, readPayRun, type PayRun, type PayRunRequest } from './run.ts';

const wages = { role: 'ROLE_WAGES', amount: '1000' };
const tax = { role: 'ROLE_TAX_PAYABLE', amount: '200', due_date: '2026-08-20' };
const net = { role: 'ROLE_NET_PAY_PAYABLE', amount: '800', due_date: '2026-07-15' };
const request: PayRunRequest = { id: 'run-1', pay_date: '2026-07-15', currency: 'NZD', lines: [wages, tax, net] };

const read = (change: object) => readPayRun({ ...request, ...change });
const hashOf = (change: object) => contentHash(read(change) as PayRun);

test('a run is read with its amounts as whole minor units', () => {
  const run = read({ lines: [net, wages, tax] }) as PayRun;
  assert.deepEqual(run.lines, [
    { role: 'wages', amount: 1000n, dueDate: null },
    { role: 'tax_payable', amount: 200n, dueDate: '2026-08-20' },
    { role: 'net_pay_payable', amount: 800n, dueDate: '2026-07-15' },
  ]);
  assert.equal(run.replaces, null);
});

test('a field that breaks a rule is named', () => {
  for (const [change, field] of [
    [{ id: '' }, 'id'],
    [{ id: 'run/1' }, 'id'],
    [{ id: 'a'.repeat(65) }, 'id'],
    [{ pay_date: '2026-02-30' }, 'pay_date'],
    [{ pay_date: '1899-12-31' }, 'pay_date'],
    [{ currency: 'nzd' }, 'currency'],
    [{ replaces: '' }, 'replaces'],
    [{ lines: [] }, 'lines'],
    [{ period_from: '2026-07-01' }, 'period'],
    [{ period_to: '2026-07-14' }, 'period'],
    [{ period_from: '2026-07-14', period_to: '2026-07-01' }, 'period'],
    [{ period_from: '2026-02-30', period_to: '2026-07-14' }, 'period'],
    [{ period_from: '2026-07-01', period_to: '' }, 'period'],
    [{ lines: [{ ...wages, role: 'ROLE_UNSPECIFIED' }] }, 'lines.role'],
    [{ lines: [{ ...wages, role: 42 }] }, 'lines.role'],
    [{ lines: [wages, wages] }, 'lines.role'],
    [{ lines: Array(10).fill(wages) }, 'lines'],
    [{ lines: [{ ...wages, amount: '0' }] }, 'lines.amount'],
    [{ lines: [{ ...wages, amount: '01' }] }, 'lines.amount'],
    [{ lines: [{ ...wages, amount: '-1' }] }, 'lines.amount'],
    [{ lines: [{ ...wages, amount: '1'.repeat(16) }] }, 'lines.amount'],
    [{ lines: [{ ...wages, due_date: '2026-07-15' }] }, 'lines.due_date'],
    [{ lines: [{ ...net, due_date: '2026-07-16' }] }, 'lines.due_date'],
    [{ lines: [{ ...tax, due_date: '2026-13-01' }] }, 'lines.due_date'],
  ] as const) {
    assert.deepEqual(read(change), { refusal: 'BAD_REQUEST', field }, field);
  }
});

test('the debits have to be the credits', () => {
  assert.deepEqual(read({ lines: [wages, net] }), { refusal: 'UNBALANCED', field: 'lines' });
});

test('an amount of fifteen digits is read exactly', () => {
  const amount = '9'.repeat(15);
  const run = read({ lines: [{ ...wages, amount }, { ...net, amount }] }) as PayRun;
  assert.equal(run.lines[0]!.amount, 999999999999999n);
});

test('the content of a run does not depend on the order of its lines, and does on each value', () => {
  assert.equal(hashOf({ lines: [tax, net, wages] }), hashOf({}));
  const undatedNet = [wages, tax, { ...net, due_date: null }];
  assert.notEqual(hashOf({ pay_date: '2026-07-14', lines: undatedNet }), hashOf({ lines: undatedNet }));
  for (const change of [
    { currency: 'AUD' },
    { replaces: 'run-0' },
    { lines: [wages, { ...tax, due_date: '2026-08-21' }, net] },
    { lines: [wages, { ...tax, amount: '201' }, { ...net, amount: '799' }] },
  ]) {
    assert.notEqual(hashOf(change), hashOf({}));
  }
});

test('a period is read, and is no part of what makes a repeat the same', () => {
  const period = { period_from: '2026-07-01', period_to: '2026-07-14' };
  assert.deepEqual((read(period) as PayRun).period, { from: '2026-07-01', to: '2026-07-14' });
  assert.equal((read({}) as PayRun).period, null);
  assert.equal(hashOf(period), hashOf({}));
});
