import assert from 'node:assert/strict';
import { test } from 'node:test';
import { again, answeredSo, leaveOutOf, toggled, belowMinimum, calculationOf, changedSaid, money, paidWithoutOvertime, payProblem, reasonSaid, bringUpToDate, changeSaid, correctionNote, settlingSaid, keptSaid, keptOnSlip, standingOf, toPayElsewhere, worked, filedSaid, marksOn, paidSaid, type Summary, unworkedSaid, saidNotPaidApart, pastLastDaySaid, bornChangedSaid, answersToGive, markedPaidSaid } from './runs.ts';

const asked = { frequency: 'weekly', from: '2027-03-01', payDate: '2027-03-10' };

test('a run is asked for with its first day and pay date', () => {
  assert.equal(calculationOf(asked), asked);
  assert.match(calculationOf({ ...asked, from: '' }) as string, /first day/);
  assert.match(calculationOf({ ...asked, payDate: '' }) as string, /pay date/);
});

test('calculating again names the run it replaces and keeps its period', () => {
  const run = { id: 'r', frequency: 'weekly', from: '2027-03-01', payDate: '2027-03-10', leftOut: [] as Summary['leftOut'] } as Summary;
  assert.deepEqual(again(run), { ...asked, replaces: 'r' });
  const leftOut = [{ employmentId: 'a', reason: 'r', note: 'away', employee: 'E1', name: 'Mere', role: 'Cook', paidElsewhere: false, takenBack: false, recorded: false }];
  assert.deepEqual(again({ ...run, leftOut }).leaveOut, [{ employment: 'a', note: 'away' }]);
  const elsewhere = [{ ...leftOut[0]!, note: null, paidElsewhere: true, takenBack: false, recorded: false }];
  assert.deepEqual(again({ ...run, leftOut: elsewhere }).leaveOut, [{ employment: 'a', note: '', paidElsewhere: true }]);
  assert.deepEqual(again({ ...run, leftOut: elsewhere, approvedBy: 'Ari' }).leaveOut, [{ employment: 'a', note: '' }], 'a later correction asks again');
});

test('money, hours and standing are shown in words and figures', () => {
  assert.deepEqual([money({ minor: '123456' }), money({ minor: '0' }), worked('450'), worked('2400'), worked('60'), worked('460')], ['$1,234.56', '$0.00', '7.5 hours', '40 hours', '1 hour', '7:40 hours']);
  assert.deepEqual(
    [standingOf({ approvedBy: null, replaced: false, corrects: null }), standingOf({ approvedBy: 'Ari', replaced: false, corrects: null }), standingOf({ approvedBy: 'Ari', replaced: true, corrects: null })],
    ['Waiting', 'Approved', 'Replaced'],
  );
  assert.equal(standingOf({ approvedBy: null, replaced: false, corrects: 'a' }), 'Correction, waiting');
});

test('why a run is refused is told in words, with each reason given', () => {
  const failure = { code: 'refused', requestId: 'q', details: [{ code: 'not_worked_out', value: 'E1 as Cook: has overtime' }] };
  assert.deepEqual(payProblem(failure), { problem: 'This run cannot be worked out yet.', reasons: ['E1 as Cook: has overtime'], cannot: [] });
  const paid = payProblem({ ...failure, details: [{ code: 'cannot_correct', value: 'b E2 as Cook: has no terms' }] });
  assert.deepEqual([paid.cannot, paid.reasons], [[{ employmentId: 'b', reason: 'E2 as Cook: has no terms', paid: true }], []]);
  assert.equal(paid.problem, 'This run cannot be worked out with everyone in it.');
  assert.deepEqual(leaveOutOf(paid.cannot, { b: '' }), []);
  const cannot = payProblem({ ...failure, details: [{ code: 'cannot_pay', value: 'a E1 as Cook: has no terms' }] });
  assert.deepEqual([cannot.cannot, cannot.reasons], [[{ employmentId: 'a', reason: 'E1 as Cook: has no terms' }], []]);
  assert.match(payProblem({ ...failure, details: [{ code: 'constructor' }] }).problem, /Reference: q/);
  assert.match(payProblem({ code: 'forbidden', requestId: 'q', details: [] }).problem, /owner/);
});

test('what to check before approving is told in words', () => {
  assert.match(paidWithoutOvertime(['4 Mar', '5 Mar']), /without overtime: 4 Mar, 5 Mar\./);
  const below = { code: 'leave-below-minimum-wage', leave: 'sick', minutes: '60', amount: { minor: '100', currency: 'NZD' }, minimum: { minor: '2395', currency: 'NZD' } };
  assert.match(belowMinimum(below), /\$1\.00 is paid for time whose minimum wage is \$23\.95/);
});

test('a run’s reason names the person, writes dates as the pages do and reads as a sentence', () => {
  const people = [{ employmentId: 'a', employee: 'E1', name: 'Aroha Example', role: 'Cook' }];
  const said = (reason: string) => reasonSaid(reason, people, 2026);
  assert.equal(said('E1 as Cook: has no hours in the period'), 'Aroha Example (Cook) has no hours in the period.');
  assert.equal(said('E1 as Cook: 2026-08-10 has leave: correct it'), 'Aroha Example (Cook): 10 Aug has leave: correct it.');
  assert.equal(said('E2 as Cook: holiday pay cannot be worked out'), 'E2 (Cook): Holiday pay cannot be worked out.');
  assert.equal(said('the period starts before the switch on 2025-04-01'), 'The period starts before the switch on 1 Apr 2025.');
  assert.equal(said('E1 as Cook: Pay below the minimum wage.'), 'Aroha Example (Cook): Pay below the minimum wage.');
});

test('what changed is said for each person', () => {
  const who = { employmentId: 'e', role: 'Cook', added: false };
  assert.equal(
    changedSaid([{ ...who, name: 'Mere', what: ['hours', 'leave'] }, { ...who, name: 'Tama', what: ['pay rate'] }]),
    'Changed after this run was calculated: hours and leave of Mere (Cook); pay rate of Tama (Cook).',
  );
  assert.equal(
    changedSaid([{ ...who, name: 'Kiri', what: [], added: true }]),
    'Not in this run: Kiri (Cook), added after it was calculated.',
  );
});

test('a correction says what is still to pay and what was paid too much', () => {
  assert.deepEqual(['4000', '-4000', '0'].map((minor) => changeSaid({ minor })), ['+$40.00', '−$40.00', '$0.00']);
  const back = 'Paid too much: $40.00. This is not taken off a later pay. Agree with Kiri Sample how it is paid back.';
  assert.deepEqual(['4000', '-4000', '0'].map((minor) => settlingSaid('Kiri Sample', { minor }, false)), ['Still to pay: $40.00.', back, null]);
  assert.equal(
    settlingSaid('Kiri Sample', { minor: '-4000' }, true),
    `${back} Until it is paid back, or you have agreed with Kiri Sample that it will be, it still counts as pay for tax.`,
  );
  assert.deepEqual(
    (['not-paid', 'paid-back', 'agreed', 'neither'] as const).map((answer) => settlingSaid('Kiri Sample', { minor: '-4000' }, false, answer)),
    [
      'Paid too much: $40.00. It had not been paid out, so the lower pay stands.',
      'Paid too much: $40.00. It has been paid back. Where runs are booked in accounting, the account for pay owed to employees holds the $40.00 that Kiri Sample owes the business until the bank line of the repayment is coded to it.',
      'Paid too much: $40.00. This is not taken off a later pay. Kiri Sample has agreed to pay it back. Where runs are booked in accounting, the account for pay owed to employees holds the $40.00 that Kiri Sample owes the business until the bank line of the repayment is coded to it.',
      back,
    ],
  );
  assert.equal(keptSaid({ minor: '4000' }), 'Paid $40.00 more than worked out. It still counts as pay for tax.');
  assert.equal(
    keptOnSlip({ minor: '9734' }),
    'After deductions $97.34 more reached your account than was worked out. It still counts as pay for tax.',
  );
  assert.match(bringUpToDate(true), /calculate a correction\. It is made beside this run, and nothing changes until you approve it/);
  assert.match(bringUpToDate(false), /Calculate it again/);
  assert.deepEqual(
    [
      { correction: null, inCorrection: false },
      { correction: 'waiting', inCorrection: true },
      { correction: 'waiting', inCorrection: false },
    ].map(correctionNote),
    ['calculate', 'in_hand', 'behind'],
  );
});

const unmarked = { marks: { paidOn: null, filedOn: null }, earlier: { paid: null, filed: null }, run: { approvedBy: null, payDate: '2027-03-10' } };
const same = (date: string) => date;

test('a correction says to pay only the difference once the run it corrects is marked paid', () => {
  assert.equal(paidSaid(unmarked, same), 'If that run has been paid, pay only what is still to pay.');
  const paid = (direct: boolean) => ({ ...unmarked, earlier: { paid: { on: '2027-03-10', direct }, filed: null } });
  assert.equal(paidSaid(paid(true), same), 'That run was paid on 2027-03-10. Pay only what is still to pay.');
  assert.match(paidSaid(paid(false), same)!, /^An earlier run of this pay was paid on 2027-03-10, and the run this one corrects is not marked paid\./);
  assert.equal(paidSaid({ ...paid(true), marks: { paidOn: '2027-03-12', filedOn: null } }, same), null);
});

test('a correction of a filed pay day says to amend the filing, until it is marked filed itself', () => {
  assert.equal(filedSaid(unmarked, same), null);
  const filed = { ...unmarked, earlier: { paid: null, filed: { on: '2027-03-11', direct: true } } };
  assert.match(filedSaid(filed, same)!, /filed with Inland Revenue on 2027-03-11\. After you approve this correction, amend that filing in myIR/);
  assert.match(filedSaid({ ...filed, run: { approvedBy: 'Ari', payDate: '2027-03-10' } }, same)!, /11\. Amend that filing.*“Add employee”.*“Remove employee: Yes”.*unless they keep money/);
  assert.equal(filedSaid({ ...filed, marks: { paidOn: null, filedOn: '2027-03-12' } }, same), null);
});

test('an approved run has the two dates to record', () => {
  assert.deepEqual(marksOn({ marks: { paidOn: '2027-03-10', filedOn: null } }).map(({ kind, on }) => [kind, on]), [['paid', '2027-03-10'], ['filed', null]]);
});

test('who is left out keeps those left out before, and takes only the people who are ticked', () => {
  const cannot = [{ employmentId: 'a', reason: 'r' }, { employmentId: 'b', reason: 'r' }];
  const already = [{ employmentId: 'c', reason: 'r', note: null, employee: 'E3', name: 'Tama', role: 'Cook', paidElsewhere: false, takenBack: false, recorded: false }];
  assert.deepEqual(leaveOutOf(cannot, { a: 'why', gone: '' }, already), [{ employment: 'c', note: '' }, { employment: 'a', note: 'why' }]);
});

test('ticking a person adds them with no note, and ticking again takes them and their note away', () => {
  assert.deepEqual(toggled({ a: 'away' }, 'b'), { a: 'away', b: '' });
  assert.deepEqual(toggled({ a: 'away', b: '' }, 'a'), { b: '' });
});

test('the answer whether someone was paid another way is kept apart, and a yes leaves them out again', () => {
  assert.deepEqual([answeredSo({ a: true, b: false }, true), answeredSo({ a: true, b: false }, false), answeredSo({}, true)], [['a'], ['b'], []]);
  const already = [{ employmentId: 'c', reason: 'r', note: null, employee: 'E3', name: 'Sam', role: 'Cook', paidElsewhere: true, takenBack: false, recorded: false }];
  assert.deepEqual(leaveOutOf([], {}, already, ['a']), [
    { employment: 'c', note: '', paidElsewhere: true },
    { employment: 'a', note: '', paidElsewhere: true },
  ]);
});

test('the page says to pay someone another way only while nothing says they were paid, or that the yes was taken back', () => {
  const left = { employmentId: 'a', reason: 'r', note: null, employee: 'E1', name: 'Sam', role: 'Cook', paidElsewhere: false, takenBack: false, recorded: false };
  assert.equal(toPayElsewhere([left]), true);
  assert.equal(toPayElsewhere([{ ...left, paidElsewhere: true }]), false);
  assert.equal(toPayElsewhere([{ ...left, takenBack: true }]), false);
  assert.equal(toPayElsewhere([{ ...left, recorded: true }]), false);
});

test('a person with no hours is asked about in words that fit someone who did not work', () => {
  const run = { from: '2027-03-01', to: '2027-03-07' };
  const sam = { employmentId: 's', name: 'Sam Sample', role: 'Cook', none: false, days: ['2027-03-02', '2027-03-04', '2027-03-05'], leave: [] as string[] };
  const said = (over: Partial<typeof sam>, unpaid = false) => unworkedSaid({ ...sam, ...over }, run, (date) => date, unpaid ? [sam] : []);
  assert.deepEqual(said({}), {
    found: 'No hours or leave are entered for 2027-03-02, 2027-03-04 and 2027-03-05, though their terms say they work then.',
    tick: 'Sam Sample (Cook) did not work on 2027-03-02, 2027-03-04 and 2027-03-05',
  });
  assert.match(said({}, true).found, /work then\. They are not paid in this run\.$/);
  assert.equal(said({ none: true }).tick, 'Sam Sample (Cook) did not work at all from 2027-03-01 to 2027-03-07');
  assert.equal(said({ none: true }).found, 'No hours are entered for them in this period.');
  assert.equal(said({ none: true }, true).found, 'No hours are entered for them in this period, so they are not paid in this run.');
  assert.equal(said({ none: true, leave: ['2027-03-02', '2027-03-03'] }).found, 'No hours are entered for them in this period, only leave on 2027-03-02 and 2027-03-03.');
  const kit = { ...sam, employmentId: 'k' };
  assert.deepEqual(saidNotPaidApart([sam, kit], [sam]), [kit]);
});

test('a last day recorded after a run says what to do, by whether it is approved and where the day falls', () => {
  const person = { employmentId: 'm1', employee: 'E1', name: 'Aroha', role: 'Cook', lastDay: '2027-03-03' };
  const approved = { from: '2027-03-01', to: '2027-03-07', approvedBy: 'Hana', correction: null, changed: [] };
  const said = (run: Parameters<typeof pastLastDaySaid>[1]) => pastLastDaySaid(person, run, (date) => `<${date}>`);
  const before = 'Aroha (Cook): the pay for <2027-03-01> to <2027-03-07> was approved before the last day, <2027-03-03>, was recorded, so it has no final pay, such as holiday pay owed.';
  assert.equal(said(approved), `${before} If the day is right, calculate a correction.`);
  assert.equal(said({ ...approved, correction: 'r2' }), before);
  assert.match(said({ ...approved, from: '2027-03-08', to: '2027-03-14' }), /was recorded, and is for days after it\. If the day is wrong, correct it\. If it is right, calculate a correction: it brings this pay to \$0\.00\.$/);
  assert.match(said({ ...approved, from: '2027-03-08', to: '2027-03-14', correction: 'r2' }), /If it is right, the correction waiting for approval brings this pay to \$0\.00\.$/);
  const draft = 'Aroha (Cook): the last day, <2027-03-03>, was recorded after this run was calculated.';
  assert.equal(said({ ...approved, approvedBy: null }), `${draft} Calculate it again before you approve it.`);
  const changed = [{ name: 'Aroha', role: 'Cook', what: ['hours'], added: false }] as unknown as Parameters<typeof pastLastDaySaid>[1]['changed'];
  assert.equal(said({ ...approved, approvedBy: null, changed }), draft);
});

test('a run says it was worked out on an old date of birth', () => {
  const person = { employmentId: 'e1', employee: 'E1', name: 'Aroha', role: 'Cook' };
  const run = { approvedBy: 'Robin', correction: null, changed: [] };
  assert.match(bornChangedSaid(person, run), /^Aroha \(Cook\): this pay was approved on the old date of birth.*Calculate a correction\.$/);
  assert.doesNotMatch(bornChangedSaid(person, { ...run, correction: 'c1' }), /Calculate/);
  assert.match(bornChangedSaid(person, { ...run, approvedBy: null }), /Calculate it again before you approve it\.$/);
  assert.doesNotMatch(bornChangedSaid(person, { ...run, approvedBy: null, changed: [{ name: 'Aroha', role: 'Cook' }] as never }), /Calculate/);
});

test('“Not paid out yet” is not offered while the corrected run is marked paid', () => {
  const run = (paid: { on: string; direct: boolean } | null) => ({ earlier: { paid, filed: null } });
  const offered = (paid: { on: string; direct: boolean } | null) => answersToGive('Aroha', run(paid)).map(({ answer }) => answer);
  assert.deepEqual(offered(null), ['not-paid', 'paid-back', 'agreed', 'neither']);
  assert.deepEqual(offered({ on: '2027-03-10', direct: false }), ['not-paid', 'paid-back', 'agreed', 'neither']);
  assert.deepEqual(offered({ on: '2027-03-10', direct: true }), ['paid-back', 'agreed', 'neither']);
  assert.match(markedPaidSaid(run({ on: '2027-03-10', direct: true }), (date) => date)!, /marked paid on 2027-03-10.*put it right on that run first/);
  assert.equal(markedPaidSaid(run(null), (date) => date), null);
});
