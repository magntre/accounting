import assert from 'node:assert/strict';
import test from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import { rangesFor, rateSettings } from './settings.ts';

test('unless set, the limit of a move is 10 percent, the look back 4 days and the ranges those of the country', () => {
  const settings = rateSettings({});
  assert.equal(settings.maxChangePercent, 10n);
  assert.equal(settings.maxAgeDays, 4);
  assert.deepEqual([...rangesFor(newZealand, settings)].map(([currency, { shown }]) => `${currency} ${shown}`), [
    'USD 1 to 3',
    'EUR 1.2 to 3',
  ]);
});

test('a setting replaces the usual range of its currency only', () => {
  const settings = rateSettings({ ACCOUNTING_RATE_RANGES: 'USD:1.4-2', ACCOUNTING_RATE_MAX_AGE_DAYS: '0' });
  assert.equal(settings.maxAgeDays, 0);
  const ranges = rangesFor(newZealand, settings);
  assert.equal(ranges.get('USD')!.shown, '1.4 to 2');
  assert.equal(ranges.get('EUR')!.shown, '1.2 to 3');
});

test('a setting that cannot be read is refused by name', () => {
  for (const [name, value] of [
    ['ACCOUNTING_RATE_MAX_CHANGE_PERCENT', '0'],
    ['ACCOUNTING_RATE_MAX_CHANGE_PERCENT', '2.5'],
    ['ACCOUNTING_RATE_MAX_AGE_DAYS', '32'],
    ['ACCOUNTING_RATE_RANGES', 'GBP:1-3'],
    ['ACCOUNTING_RATE_RANGES', 'USD:3-1'],
    ['ACCOUNTING_RATE_RANGES', 'USD:1-3:4'],
    ['ACCOUNTING_RATE_RANGES', 'USD:1-3,USD:1-3'],
  ]) {
    assert.throws(() => rateSettings({ [name]: value }), new RegExp(name), value);
  }
});
