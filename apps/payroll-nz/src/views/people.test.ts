import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { csvLine } from '../records/cells.ts';
import type { Held } from '../people/read.ts';
import { peoplePage, personPage } from './people.ts';

const person = {
  id: 'p1', code: 'E1', name: 'Example, Aroha', born: '1990-05-05', declared: false,
  ird: 'given-and-valid', irdLastDigits: '123', irdReference: 'ird:abc',
  bank: 'not-given', bankLastDigits: null, bankReference: null,
};
const cook = { id: 'm1', employee: 'E1', role: 'Cook', starts: parseDate('2024-01-08'), ends: null, endReason: null, continuesId: null };
const held: Held = { people: [person], employments: [cook], withTerms: new Set() };

test('a typed line break stays inside its cell', () => {
  assert.equal(csvLine(['one\rtwo', 'three\nfour', null]), '"one\rtwo","three\nfour",none');
});

test('the list holds no born date, number or pay', () => {
  assert.deepEqual(peoplePage(held), {
    people: [{ code: 'E1', name: 'Example, Aroha', employments: [{ role: 'Cook', start: '2024-01-08', end: null }] }],
  });
});

test('a person says what is still missing before they can be paid', () => {
  const missing = (all: Held) => personPage(all, 'E1', '2027-01-04', new Map())!.missing;
  assert.deepEqual(missing(held), ['declaration', 'terms']);
  assert.deepEqual(missing({ ...held, employments: [] }), ['employment', 'declaration', 'terms']);
  const ready = { ...held, people: [{ ...person, declared: true }], withTerms: new Set(['m1']) };
  assert.deepEqual(missing(ready), []);
  assert.deepEqual(missing({ ...ready, employments: [{ ...cook, ends: parseDate('2025-01-01') }], withTerms: new Set() }), []);
  const lastDay = { ...ready, employments: [{ ...cook, ends: parseDate('2027-01-04') }], withTerms: new Set<string>() };
  assert.deepEqual(missing(lastDay), ['terms']);
  assert.equal(personPage(held, 'E9', '2027-01-04', new Map()), undefined);
  const after = [{ from: '2027-01-04', to: '2027-01-10', run: 'r1', correction: null }];
  assert.deepEqual(personPage(held, 'E1', '2027-01-04', new Map([['m1', after]]))!.employments[0]!.paidAfter, after);
});

test('a run touched by a corrected date of birth is named once', () => {
  const pay = { run: 'r1', from: '2027-03-01', to: '2027-03-07', correction: null };
  assert.deepEqual(personPage(held, 'E1', '2027-01-04', new Map(), [pay, pay])!.bornSince, [pay]);
});
