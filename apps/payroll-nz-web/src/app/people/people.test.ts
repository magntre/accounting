import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bornSinceSaid, endOf, paidAfterSaid, peopleProblem, personOf, roleOf, roleSaid } from './people.ts';

const typed = {
  code: ' E1 ', name: 'Invented, Person', born: '1975-02-02',
  irdState: 'given-and-valid', irdDigits: '123', irdReference: 'folder-3',
  bankState: 'not-given', bankDigits: '9999', bankReference: 'left over',
};

test('a typed person is sent trimmed, and a number not given carries nothing else', () => {
  assert.deepEqual(personOf(typed), {
    code: 'E1', name: 'Invented, Person', born: '1975-02-02',
    ird: { state: 'given-and-valid', lastDigits: '123', reference: 'folder-3' },
    bank: { state: 'not-given' },
  });
});

test('what is left out or mistyped is said before anything is sent', () => {
  assert.match(personOf({ ...typed, born: '' }) as string, /date of birth/);
  assert.equal(personOf({ ...typed, irdState: '' }), 'IRD number: say whether they have given it.');
  assert.equal(personOf({ ...typed, irdDigits: '1234' }), 'IRD number: give the last 3 digits only.');
  assert.equal(personOf({ ...typed, irdDigits: 'ab3' }), 'IRD number: give the last 3 digits only.');
  assert.equal(personOf({ ...typed, bankState: 'given-and-valid', bankDigits: '12 4' }), 'Bank account: give the last 4 digits only.');
  assert.equal(personOf({ ...typed, bankState: 'given-and-valid', bankReference: ' ' }), 'Bank account: say where you keep the full number.');
  assert.match(roleOf('E1', { role: 'Cook', start: '' }) as string, /started/);
  assert.deepEqual(roleOf('E1', { role: ' Cook ', start: '2026-01-05' }), { code: 'E1', role: 'Cook', start: '2026-01-05', end: null });
});

test('a refusal names the field, and an unknown one gives the reference', () => {
  assert.equal(peopleProblem({ requestId: 'R', details: [{ column: 'employee', code: 'is already used' }] }), 'This code is already used.');
  assert.equal(peopleProblem({ requestId: 'R', details: [{ code: 'set up the employer first' }] }), 'No employer is set up for this payroll yet, so nothing can be saved. The person who runs your server does it, with the payroll command “setup”.');
  assert.equal(peopleProblem({ requestId: 'R', details: [{ code: 'say who is importing, in at most 100 characters' }] }), 'Say who is importing, in at most 100 characters.');
  assert.equal(peopleProblem({ requestId: 'R', details: [] }), 'That did not work. Try again. Reference: R');
  assert.equal(roleSaid({ role: 'Cook', start: '2026-01-05', end: '2026-03-01' }, 2026), 'Cook, from 5 Jan to 1 Mar');
});

test('a day in a refusal is written as the page writes days', () => {
  const said = peopleProblem({ requestId: '', details: [{ column: 'born', code: 'the run for 2020-08-03 to 2020-08-09' }] });
  assert.match(said, /^Date of birth: the run for 3 Aug.* 2020 to 9 Aug.* 2020\.$/);
});

test('a last day may be the first day, and nothing is said when no pay follows it', () => {
  const role = { role: 'Cook', start: '2026-01-05', end: null, endReason: null, paidAfter: [] };
  assert.deepEqual(endOf('E1', role, { end: role.start, endReason: ' resigned ' }), { code: 'E1', role: 'Cook', start: role.start, end: role.start, endReason: 'resigned' });
  assert.deepEqual(paidAfterSaid({ ...role, end: role.start, paidAfter: [] }, 2026), []);
  const paid = { from: '2026-03-02', to: '2026-03-08', run: 'r1', correction: null };
  const ended = (end: string, one: typeof paid | (typeof paid & { kept: string }) | (Omit<typeof paid, 'correction'> & { correction: string })) =>
    paidAfterSaid({ ...role, end, paidAfter: [one] }, 2025)[0]!;
  const approved = 'The pay for 2 Mar 2026 to 8 Mar 2026 was approved before this last day was recorded,';
  const next = 'If the day is right, calculate a correction of that pay run.';
  for (const end of ['2026-03-02', '2026-03-04', '2026-03-08']) {
    assert.equal(ended(end, paid).said, `${approved} so it has no final pay, such as holiday pay owed. ${next}`);
  }
  assert.equal(ended('2026-03-01', paid).said, `${approved} and is for days after it. If the day is wrong, correct it. If it is right, calculate a correction of that pay run: it brings this pay to $0.00.`);
  assert.equal(ended('2026-03-01', { ...paid, correction: 'r2' }).said, `${approved} and is for days after it. If the day is wrong, correct it. If it is right, the correction waiting for approval brings this pay to $0.00.`);
  assert.deepEqual(ended('2026-03-04', { ...paid, correction: 'r2' }), {
    run: 'r2',
    said: `${approved} so it has no final pay, such as holiday pay owed. A correction of that pay run is waiting for approval.`,
    open: 'Open the correction',
    lasting: false,
  });
  assert.deepEqual(ended('2026-03-01', { ...paid, kept: '60000' }), {
    run: 'r1',
    said: 'In the pay for 2 Mar 2026 to 8 Mar 2026, paid $600.00 before tax for days after their last day; not repaid and no agreement.',
    open: 'Open the pay run',
    lasting: true,
  });
});

test('pay approved on an old date of birth says which run to correct, the oldest first', () => {
  const pay = { run: 'r1', from: '2026-08-03', to: '2026-08-09', correction: null };
  const [first, second] = bornSinceSaid({ bornSince: [pay, { ...pay, run: 'r2', correction: 'c2' }] }, 2026);
  assert.match(first!.said, /3 Aug to 9 Aug was approved on the old date of birth.*Calculate a correction of that pay run\. Correct the oldest first\./);
  assert.deepEqual([first!.run, second!.run, second!.open], ['r1', 'c2', 'Open the correction']);
  assert.match(second!.said, /waiting for approval\.$/);
  assert.doesNotMatch(bornSinceSaid({ bornSince: [pay] }, 2026)[0]!.said, /oldest/);
});
