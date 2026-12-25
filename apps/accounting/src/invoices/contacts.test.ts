import assert from 'node:assert/strict';
import { test } from 'node:test';
import { instantOf } from '../dates.ts';
import { judgeContact, readContact, type Contact, type ContactRequest } from './contacts.ts';

const now = new Date('2026-07-10T00:00:00Z');
const given: ContactRequest = {
  source_id: 'c-1',
  changed_at: '2026-07-09T12:00:00+12:00',
  name: 'Example Ltd',
  email: '',
  country: 'NZ',
  address_lines: ['1 Example Street'],
  tax_number: '',
};

test('a time is an instant to the nanosecond, whatever its offset', () => {
  assert.equal(instantOf('2026-07-09T12:00:00+12:00'), instantOf('2026-07-09T00:00:00Z'));
  assert.equal(instantOf('2026-07-09T00:00:00.000000001Z'), instantOf('2026-07-09T00:00:00Z')! + 1n);
  assert.equal(instantOf('2026-07-09T00:00:00.5Z'), instantOf('2026-07-09T00:00:00Z')! + 500_000_000n);
  for (const wrong of ['2026-07-09', '2026-02-30T00:00:00Z', '1899-12-31T00:00:00Z', '2026-07-09T00:00:60Z']) {
    assert.equal(instantOf(wrong), undefined, wrong);
  }
});

test('a contact that breaks a rule names its field', () => {
  const broken: [Partial<ContactRequest>, string][] = [
    [{ source_id: '' }, 'source_id'],
    [{ source_id: 'é' }, 'source_id'],
    [{ source_id: 'a'.repeat(129) }, 'source_id'],
    [{ changed_at: '' }, 'changed_at'],
    [{ changed_at: '2026-07-10T00:05:01Z' }, 'changed_at'],
    [{ name: '' }, 'name'],
    [{ name: 'a'.repeat(201) }, 'name'],
    [{ email: 'a\n' }, 'email'],
    [{ country: 'nz' }, 'country'],
    [{ address_lines: Array(7).fill('') }, 'address_lines'],
    [{ address_lines: ['a'.repeat(201)] }, 'address_lines'],
    [{ tax_number: '1'.repeat(31) }, 'tax_number'],
  ];
  for (const [change, field] of broken) assert.deepEqual(readContact({ ...given, ...change }, now), { field }, field);
  assert.deepEqual(readContact(null, now), { field: 'source_id' });
  const edge = { source_id: 'a'.repeat(128), changed_at: '2026-07-10T00:05:00Z', name: '\u{1F600}'.repeat(200), country: '' };
  assert.ok(!('field' in readContact({ ...given, ...edge }, now)));
});

test('an older contact is stale, and the same values are unchanged', () => {
  const stored = readContact(given, now) as Contact;
  const later = stored.changedAt + 1n;
  assert.equal(judgeContact(stored, { ...stored, changedAt: stored.changedAt - 1n, name: 'Other' }), 'STALE');
  assert.equal(judgeContact(stored, { ...stored, changedAt: later }), 'UNCHANGED');
  assert.equal(judgeContact(stored, { ...stored, name: 'Other' }), 'STORED');
  assert.equal(judgeContact(stored, { ...stored, changedAt: later, addressLines: [] }), 'STORED');
});
