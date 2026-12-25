import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personName, personRef, personRefs } from './person.ts';

test('a reference is the caller\'s own, up to 128 characters of the contract\'s set', () => {
  for (const ref of ['payroll/employee/17', 'A_b.c:d-9', 'x'.repeat(128)]) assert.equal(personRef(ref), ref);
  for (const ref of ['', 'x'.repeat(129), 'with space', 'tāne', 'a\n', 'a,b']) {
    assert.throws(() => personRef(ref), { field: 'ref' });
  }
});

test('a name is kept as given, counted in code points', () => {
  for (const name of ['Aroha Example', ' Tāne ', '   ', '𝔸'.repeat(255)]) assert.equal(personName(name), name);
  for (const name of ['', 'a'.repeat(256)]) assert.throws(() => personName(name), { field: 'name' });
});

test('a name holds no control, line or paragraph separator, direction control or half character', () => {
  for (const code of [0x00, 0x09, 0x85, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069, 0xd800]) {
    assert.throws(() => personName(`a${String.fromCharCode(code)}b`), { field: 'name' }, code.toString(16));
  }
  assert.equal(personName('a\u200db'), 'a\u200db');
});

test('between 1 and 1000 references are asked for, and a bad one is named by its place', () => {
  assert.equal(personRefs(Array.from({ length: 1000 }, (_, at) => `p/${at}`)).length, 1000);
  for (const refs of [[], Array.from({ length: 1001 }, () => 'p')]) {
    assert.throws(() => personRefs(refs), { field: 'refs' });
  }
  assert.throws(() => personRefs(['p/1', 'no good']), { field: 'ref', index: 1 });
});
