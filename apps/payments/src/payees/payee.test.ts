import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payeeName, payeeRef, payeeRefs } from './payee.ts';

test('a reference is the caller\'s own, up to 128 characters of the contract\'s set', () => {
  for (const ref of ['payroll/run/17', 'A_b.c:d-9', 'x'.repeat(128)]) assert.equal(payeeRef(ref), ref);
  for (const ref of ['', 'x'.repeat(129), 'with space', 'tāne', 'a\n', 'a,b']) {
    assert.throws(() => payeeRef(ref), { field: 'ref' });
  }
});

test('a name is kept as given, counted in code points', () => {
  for (const name of ['Aroha Example', ' Tāne ', '𝔸'.repeat(200)]) assert.equal(payeeName(name), name);
  for (const name of ['', '   ', 'a'.repeat(201), 'a\tb', 'a\u0000', '\ud800']) {
    assert.throws(() => payeeName(name), { field: 'name' });
  }
});

test('between 1 and 1000 references are asked for, and a bad one is named by its place', () => {
  assert.equal(payeeRefs(Array.from({ length: 1000 }, (_, at) => `p/${at}`)).length, 1000);
  for (const refs of [[], Array.from({ length: 1001 }, () => 'p')]) {
    assert.throws(() => payeeRefs(refs), { field: 'refs' });
  }
  assert.throws(() => payeeRefs(['p/1', 'no good']), { field: 'ref', index: 1 });
});
