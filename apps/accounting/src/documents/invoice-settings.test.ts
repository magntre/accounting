import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSettings, usualSettings } from './invoice-settings.ts';

const given = { addressLines: ['12 Sample Street ', ' ', 'Exampleton'], email: ' accounts@example.com', phone: '00 000 0000', website: 'example.com', prefix: 'JOB-', dueDays: 20 };

test('settings are kept trimmed, without empty address lines', () => {
  assert.deepEqual(readSettings(given), { ...given, addressLines: ['12 Sample Street', 'Exampleton'], email: 'accounts@example.com' });
});

test('the usual settings read as they are', () => {
  assert.deepEqual(readSettings(usualSettings), usualSettings);
});

test('a setting as long as it may be is kept', () => {
  const longest = { addressLines: Array(6).fill('x'.repeat(200)), email: `${'x'.repeat(250)}@x.z`, phone: 'x'.repeat(50), website: 'x'.repeat(200), prefix: 'x'.repeat(20), dueDays: 365 };
  assert.deepEqual(readSettings(longest), longest);
  assert.ok('refused' in readSettings(undefined));
});

test('each wrong setting is refused by its name', () => {
  const wrong: [string, unknown][] = [
    ['addressLines', 'one line'],
    ['addressLines', Array(7).fill('x')],
    ['addressLines', ['x'.repeat(201)]],
    ['addressLines', [5]],
    ['addressLines', ['12 Sample\nStreet']],
    ['email', 'a\nb'],
    ['email', 'x'.repeat(255)],
    ['website', 'x'.repeat(201)],
    ['prefix', 'x'.repeat(21)],
    ['dueDays', Number.NaN],
    ['phone', 'x'.repeat(51)],
    ['website', 5],
    ['prefix', 'INV '],
    ['dueDays', -1],
    ['dueDays', 366],
    ['dueDays', 1.5],
    ['dueDays', '14'],
  ];
  for (const [name, value] of wrong) {
    const read = readSettings({ ...given, [name]: value });
    assert.ok('refused' in read, name);
    assert.deepEqual(read.refused.map(({ code }) => code), [name]);
  }
});

test('what is plainly no email address is refused, and none may be given', () => {
  for (const email of ['not an address', '@example.com', 'accounts@', 'a b@example.com', 'a@b@example.com']) {
    const result = readSettings({ ...usualSettings, email });
    assert.deepEqual('refused' in result && result.refused.map(({ code }) => code), ['email_form'], email);
  }
  assert.deepEqual(readSettings({ ...usualSettings, email: '  ' }), usualSettings);
});
