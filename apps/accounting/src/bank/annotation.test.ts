import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAnnotation } from './annotation.ts';

const code = (given: { contact?: unknown; note?: unknown }) => {
  const read = readAnnotation(given);
  return 'refused' in read ? read.refused[0].code : read;
};

test('a coding takes a contact and a note, or neither', () => {
  assert.deepEqual(code({}), {});
  assert.deepEqual(code({ contact: null, note: '  ' }), {});
  assert.deepEqual(code({ contact: { name: '  Example   Supplies ' }, note: ' paper ' }), {
    contact: { name: 'Example Supplies' },
    note: 'paper',
  });
  const id = '0F0F0F0F-0000-4000-8000-000000000001';
  assert.deepEqual(code({ contact: { id } }), { contact: { id: id.toLowerCase() } });
});

test('a contact or note that cannot be kept is refused', () => {
  for (const contact of ['Example', {}, { id: 'c-1' }, { name: ' ' }, { name: 'a'.repeat(201) }, { id: 'x', name: 'y' }, { name: 'back\u2067wards' }]) {
    assert.equal(code({ contact }), 'bad_contact', JSON.stringify(contact));
  }
  for (const note of [5, 'two\u0000', 'two\u2028lines', 'back\u202ewards', 'a'.repeat(501)]) assert.equal(code({ note }), 'bad_note');
});

test('the longest contact name and note are taken', () => {
  const given = { contact: { name: 'a'.repeat(200) }, note: 'b'.repeat(500) };
  assert.deepEqual(code(given), given);
});
