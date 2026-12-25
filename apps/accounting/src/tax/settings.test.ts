import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import { parsed, settingsOn, type Dated, type Given } from './settings.ts';

const given: Given = { from: '2024-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3', balanceMonth: '3' };
const setting = parsed(given) as Dated;

test('a setting is read from its text', () => {
  assert.deepEqual(setting, {
    startsOn: '2024-04-01',
    registered: true,
    basis: 'payments',
    filingMonths: 2,
    cycleEndMonth: 3,
    balanceMonth: 3,
    rounding: 'per_line',
  });
  for (const [changed, code] of [[{ from: '2025-02-30' }, 'date'], [{ basis: 'cash' }, 'basis']] as const) {
    const result = parsed({ ...given, ...changed });
    assert.ok('refused' in result);
    assert.equal(result.refused[0].code, code);
  }
  assert.ok(Number.isNaN((parsed({ ...given, filingMonths: '2.0' }) as Dated).filingMonths));
});

test('the setting of a day is the latest one that has started, and an unbuilt one is refused', () => {
  const monthly: Dated = { ...setting, startsOn: '2025-04-01', filingMonths: 1 };
  const hybrid: Dated = { ...monthly, startsOn: '2025-05-01', basis: 'hybrid' };
  const on = (day: string) => {
    const result = settingsOn({ country: newZealand, history: [setting, monthly, hybrid] }, day);
    return 'refused' in result ? result.refused[0].code : [result.settings.startsOn, result.registeredOn];
  };
  assert.equal(on('2024-03-31'), 'not-registered');
  assert.deepEqual(on('2025-03-31'), ['2024-04-01', '2024-04-01']);
  assert.deepEqual(on('2025-04-01'), ['2025-04-01', '2024-04-01']);
  assert.equal(on('2025-05-01'), 'not-built');
});
